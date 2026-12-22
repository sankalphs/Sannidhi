import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { mintBundleKey, signRecord } from "@/lib/offline/bundle";
import { createBackend, seedCampus, tokenFor, type Backend, type Campus } from "./harness";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let t: Backend;
let campus: Campus;

beforeEach(async () => {
  t = createBackend();
  campus = await seedCampus(t, "ALPHA");
});

afterEach(() => {
  vi.useRealTimers();
});

/** Runs every scheduled follow-up, and whatever those schedule in turn. */
async function drain(): Promise<void> {
  vi.useFakeTimers();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
}

describe("pruneExpiredAuthRows", () => {
  it("deletes a backlog larger than one run and keeps every row still in use", async () => {
    const now = Date.now();
    await t.run(async (ctx) => {
      const challenge = (name: string, expiresAt: number) =>
        ctx.db.insert("auth_challenges", {
          challenge: name,
          purpose: "authentication" as const,
          expiresAt,
        });
      for (let i = 0; i < 1100; i += 1) await challenge(`dead-${i}`, now - 2 * DAY);
      await challenge("live", now + 5 * MINUTE);
      await challenge("just-expired", now - MINUTE);

      const session = (tokenHash: string, expiresAt: number) =>
        ctx.db.insert("sessions", {
          userId: campus.admin,
          tokenHash,
          createdAt: now - 10 * DAY,
          expiresAt,
        });
      await session("dead", now - 2 * DAY);
      await session("live", now + DAY);

      const attempts = (subjectKey: string, windowStartAt: number) =>
        ctx.db.insert("password_login_attempts", { subjectKey, attempts: 5, windowStartAt });
      await attempts("dead", now - 2 * DAY);
      await attempts("live", now);
    });

    await t.mutation(internal.maintenance.pruneExpiredAuthRows, {});
    await drain();

    const left = await t.run(async (ctx) => ({
      challenges: (await ctx.db.query("auth_challenges").collect()).map((row) => row.challenge),
      sessions: (await ctx.db.query("sessions").collect()).map((row) => row.tokenHash),
      attempts: (await ctx.db.query("password_login_attempts").collect()).map(
        (row) => row.subjectKey,
      ),
    }));
    expect(left).toEqual({
      challenges: ["live", "just-expired"],
      sessions: ["live"],
      attempts: ["live"],
    });
  });
});

describe("pruneExpiredAuditEvents", () => {
  it("clears a backlog larger than one run, up to each institution's own horizon", async () => {
    const beta = await seedCampus(t, "BETA");
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("policy_rows", {
        institutionId: campus.institutionId,
        scope: "institution",
        settings: { retentionDays: 30 },
        revision: 1,
        createdByUserId: campus.admin,
        createdAt: now,
      });
      const event = (institutionId: Id<"institutions">, seq: number, createdAt: number) =>
        ctx.db.insert("event_ledger", {
          institutionId,
          category: "identity",
          type: "test",
          payload: {},
          seq,
          eventHash: `${seq}`,
          createdAt,
        });
      for (let seq = 0; seq < 450; seq += 1) {
        await event(campus.institutionId, seq, now - 40 * DAY);
      }
      await event(campus.institutionId, 450, now - 20 * DAY);
      await event(beta.institutionId, 0, now - 40 * DAY);
    });

    await t.mutation(internal.maintenance.pruneExpiredAuditEvents, {});
    await drain();

    const left = await t.run(async (ctx) => ctx.db.query("event_ledger").collect());
    expect(left.map((row) => [row.institutionId, row.seq])).toEqual([
      [campus.institutionId, 450],
      [beta.institutionId, 0],
    ]);
  });
});

describe("offline sync after the class window", () => {
  /** An active class whose window ended `endedAgo` ms ago, with offline capture authorized. */
  async function endedSession(endedAgo: number) {
    const key = mintBundleKey();
    const sessionId = await t.run(async (ctx) => {
      const previous = (await ctx.db.get(campus.cs.sessionId))!;
      return ctx.db.insert("class_sessions", {
        institutionId: previous.institutionId,
        courseId: previous.courseId,
        sectionId: previous.sectionId,
        venueId: previous.venueId,
        facultyId: previous.facultyId,
        kind: "guest",
        status: "active",
        startedAt: Date.now() - endedAgo - 45 * MINUTE,
        windowEndsAt: Date.now() - endedAgo,
        offlineKey: key,
      });
    });
    const record = await signRecord(key, {
      sessionId,
      sectionId: campus.cs.sectionId,
      studentId: campus.cs.studentId,
      capturedAt: Date.now() - endedAgo - 30 * MINUTE,
      nonce: "nonce-1",
    });
    const sync = async () =>
      t.mutation(api.offlineSync.syncOfflineBatch, {
        actorToken: await tokenFor(campus.faculty, "faculty"),
        records: [
          {
            ...record,
            sessionId,
            sectionId: campus.cs.sectionId,
            studentId: campus.cs.studentId,
          },
        ],
      });
    const statusNow = () => t.run(async (ctx) => (await ctx.db.get(sessionId))?.status);
    return { sessionId, sync, statusNow };
  }

  it("still accepts records after the session closed itself", async () => {
    const { sync, statusNow } = await endedSession(30 * MINUTE);
    await t.mutation(internal.maintenance.expireStaleChallenges, {});
    expect(await statusNow()).toBe("closed");

    const { results } = await sync();
    expect(results).toHaveLength(1);
    // No registered device, so the risk engine asks for more; what matters is
    // that the record was judged instead of dropped as an invalid signature.
    expect(results[0].status).not.toBe("invalid_signature");
    const events = await t.run(async (ctx) =>
      ctx.db
        .query("attendance_events")
        .filter((q) => q.eq(q.field("origin"), "offline-faculty"))
        .collect(),
    );
    expect(events).toHaveLength(1);
  });

  it("refuses the whole batch once faculty closed the session, so the device keeps its queue", async () => {
    const { sessionId, sync } = await endedSession(MINUTE);
    await t.mutation(api.classSessions.close, {
      actorToken: await tokenFor(campus.faculty, "faculty"),
      sessionId,
    });
    await expect(sync()).rejects.toThrow("offline_key_retired");
  });

  it("closes sync for good after the 7-day grace period", async () => {
    const { sync } = await endedSession(8 * DAY);
    await expect(sync()).rejects.toThrow("offline_sync_window_closed");
  });
});

