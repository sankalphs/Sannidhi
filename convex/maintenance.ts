import {
  SESSION_CHALLENGE_RETENTION_MS,
  SESSION_WINDOW_GRACE_MS,
} from "../src/lib/session-challenge/config";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { parseTtlMs } from "./lib/attendance_event";
import type { Id } from "./_generated/dataModel";
import { buildRetentionTable, MS_PER_DAY } from "./lib/retentionSweep";

const MAX_CHALLENGE_PRUNES_PER_RUN = 200;
const MAX_SESSION_AUTOCLOSES_PER_RUN = 100;
const MAX_AUDIT_PRUNES_PER_RUN = 200;
const BATCH_SIZE = 50;
const MAX_AUTH_PRUNES_PER_TABLE = 500;
/** Expired sign-in rows are kept this long, so a sweep can never race a ceremony in progress. */
const AUTH_ROW_GRACE_MS = MS_PER_DAY;

const DEFAULT_AUDIT_RETENTION_DAYS = 730;

export const expireStaleChallenges = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - SESSION_CHALLENGE_RETENTION_MS;

    let prunedChallenges = 0;
    pruneLoop: for (;;) {
      const batch = await ctx.db
        .query("session_challenges")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", cutoff))
        .take(BATCH_SIZE);
      if (batch.length === 0) break;
      for (const challenge of batch) {
        const redemptions = await ctx.db
          .query("session_challenge_redemptions")
          .withIndex("by_challenge_student", (q) => q.eq("challengeId", challenge._id))
          .collect();
        for (const redemption of redemptions) await ctx.db.delete(redemption._id);
        await ctx.db.delete(challenge._id);
        prunedChallenges += 1;
        if (prunedChallenges >= MAX_CHALLENGE_PRUNES_PER_RUN) break pruneLoop;
      }
    }

    let autoClosedSessions = 0;
    const graceCutoff = now - SESSION_WINDOW_GRACE_MS;
    closeLoop: for (;;) {
      const batch = await ctx.db
        .query("class_sessions")
        .withIndex("by_status_windowEndsAt", (q) =>
          q.eq("status", "active").lt("windowEndsAt", graceCutoff),
        )
        .take(Math.min(BATCH_SIZE, MAX_SESSION_AUTOCLOSES_PER_RUN - autoClosedSessions));
      if (batch.length === 0) break;
      for (const session of batch) {
        await ctx.db.patch(session._id, {
          status: "closed",
          closedAt: now,
          // offlineKey stays: a faculty device that was offline for the whole
          // class syncs after this, until OFFLINE_SYNC_GRACE_MS runs out.
        });
        // Auto-close has no actor; every faculty-driven transition carries one.
        await ctx.runMutation(internal.ledger.appendLedgerEvent, {
          institutionId: session.institutionId,
          category: "attendance",
          type: "session.auto_closed",
          payload: { sessionId: session._id, sectionId: session.sectionId },
        });
        autoClosedSessions += 1;
        if (autoClosedSessions >= MAX_SESSION_AUTOCLOSES_PER_RUN) break closeLoop;
      }
    }

    return {
      prunedChallenges,
      autoClosedSessions,
      challengesRemaining: prunedChallenges >= MAX_CHALLENGE_PRUNES_PER_RUN,
      sessionsRemaining: autoClosedSessions >= MAX_SESSION_AUTOCLOSES_PER_RUN,
    };
  },
});

/**
 * Deletes sign-in rows that can no longer be used: expired WebAuthn challenges,
 * expired sessions and finished password throttle windows. Signed-out visitors
 * create the first and last kind, so without this they grow without limit.
 */
export const pruneExpiredAuthRows = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    const cutoff = Date.now() - AUTH_ROW_GRACE_MS;
    const batches = await Promise.all([
      ctx.db
        .query("auth_challenges")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", cutoff))
        .take(MAX_AUTH_PRUNES_PER_TABLE),
      ctx.db
        .query("sessions")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", cutoff))
        .take(MAX_AUTH_PRUNES_PER_TABLE),
      ctx.db
        .query("password_login_attempts")
        .withIndex("by_windowStartAt", (q) => q.lt("windowStartAt", cutoff))
        .take(MAX_AUTH_PRUNES_PER_TABLE),
    ]);
    const rows = batches.flat();
    for (const row of rows) await ctx.db.delete(row._id);

    if (batches.some((batch) => batch.length === MAX_AUTH_PRUNES_PER_TABLE)) {
      await ctx.scheduler.runAfter(0, internal.maintenance.pruneExpiredAuthRows, {});
    }
    return { deleted: rows.length };
  },
});

