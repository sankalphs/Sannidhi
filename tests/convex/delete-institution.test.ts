import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id, TableNames } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { createBackend, seedCampus, type Backend, type Campus } from "./harness";

/** Adds one row to every table the campus seed leaves empty. */
async function fillRemainingTables(t: Backend, campus: Campus): Promise<void> {
  await t.run(async (ctx) => {
    const now = Date.now();
    const { institutionId, admin } = campus;
    const { studentId, sectionId, sessionId, departmentId } = campus.cs;
    const session = (await ctx.db.get(sessionId))!;
    await ctx.db.insert("password_credentials", { userId: studentId, hash: "h", createdAt: now });
    await ctx.db.insert("password_login_attempts", {
      subjectKey: `${institutionId}`,
      institutionId,
      attempts: 1,
      windowStartAt: now,
    });
    await ctx.db.insert("policy_rows", {
      institutionId,
      scope: "department",
      departmentId,
      settings: {},
      revision: 1,
      createdByUserId: admin,
      createdAt: now,
    });
    await ctx.db.insert("timetable_slots", {
      sectionId,
      venueId: session.venueId,
      dayOfWeek: 1,
      startMinutes: 540,
      endMinutes: 600,
    });
    await ctx.db.insert("invites", {
      institutionId,
      email: "x@test",
      role: "student",
      tokenHash: `${institutionId}`,
      status: "pending",
      invitedByUserId: admin,
      createdAt: now,
      expiresAt: now,
    });
    await ctx.db.insert("passkey_credentials", {
      userId: studentId,
      credentialId: `${studentId}`,
      publicKey: "k",
      counter: 0,
      createdAt: now,
    });
    const deviceId = await ctx.db.insert("devices", {
      institutionId,
      userId: studentId,
      label: "Phone",
      state: "active",
      registeredAt: now,
      stateChangedAt: now,
    });
    await ctx.db.insert("device_verifications", {
      deviceId,
      codeHash: "h",
      expiresAt: now,
      attempts: 0,
    });
    await ctx.db.insert("replacement_requests", {
      institutionId,
      studentId,
      oldDeviceId: deviceId,
      reason: "lost",
      status: "pending",
      requestedAt: now,
    });
    await ctx.db.insert("auth_challenges", {
      challenge: `${studentId}`,
      purpose: "registration",
      userId: studentId,
      expiresAt: now,
    });
    await ctx.db.insert("sessions", {
      userId: studentId,
      tokenHash: `${studentId}`,
      createdAt: now,
      expiresAt: now,
    });
    await ctx.db.insert("biometric_records", {
      userId: studentId,
      consentVersion: "1",
      consentedAt: now,
    });
    await ctx.db.insert("verification_challenges", {
      institutionId,
      sessionId,
      studentId,
      kind: "spot_recheck",
      status: "pending",
      attempts: 0,
      createdAt: now,
      expiresAt: now,
    });
    await ctx.db.insert("event_ledger", {
      institutionId,
      category: "identity",
      type: "test",
      payload: {},
      seq: 0,
      eventHash: `${institutionId}`,
      createdAt: now,
    });
    const challengeId = await ctx.db.insert("session_challenges", {
      institutionId,
      sessionId,
      nonceHash: `${sessionId}`,
      issuedAt: now,
      expiresAt: now,
    });
    await ctx.db.insert("session_challenge_redemptions", {
      challengeId,
      studentId,
      redeemedAt: now,
    });
    await ctx.db.insert("review_alerts", {
      institutionId,
      kind: "low_attendance",
      studentId,
      factors: [],
      status: "open",
      detectedAt: now,
    });
    await ctx.db.insert("attendance_requests", {
      institutionId,
      studentId,
      type: "exemption",
      reason: "r",
      status: "submitted",
      requestedAt: now,
    });
  });
}

type Snapshot = Record<string, Id<TableNames>[]>;

function snapshot(t: Backend): Promise<Snapshot> {
  return t.run(async (ctx) => {
    const ids: Snapshot = {};
    for (const table of Object.keys(schema.tables) as TableNames[]) {
      ids[table] = (await ctx.db.query(table).collect()).map((row) => row._id);
    }
    return ids;
  });
}

describe("setup.deleteInstitution", () => {
  it("only counts rows without confirm, then deletes exactly that institution", async () => {
    const t = createBackend();
    const kept = await seedCampus(t, "KEEP");
    await fillRemainingTables(t, kept);
    await t.run((ctx) =>
      ctx.db.insert("access_requests", {
        institution: "Elsewhere",
        name: "N",
        email: "n@test",
        requestedRole: "other",
        status: "new",
        submittedAt: 1,
      }),
    );
    const before = await snapshot(t);
    for (const [table, ids] of Object.entries(before)) {
      expect(ids.length, `${table} has no row, so this test would not cover it`).toBeGreaterThan(0);
    }

    const doomed = await seedCampus(t, "QA-1");
    await fillRemainingTables(t, doomed);
    const both = await snapshot(t);

    const dryRun = await t.mutation(internal.setup.deleteInstitution, { institutionCode: "QA-1" });
    expect(dryRun).toMatchObject({
      found: true,
      deleted: false,
      institutionId: doomed.institutionId,
    });
    expect(await snapshot(t)).toEqual(both);
    for (const table of Object.keys(both)) {
      const own = both[table].length - before[table].length;
      expect(dryRun.rows[table] ?? 0, table).toBe(own);
    }

    const result = await t.mutation(internal.setup.deleteInstitution, {
      institutionCode: "QA-1",
      confirm: doomed.institutionId,
    });
    expect(result).toEqual({ ...dryRun, deleted: true });
    expect(await snapshot(t)).toEqual(before);

    expect(
      await t.mutation(internal.setup.deleteInstitution, {
        institutionCode: "QA-1",
        confirm: doomed.institutionId,
      }),
    ).toEqual({ found: false, deleted: false, rows: {} });
  });

  it("refuses to delete an institution that reused the code after the dry run", async () => {
    const t = createBackend();
    const original = await seedCampus(t, "QA-1");
    const confirm = original.institutionId;
    await t.mutation(internal.setup.deleteInstitution, { institutionCode: "QA-1", confirm });
    const replacement = await seedCampus(t, "QA-1");
    await expect(
      t.mutation(internal.setup.deleteInstitution, { institutionCode: "QA-1", confirm }),
    ).rejects.toThrow("confirm must be");
    expect(await t.run((ctx) => ctx.db.get(replacement.institutionId))).not.toBeNull();
  });
});
