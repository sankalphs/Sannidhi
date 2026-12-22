import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";

import {
  analyzeTrajectory,
  deriveAlerts,
  PROXY_LOOKBACK_DAYS,
  summarizeProxyAttempts,
  VERIFICATION_ANOMALY_TYPES,
  type ProxyAttemptRow,
  type ReviewAlertKind,
} from "../src/lib/analytics";
import { requireAdminUser, requireAnalyticsAuthority } from "./lib/actor";
import {
  eventsForStudent,
  flaggedEventsSince,
  studentTrajectoryRecords,
} from "./lib/analytics_projection";
import { inScope, resolveAnalyticsScope, type AnalyticsScope } from "./lib/departmentScope";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_ALERTS_PER_LIST = 200;
/** Ceiling on alerts scanned per status when department scope filters most of them out. */
const MAX_ALERT_SCAN = 500;
const MAX_RESOLUTION_NOTE_LENGTH = 1000;
/**
 * Users per scan transaction. Convex allows 32,000 document reads in one, and
 * a student with six courses costs about 600 for each term of history.
 */
const SCAN_PAGE_SIZE = 5;
const ALERT_CREATED_TYPE = "analytics.review_alert_created";
const ALERT_RESOLVED_TYPE = "analytics.review_alert_resolved";

/** Ledger security-event window backing proxy and verification-anomaly alerts. */
export function alertLookbackMs(now: number): number {
  return now - PROXY_LOOKBACK_DAYS * MS_PER_DAY;
}

async function hasOpenAlert(
  ctx: MutationCtx,
  args: { kind: ReviewAlertKind; studentId: Id<"users"> },
): Promise<boolean> {
  const rows = await ctx.db
    .query("review_alerts")
    .withIndex("by_student", (q) => q.eq("studentId", args.studentId))
    .collect();
  return rows.some((row) => row.kind === args.kind && row.status === "open");
}

async function countVerificationAnomalies(
  ctx: MutationCtx,
  args: { studentId: Id<"users">; sinceMs: number },
): Promise<number> {
  let count = 0;
  for (const type of VERIFICATION_ANOMALY_TYPES) {
    const rows = await ctx.db
      .query("event_ledger")
      .withIndex("by_subject_category_type_created", (q) =>
        q
          .eq("subjectUserId", args.studentId)
          .eq("category", "attendance")
          .eq("type", type)
          .gte("createdAt", args.sinceMs),
      )
      .collect();
    count += rows.length;
  }
  return count;
}

function proxyRowFromEvents(
  events: Array<Doc<"attendance_events">>,
  sinceMs: number,
): ProxyAttemptRow | null {
  return (
    summarizeProxyAttempts(
      flaggedEventsSince(events, sinceMs).map((event) => ({
        studentId: event.studentId as string,
        reasonCodes: event.decision?.reasonCodes ?? [],
        capturedAt: event.capturedAt,
      })),
      sinceMs,
    )[0] ?? null
  );
}

/**
 * Derives one student's investigation alerts from ledger projections only.
 * Idempotent — an open alert of the same kind is never duplicated; resolving
 * one lets the next scan re-raise it only if the evidence persists.
 */
async function scanStudent(ctx: MutationCtx, student: Doc<"users">): Promise<number> {
  const now = Date.now();
  const sinceMs = alertLookbackMs(now);
  const events = await eventsForStudent(ctx, student._id);
  const alerts = deriveAlerts({
    trajectory: analyzeTrajectory(
      await studentTrajectoryRecords(ctx, { studentId: student._id, events }),
    ),
    proxy: proxyRowFromEvents(events, sinceMs),
    verificationAnomalyCount: await countVerificationAnomalies(ctx, {
      studentId: student._id,
      sinceMs,
    }),
  });

  let alertsCreated = 0;
  for (const alert of alerts) {
    if (await hasOpenAlert(ctx, { kind: alert.kind, studentId: student._id })) continue;
    const alertId = await ctx.db.insert("review_alerts", {
      institutionId: student.institutionId,
      kind: alert.kind,
      studentId: student._id,
      factors: alert.factors,
      status: "open",
      detectedAt: now,
    });
    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: student.institutionId,
      category: "attendance",
      type: ALERT_CREATED_TYPE,
      subjectUserId: student._id,
      payload: { kind: alert.kind, factors: alert.factors, alertId },
    });
    alertsCreated += 1;
  }
  return alertsCreated;
}