/**
 * Retention sweep for both audit chains (event_ledger + attendance_events).
 * Each institution's effective retention (its institution-scope policy's
 * retentionDays, else the env horizon) sets a per-institution cutoff; rows are
 * deleted oldest-first, capped per run to stay inside mutation limits. A run
 * that leaves expired rows behind schedules the next one at once: a college
 * writes far more rows a day than one run deletes. Chain verifiers treat the oldest
 * surviving row as a fresh anchor once history is pruned from underneath it.
 */
export const pruneExpiredAuditEvents = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ prunedLedgerEvents: number; prunedAttendanceEvents: number }> => {
    const now = Date.now();
    // Env read stays in the handler so runs pick up the current value, not an import-time snapshot.
    const envRetentionDays = parseTtlMs(
      process.env.SANNIDHI_RETENTION_DAYS,
      DEFAULT_AUDIT_RETENTION_DAYS,
    );

    const institutions = await ctx.db.query("institutions").collect();
    const policyRows = await ctx.db.query("policy_rows").collect();
    const retentionTable = buildRetentionTable({
      institutions: institutions.map((institution) => ({ _id: institution._id })),
      policyRows: policyRows.map((row) => ({
        institutionId: row.institutionId,
        scope: row.scope,
        settings: row.settings,
      })),
      envRetentionDays,
    });
    // Sweep per institution with that institution's own cutoff. One
    // institution's kept (long-retention) rows can never front-run another
    // institution's prunable rows, so retention can't be starved by table
    // layout. A per-institution quota keeps the walk fair when one
    // institution's backlog alone would eat the whole run budget, and the
    // starting position rotates daily so every institution gets a turn at
    // the front of the line across days.
    const perInstitutionQuota = Math.max(
      1,
      Math.floor(MAX_AUDIT_PRUNES_PER_RUN / Math.max(1, retentionTable.length)),
    );
    const dayTick = Math.floor(now / (24 * 60 * 60 * 1000));
    const startIndex = dayTick % retentionTable.length;

    let prunedLedgerEvents = 0;
    let prunedAttendanceEvents = 0;
    let backlog = false;

    for (let offset = 0; offset < retentionTable.length; offset += 1) {
      const entry = retentionTable[(startIndex + offset) % retentionTable.length];
      const ledgerCutoff = now - entry.retentionDays * MS_PER_DAY;
      const institutionId = entry.institutionId as Id<"institutions">;

      if (prunedLedgerEvents < MAX_AUDIT_PRUNES_PER_RUN) {
        const ledgerQuota = Math.min(
          perInstitutionQuota,
          MAX_AUDIT_PRUNES_PER_RUN - prunedLedgerEvents,
        );
        const range = await ctx.db
          .query("event_ledger")
          .withIndex("by_institution_createdAt", (q) =>
            q.eq("institutionId", institutionId).lt("createdAt", ledgerCutoff),
          )
          .take(ledgerQuota);
        backlog ||= range.length === ledgerQuota;
        for (const row of range) {
          await ctx.db.delete(row._id);
          prunedLedgerEvents += 1;
        }
      }

      if (prunedAttendanceEvents < MAX_AUDIT_PRUNES_PER_RUN) {
        const attendanceQuota = Math.min(
          perInstitutionQuota,
          MAX_AUDIT_PRUNES_PER_RUN - prunedAttendanceEvents,
        );
        const range = await ctx.db
          .query("attendance_events")
          .withIndex("by_institution_capturedAt", (q) =>
            q.eq("institutionId", institutionId).lt("capturedAt", ledgerCutoff),
          )
          .take(attendanceQuota);
        backlog ||= range.length === attendanceQuota;
        for (const row of range) {
          await ctx.db.delete(row._id);
          prunedAttendanceEvents += 1;
        }
      }

      if (
        prunedLedgerEvents >= MAX_AUDIT_PRUNES_PER_RUN &&
        prunedAttendanceEvents >= MAX_AUDIT_PRUNES_PER_RUN
      ) {
        break;
      }
    }

    if (backlog) {
      await ctx.scheduler.runAfter(0, internal.maintenance.pruneExpiredAuditEvents, {});
    }
    return { prunedLedgerEvents, prunedAttendanceEvents };
  },
});
