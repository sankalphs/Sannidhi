import { ConvexError, v } from "convex/values";

import {
  analyzeTrajectory,
  isReportPeriod,
  PROXY_LOOKBACK_DAYS,
  reportWindow,
  summarizeProxyAttempts,
  summarizeSectionTrends,
  summarizeVerificationAnomalies,
  VERIFICATION_ANOMALY_TYPES,
  type ReportPeriod,
  type SectionTrendRow,
  type StudentTrajectory,
} from "../src/lib/analytics";
import {
  isAbsence,
  projectAttendanceState,
  type AttendanceRecordState,
} from "../src/lib/attendance/projection";
import { requireAnalyticsAuthority } from "./lib/actor";
import { studentTrajectoryRecords } from "./lib/analytics_projection";
import { inScope, resolveAnalyticsScope, scopeDepartments } from "./lib/departmentScope";
import type { Doc, Id } from "./_generated/dataModel";
import { query } from "./_generated/server";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type AnalyticsOverview = {
  students: number;
  sections: number;
  sessionsHeld: number;
  openAlerts: number;
};

/*
 * Every query here is limited to the caller's scope: an admin sees the whole
 * institution, a department authority only their departments' courses and the
 * students enrolled in them (see resolveAnalyticsScope).
 */

/** Cohort counters the analytics landing cards render. */
export const overview = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args): Promise<AnalyticsOverview> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);

    const scope = await resolveAnalyticsScope(ctx, caller);

    const [students, openAlerts, activeSessions, pausedSessions, closedSessions] =
      await Promise.all([
        ctx.db
          .query("users")
          .withIndex("by_institution", (q) => q.eq("institutionId", caller.institutionId))
          .collect(),
        ctx.db
          .query("review_alerts")
          .withIndex("by_institution_status_detected", (q) =>
            q.eq("institutionId", caller.institutionId).eq("status", "open"),
          )
          .collect(),
        ctx.db
          .query("class_sessions")
          .withIndex("by_institution_status", (q) =>
            q.eq("institutionId", caller.institutionId).eq("status", "active"),
          )
          .collect(),
        ctx.db
          .query("class_sessions")
          .withIndex("by_institution_status", (q) =>
            q.eq("institutionId", caller.institutionId).eq("status", "paused"),
          )
          .collect(),
        ctx.db
          .query("class_sessions")
          .withIndex("by_institution_status", (q) =>
            q.eq("institutionId", caller.institutionId).eq("status", "closed"),
          )
          .collect(),
      ]);
    const sessions = [...activeSessions, ...pausedSessions, ...closedSessions].filter((session) =>
      inScope(scope.sectionIds, session.sectionId),
    );

    let sections = 0;
    for (const course of scope.courses) {
      const rows = await ctx.db
        .query("sections")
        .withIndex("by_course", (q) => q.eq("courseId", course._id))
        .collect();
      sections += rows.length;
    }

    return {
      students: students.filter(
        (user) => user.role === "student" && inScope(scope.studentIds, user._id),
      ).length,
      sections,
      sessionsHeld: sessions.length,
      openAlerts: openAlerts.filter((alert) => inScope(scope.studentIds, alert.studentId)).length,
    };
  },
});

export type TrajectoryRow = {
  studentId: Id<"users">;
  studentName: string;
  studentEmail: string;
  usn: string | null;
  summary: StudentTrajectory["summary"];
  consecutiveMisses: number;
  trend: StudentTrajectory["trend"];
  atRisk: boolean;
  factors: string[];
};

/** Per-student attendance trajectory against the institutional threshold. */
export const attendanceTrajectories = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args): Promise<TrajectoryRow[]> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    const scope = await resolveAnalyticsScope(ctx, caller);
    const students = await ctx.db
      .query("users")
      .withIndex("by_institution", (q) => q.eq("institutionId", caller.institutionId))
      .collect();

    const rows: TrajectoryRow[] = [];
    for (const student of students) {
      if (student.role !== "student" || student.status !== "active") continue;
      if (!inScope(scope.studentIds, student._id)) continue;
      const trajectory = analyzeTrajectory(
        await studentTrajectoryRecords(ctx, {
          studentId: student._id,
          sectionIds: scope.sectionIds,
        }),
      );
      rows.push({
        studentId: student._id,
        studentName: student.name,
        studentEmail: student.email,
        usn: student.usn ?? null,
        summary: trajectory.summary,
        consecutiveMisses: trajectory.consecutiveMisses,
        trend: trajectory.trend,
        atRisk: trajectory.atRisk,
        factors: trajectory.factors,
      });
    }

    return rows.sort(
      (a, b) =>
        Number(b.atRisk) - Number(a.atRisk) ||
        a.summary.percentage - b.summary.percentage ||
        a.studentName.localeCompare(b.studentName),
    );
  },
});