type ScanPageResult = { alertsCreated: number; nextCursor: string | null };

/**
 * One page of the early-warning scan, over one institution or (without
 * `institutionId`) over all of them. Pass `nextCursor` back until it is null.
 */
async function scanPage(
  ctx: MutationCtx,
  args: { institutionId?: Id<"institutions">; cursor?: string | null },
): Promise<ScanPageResult> {
  const { institutionId } = args;
  const users = ctx.db.query("users");
  const page = await (
    institutionId === undefined
      ? users
      : users.withIndex("by_institution", (q) => q.eq("institutionId", institutionId))
  ).paginate({ cursor: args.cursor ?? null, numItems: SCAN_PAGE_SIZE });

  let alertsCreated = 0;
  for (const user of page.page) {
    if (user.role !== "student" || user.status !== "active") continue;
    alertsCreated += await scanStudent(ctx, user);
  }
  return { alertsCreated, nextCursor: page.isDone ? null : page.continueCursor };
}

/** The background scan. Each run handles one page of users and schedules the next. */
export const scanReviewAlerts = internalMutation({
  args: { institutionId: v.optional(v.id("institutions")), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<ScanPageResult> => {
    const result = await scanPage(ctx, args);
    if (result.nextCursor !== null) {
      await ctx.scheduler.runAfter(0, internal.reviewAlerts.scanReviewAlerts, {
        ...args,
        cursor: result.nextCursor,
      });
    }
    return result;
  },
});

/**
 * One page of a manual scan of the caller's institution. Start with
 * `cursor: null` and call again until `nextCursor` is null. A frontend from
 * before paging sends no cursor and calls once; its scan finishes in the
 * background.
 */
export const triggerScan = mutation({
  args: { actorToken: v.string(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<ScanPageResult> => {
    const { institutionId } = await requireAdminUser(ctx, args.actorToken);
    const result = await scanPage(ctx, { institutionId, cursor: args.cursor });
    if (args.cursor === undefined && result.nextCursor !== null) {
      await ctx.scheduler.runAfter(0, internal.reviewAlerts.scanReviewAlerts, {
        institutionId,
        cursor: result.nextCursor,
      });
    }
    return result;
  },
});

export type ReviewAlertRow = {
  id: Id<"review_alerts">;
  kind: ReviewAlertKind;
  status: Doc<"review_alerts">["status"];
  studentId: Id<"users"> | null;
  studentName: string | null;
  studentEmail: string | null;
  factors: string[];
  detectedAt: number;
  resolvedAt: number | null;
  resolvedByName: string | null;
  resolutionNote: string | null;
};

async function safeUser(ctx: MutationCtx | QueryCtx, userId: Id<"users"> | undefined) {
  if (userId === undefined) return null;
  try {
    return await ctx.db.get(userId);
  } catch {
    return null;
  }
}

/**
 * Inbox for admin and department authority (scoped to students of their departments' courses):
 * open alerts first, resolved history after.
 */
export const listReviewAlerts = query({
  args: {
    actorToken: v.string(),
    status: v.optional(
      v.union(v.literal("open"), v.literal("acknowledged"), v.literal("dismissed")),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<ReviewAlertRow[]> => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 100)), MAX_ALERTS_PER_LIST);

    // Three scans (one per status) so the inbox gets open alerts plus resolved
    // history without a cross-status range read. Each scan pages newest-first
    // until enough alerts the caller may review are found — a department
    // authority's inbox must not go empty because the newest alerts belong to
    // other departments. The scan is capped so a huge backlog stays bounded.
    const statuses: Array<Doc<"review_alerts">["status"]> = ["open", "acknowledged", "dismissed"];
    const scope = await resolveAnalyticsScope(ctx, caller);
    const collected: ScopedAlert[] = [];
    for (const status of statuses) {
      if (args.status !== undefined && args.status !== status) continue;
      collected.push(...(await scopedAlerts(ctx, caller.institutionId, scope, status, limit)));
    }

    const mapped = await Promise.all(
      collected.map(async ({ row, student }): Promise<ReviewAlertRow> => {
        const resolver = await safeUser(ctx, row.resolvedByUserId);
        return {
          id: row._id,
          kind: row.kind,
          status: row.status,
          studentId: row.studentId ?? null,
          studentName: student?.name ?? null,
          studentEmail: student?.email ?? null,
          factors: row.factors,
          detectedAt: row.detectedAt,
          resolvedAt: row.resolvedAt ?? null,
          resolvedByName: resolver?.name ?? null,
          resolutionNote: row.resolutionNote ?? null,
        };
      }),
    );

    return mapped.sort((a, b) => rank(a) - rank(b) || b.detectedAt - a.detectedAt).slice(0, limit);
  },
});

type ScopedAlert = { row: Doc<"review_alerts">; student: Doc<"users"> | null };

/**
 * Newest-first alerts of one status that the caller may review, joined to
 * their student. Scans past alerts outside the caller's departments instead of
 * counting them toward the display limit. Convex allows one paginated scan per
 * query, so this is a bounded take: a department authority reaches authorized
 * alerts behind up to MAX_ALERT_SCAN newer ones from other departments.
 */
async function scopedAlerts(
  ctx: QueryCtx,
  institutionId: Id<"institutions">,
  scope: AnalyticsScope,
  status: Doc<"review_alerts">["status"],
  wanted: number,
): Promise<ScopedAlert[]> {
  const rows = await ctx.db
    .query("review_alerts")
    .withIndex("by_institution_status_detected", (q) =>
      q.eq("institutionId", institutionId).eq("status", status),
    )
    .order("desc")
    .take(MAX_ALERT_SCAN);

  const found: ScopedAlert[] = [];
  for (const row of rows) {
    if (!inScope(scope.studentIds, row.studentId)) continue;
    found.push({ row, student: await safeUser(ctx, row.studentId) });
    if (found.length >= wanted) break;
  }
  return found;
}

function rank(row: ReviewAlertRow): number {
  return row.status === "open" ? 0 : 1;
}

/** Human review outcome for an alert: acknowledge (investigating) or dismiss. */
export const resolveReviewAlert = mutation({
  args: {
    actorToken: v.string(),
    alertId: v.id("review_alerts"),
    decision: v.union(v.literal("acknowledge"), v.literal("dismiss")),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireAnalyticsAuthority(ctx, args.actorToken);
    if (args.note !== undefined && args.note.trim().length > MAX_RESOLUTION_NOTE_LENGTH) {
      throw new ConvexError(`Notes are limited to ${MAX_RESOLUTION_NOTE_LENGTH} characters`);
    }
    const alert = await ctx.db.get(args.alertId);
    if (alert === null) throw new ConvexError("alert_not_found");
    if (alert.institutionId !== caller.institutionId) throw new ConvexError("unauthorized");
    const scope = await resolveAnalyticsScope(ctx, caller);
    if (!inScope(scope.studentIds, alert.studentId)) {
      throw new ConvexError("unauthorized");
    }
    if (alert.status !== "open") throw new ConvexError("alert_not_open");

    const trimmed = args.note?.trim();
    await ctx.db.patch(args.alertId, {
      status: args.decision === "acknowledge" ? "acknowledged" : "dismissed",
      resolvedAt: Date.now(),
      resolvedByUserId: caller._id,
      ...(trimmed !== undefined && trimmed.length > 0 ? { resolutionNote: trimmed } : {}),
    });

    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: alert.institutionId,
      category: "attendance",
      type: ALERT_RESOLVED_TYPE,
      subjectUserId: alert.studentId ?? undefined,
      payload: { alertId: args.alertId, action: args.decision, note: trimmed ?? null },
    });
    return { ok: true as const };
  },
});