describe("review alert scan", () => {
  const STUDENTS = 12;

  /** Adds students who missed all of ten closed classes, which is more than one page of users. */
  async function seedAbsentees(target: Campus): Promise<void> {
    await t.run(async (ctx) => {
      const template = (await ctx.db.get(target.cs.sessionId))!;
      const now = Date.now();
      for (let i = 1; i <= 10; i += 1) {
        await ctx.db.insert("class_sessions", {
          institutionId: template.institutionId,
          courseId: template.courseId,
          sectionId: template.sectionId,
          venueId: template.venueId,
          facultyId: template.facultyId,
          kind: "guest",
          status: "closed",
          startedAt: now - i * DAY,
          windowEndsAt: now - i * DAY + 45 * MINUTE,
          closedAt: now - i * DAY + 45 * MINUTE,
        });
      }
      for (let i = 0; i < STUDENTS; i += 1) {
        const studentId = await ctx.db.insert("users", {
          institutionId: target.institutionId,
          email: `absent-${i}@${target.institutionId}.test`,
          name: `Absent ${i}`,
          role: "student",
          status: "active",
          createdAt: now,
        });
        await ctx.db.insert("enrollments", {
          studentId,
          sectionId: target.cs.sectionId,
          enrolledAt: now - 30 * DAY,
        });
      }
    });
  }

  async function absenteeAlerts(institutionId: Id<"institutions">) {
    return t.run(async (ctx) => {
      const alerts = await ctx.db.query("review_alerts").collect();
      const students = await Promise.all(
        alerts
          .filter((alert) => alert.institutionId === institutionId)
          .map(async (alert) => ctx.db.get(alert.studentId!)),
      );
      return students.map((student) => student!.name).filter((name) => name.startsWith("Absent"));
    });
  }

  it("covers every student of every institution, and adds nothing on a second run", async () => {
    const beta = await seedCampus(t, "BETA");
    await seedAbsentees(campus);
    await seedAbsentees(beta);

    for (let run = 0; run < 2; run += 1) {
      await t.mutation(internal.reviewAlerts.scanReviewAlerts, {});
      await drain();
      for (const { institutionId } of [campus, beta]) {
        const names = await absenteeAlerts(institutionId);
        expect(names).toHaveLength(STUDENTS);
        expect(new Set(names).size).toBe(STUDENTS);
      }
    }
  });

  it("lets an admin page through their own institution only", async () => {
    const beta = await seedCampus(t, "BETA");
    await seedAbsentees(campus);
    await seedAbsentees(beta);

    const actorToken = await tokenFor(campus.admin, "admin");
    let pages = 0;
    let created = 0;
    let cursor: string | null = null;
    do {
      const page: { alertsCreated: number; nextCursor: string | null } = await t.mutation(
        api.reviewAlerts.triggerScan,
        { actorToken, cursor },
      );
      pages += 1;
      created += page.alertsCreated;
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(pages).toBeGreaterThan(1);
    expect(created).toBeGreaterThanOrEqual(STUDENTS);
    expect(await absenteeAlerts(campus.institutionId)).toHaveLength(STUDENTS);
    expect(await absenteeAlerts(beta.institutionId)).toHaveLength(0);
  });

  it("finishes the scan for a frontend that calls once without a cursor", async () => {
    const beta = await seedCampus(t, "BETA");
    await seedAbsentees(campus);
    await seedAbsentees(beta);

    const actorToken = await tokenFor(campus.admin, "admin");
    await t.mutation(api.reviewAlerts.triggerScan, { actorToken });
    expect((await absenteeAlerts(campus.institutionId)).length).toBeLessThan(STUDENTS);
    await drain();

    expect(await absenteeAlerts(campus.institutionId)).toHaveLength(STUDENTS);
    expect(await absenteeAlerts(beta.institutionId)).toHaveLength(0);
  });
});