/** Subject-level trends: attendance rate, flagged/rejected counts, late arrivals. */
export const sectionTrends = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args): Promise<SectionTrendRow[]> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    const { courses } = await resolveAnalyticsScope(ctx, caller);

    const inputs = [];
    for (const course of courses) {
      const sections = await ctx.db
        .query("sections")
        .withIndex("by_course", (q) => q.eq("courseId", course._id))
        .collect();
      for (const section of sections) {
        const [sessions, enrollments, events] = await Promise.all([
          ctx.db
            .query("class_sessions")
            .withIndex("by_section_started", (q) => q.eq("sectionId", section._id))
            .collect(),
          ctx.db
            .query("enrollments")
            .withIndex("by_section", (q) => q.eq("sectionId", section._id))
            .collect(),
          ctx.db
            .query("attendance_events")
            .withIndex("by_section_captured", (q) => q.eq("sectionId", section._id))
            .collect(),
        ]);
        inputs.push({
          section: {
            sectionId: section._id as string,
            courseCode: course.code,
            courseTitle: course.title,
            enrolledCount: enrollments.length,
          },
          sessions: sessions.map((session) => ({
            sessionId: session._id as string,
            startedAt: session.startedAt,
          })),
          events: events
            .filter((event) => event.sessionId !== undefined)
            .map((event) => ({
              sessionId: event.sessionId as string,
              studentId: event.studentId as string,
              state: event.state,
              capturedAt: event.capturedAt,
            })),
        });
      }
    }

    return summarizeSectionTrends(inputs);
  },
});

export type AnomalyDashboardResult = {
  sinceMs: number;
  proxyAttempts: Array<{
    studentId: string;
    studentName: string | null;
    studentEmail: string | null;
    flaggedCount: number;
    reasonCodes: string[];
    latestAt: number;
  }>;
  verification: ReturnType<typeof summarizeVerificationAnomalies>;
};

/** Proxy-attempt and verification-anomaly dashboards over the lookback window. */
export const anomalyDashboard = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args): Promise<AnomalyDashboardResult> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    const scope = await resolveAnalyticsScope(ctx, caller);
    const now = Date.now();
    const sinceMs = now - PROXY_LOOKBACK_DAYS * MS_PER_DAY;

    const flaggedEvents = (
      await ctx.db
        .query("attendance_events")
        .withIndex("by_institution_capturedAt", (q) =>
          q.eq("institutionId", caller.institutionId).gte("capturedAt", sinceMs),
        )
        .collect()
    ).filter(
      (event) =>
        event.state === "flagged" &&
        event.decision !== undefined &&
        inScope(scope.sectionIds, event.sectionId),
    );

    const proxyRows = summarizeProxyAttempts(
      flaggedEvents.map((event) => ({
        studentId: event.studentId as string,
        reasonCodes: event.decision?.reasonCodes ?? [],
        capturedAt: event.capturedAt,
      })),
      sinceMs,
    );

    const students = await ctx.db
      .query("users")
      .withIndex("by_institution", (q) => q.eq("institutionId", caller.institutionId))
      .collect();
    const studentById = new Map(students.map((user) => [user._id as string, user] as const));

    const ledgerRows = (
      await ctx.db
        .query("event_ledger")
        .withIndex("by_institution_createdAt", (q) =>
          q.eq("institutionId", caller.institutionId).gte("createdAt", sinceMs),
        )
        .collect()
    ).filter(
      (row) =>
        (VERIFICATION_ANOMALY_TYPES as readonly string[]).includes(row.type) &&
        inScope(scope.studentIds, row.subjectUserId),
    );

    return {
      sinceMs,
      proxyAttempts: proxyRows.map((row) => ({
        ...row,
        studentName: studentById.get(row.studentId)?.name ?? null,
        studentEmail: studentById.get(row.studentId)?.email ?? null,
      })),
      verification: summarizeVerificationAnomalies(
        ledgerRows.map((row) => ({
          type: row.type,
          subjectUserId: row.subjectUserId !== undefined ? (row.subjectUserId as string) : null,
          createdAt: row.createdAt,
        })),
        sinceMs,
        PROXY_LOOKBACK_DAYS,
      ),
    };
  },
});

export type ReportRow = {
  studentName: string;
  studentEmail: string;
  courseCode: string;
  sectionName: string;
  state: AttendanceRecordState;
  reasonCodes: string[];
  capturedAt: number;
};

export type ReportRowsResult = {
  period: ReportPeriod;
  label: string;
  startMs: number;
  endMs: number;
  /** Codes of the departments the report is limited to; null when it covers the institution. */
  departments: string[] | null;
  rows: ReportRow[];
  summary: {
    total: number;
    verified: number;
    flagged: number;
    rejected: number;
    absent: number;
    pending: number;
  };
};

