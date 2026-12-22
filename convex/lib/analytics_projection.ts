import { isAbsence, projectAttendanceState } from "../../src/lib/attendance/projection";
import type { TrajectoryRecord } from "../../src/lib/analytics/trajectory";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { inScope } from "./departmentScope";

/**
 * Resolves one attendance record per (session, student): of all the events a
 * student generated for a session, only the latest counts. A check-in that
 * lands step_up then verified is one record, not two; a spot-recheck that
 * flips a verified record to flagged is still that same one record. Ties on
 * capturedAt break by seq — the per-institution chain counter — so the
 * resolved record is deterministic regardless of collection order.
 */
export function latestEventBySession(
  events: Array<Doc<"attendance_events">>,
): Map<Id<"class_sessions">, Doc<"attendance_events">> {
  const latest = new Map<Id<"class_sessions">, Doc<"attendance_events">>();
  for (const event of events) {
    if (event.sessionId === undefined) continue;
    const current = latest.get(event.sessionId);
    if (
      current === undefined ||
      event.capturedAt > current.capturedAt ||
      (event.capturedAt === current.capturedAt && event.seq > current.seq)
    ) {
      latest.set(event.sessionId, event);
    }
  }
  return latest;
}

/**
 * Closed sessions of the student's enrolled sections that count as absences
 * (see isAbsence), given every attendance event the student has. Sessions
 * before a student joined a section, and open or paused sessions, never count.
 */
export async function missedClassSessions(
  ctx: QueryCtx,
  args: {
    studentId: Id<"users">;
    events: Array<Doc<"attendance_events">>;
    sectionIds?: ReadonlySet<Id<"sections">> | null;
  },
): Promise<Array<Doc<"class_sessions">>> {
  const attendedSessionIds = new Set(args.events.map((event) => event.sessionId));
  const enrollments = await ctx.db
    .query("enrollments")
    .withIndex("by_student", (q) => q.eq("studentId", args.studentId))
    .collect();

  const missed: Array<Doc<"class_sessions">> = [];
  for (const enrollment of enrollments) {
    if (!inScope(args.sectionIds ?? null, enrollment.sectionId)) continue;
    const sessions = await ctx.db
      .query("class_sessions")
      .withIndex("by_section_started", (q) =>
        q.eq("sectionId", enrollment.sectionId).gte("startedAt", enrollment.enrolledAt),
      )
      .collect();
    for (const session of sessions) {
      const attended = attendedSessionIds.has(session._id);
      if (isAbsence({ session, enrolledAt: enrollment.enrolledAt, attended })) {
        missed.push(session);
      }
    }
  }
  return missed;
}

/** Every attendance event of one student, for studentTrajectoryRecords and flaggedEventsSince. */
export async function eventsForStudent(
  ctx: QueryCtx,
  studentId: Id<"users">,
): Promise<Array<Doc<"attendance_events">>> {
  return ctx.db
    .query("attendance_events")
    .withIndex("by_student_section", (q) => q.eq("studentId", studentId))
    .collect();
}

/**
 * Single source of truth for trajectory records: a student's own attendance
 * events resolved to one record per session, plus an "absent" record for
 * every missed class session. `sectionIds` limits both to those sections.
 * Pass `events` when the caller already read them (see eventsForStudent).
 */
export async function studentTrajectoryRecords(
  ctx: QueryCtx,
  args: {
    studentId: Id<"users">;
    sectionIds?: ReadonlySet<Id<"sections">> | null;
    events?: Array<Doc<"attendance_events">>;
  },
): Promise<TrajectoryRecord[]> {
  const events = (args.events ?? (await eventsForStudent(ctx, args.studentId))).filter((event) =>
    inScope(args.sectionIds ?? null, event.sectionId),
  );

  const records: TrajectoryRecord[] = [...latestEventBySession(events).values()].map((event) => ({
    state: projectAttendanceState(event.state),
    capturedAt: event.capturedAt,
  }));
  for (const session of await missedClassSessions(ctx, { ...args, events })) {
    records.push({ state: "absent", capturedAt: session.startedAt });
  }
  return records;
}

/** The flagged decision events among `events` within the proxy lookback window. */
export function flaggedEventsSince(
  events: Array<Doc<"attendance_events">>,
  sinceMs: number,
): Array<Doc<"attendance_events">> {
  return events.filter(
    (event) =>
      event.state === "flagged" && event.decision !== undefined && event.capturedAt >= sinceMs,
  );
}