/**
 * Rolling-window attendance report rows feeding the CSV/PDF exports: one
 * record per (session, student) for every class held in the window,
 * including absentees of closed sessions (see isAbsence).
 */
export const reportRows = query({
  args: { actorToken: v.string(), period: v.string() },
  handler: async (ctx, args): Promise<ReportRowsResult> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    if (!isReportPeriod(args.period)) throw new ConvexError("invalid_period");
    const period = args.period as ReportPeriod;

    const window = reportWindow(period, Date.now());

    const events = await ctx.db
      .query("attendance_events")
      .withIndex("by_institution_capturedAt", (q) =>
        q
          .eq("institutionId", caller.institutionId)
          .gte("capturedAt", window.startMs)
          .lt("capturedAt", window.endMs),
      )
      .collect();

    type ReportRecord = {
      studentId: Id<"users">;
      sectionId: Id<"sections">;
      state: AttendanceRecordState;
      reasonCodes: string[];
      capturedAt: number;
    };

    // One record per (session, student): a session that emitted pending then
    // flagged then verified events is one record, resolved to its latest.
    // capturedAt ties break by seq so the choice is deterministic.
    const bySessionStudent = new Map<string, Doc<"attendance_events">>();
    for (const event of events) {
      if (event.sessionId === undefined) continue;
      const key = `${event.sessionId}:${event.studentId}`;
      const existing = bySessionStudent.get(key);
      if (
        existing === undefined ||
        event.capturedAt > existing.capturedAt ||
        (event.capturedAt === existing.capturedAt && event.seq > existing.seq)
      ) {
        bySessionStudent.set(key, event);
      }
    }
    const records: ReportRecord[] = [...bySessionStudent.values()].map((event) => ({
      studentId: event.studentId,
      sectionId: event.sectionId,
      state: projectAttendanceState(event.state),
      reasonCodes: event.decision?.reasonCodes ?? [],
      capturedAt: event.capturedAt,
    }));

    const sectionCache = new Map<Id<"sections">, { sectionName: string; courseCode: string }>();
    // Records of sections outside the caller's scope find no entry here and drop out below.
    const { courses } = await resolveAnalyticsScope(ctx, caller);
    for (const course of courses) {
      const sections = await ctx.db
        .query("sections")
        .withIndex("by_course", (q) => q.eq("courseId", course._id))
        .collect();
      for (const section of sections) {
        sectionCache.set(section._id, { sectionName: section.name, courseCode: course.code });
        const sessions = await ctx.db
          .query("class_sessions")
          .withIndex("by_section_started", (q) =>
            q
              .eq("sectionId", section._id)
              .gte("startedAt", window.startMs)
              .lt("startedAt", window.endMs),
          )
          .collect();
        if (sessions.length === 0) continue;
        const enrollments = await ctx.db
          .query("enrollments")
          .withIndex("by_section", (q) => q.eq("sectionId", section._id))
          .collect();
        for (const session of sessions) {
          for (const enrollment of enrollments) {
            const attended = bySessionStudent.has(`${session._id}:${enrollment.studentId}`);
            if (isAbsence({ session, enrolledAt: enrollment.enrolledAt, attended })) {
              records.push({
                studentId: enrollment.studentId,
                sectionId: section._id,
                state: "absent",
                reasonCodes: [],
                capturedAt: session.startedAt,
              });
            }
          }
        }
      }
    }

    const userCache = new Map<Id<"users">, Doc<"users"> | null>();
    const rows: ReportRow[] = [];
    for (const record of records.sort((a, b) => a.capturedAt - b.capturedAt)) {
      const section = sectionCache.get(record.sectionId);
      if (section === undefined) continue;

      let student = userCache.get(record.studentId);
      if (student === undefined) {
        student = await ctx.db.get(record.studentId);
        userCache.set(record.studentId, student);
      }
      if (student === null) continue;

      rows.push({
        studentName: student.name,
        studentEmail: student.email,
        courseCode: section.courseCode,
        sectionName: section.sectionName,
        state: record.state,
        reasonCodes: record.reasonCodes,
        capturedAt: record.capturedAt,
      });
    }

    const summary = {
      total: rows.length,
      verified: 0,
      flagged: 0,
      rejected: 0,
      absent: 0,
      pending: 0,
    };
    for (const row of rows) {
      if (row.state === "verified" || row.state === "corrected") summary.verified += 1;
      else if (row.state === "flagged") summary.flagged += 1;
      else if (row.state === "rejected") summary.rejected += 1;
      else if (row.state === "absent") summary.absent += 1;
      else summary.pending += 1;
    }

    return {
      period,
      label: window.label,
      startMs: window.startMs,
      endMs: window.endMs,
      departments:
        (await scopeDepartments(ctx, caller))?.map((department) => department.code) ?? null,
      rows,
      summary,
    };
  },
});
