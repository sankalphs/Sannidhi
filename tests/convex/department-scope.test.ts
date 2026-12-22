import { beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createBackend, seedCampus, tokenFor, type Backend, type Campus } from "./harness";

let t: Backend;
let campus: Campus;
let adminToken: string;
let authorityToken: string;

beforeEach(async () => {
  t = createBackend();
  campus = await seedCampus(t, "ALPHA");
  adminToken = await tokenFor(campus.admin, "admin");
  authorityToken = await tokenFor(campus.authority, "department_authority");
});

function assign(
  departmentIds: Id<"departments">[],
  userId = campus.authority,
  previousDepartmentIds: Id<"departments">[] = [],
) {
  return t.mutation(api.users.setUserDepartments, {
    actorToken: adminToken,
    userId,
    departmentIds,
    previousDepartmentIds,
  });
}

function insertAlert(studentId: Id<"users">) {
  return t.run((ctx) =>
    ctx.db.insert("review_alerts", {
      institutionId: campus.institutionId,
      kind: "low_attendance",
      studentId,
      factors: [],
      status: "open",
      detectedAt: Date.now(),
    }),
  );
}

describe("department authority scope", () => {
  it("shows no data until an admin assigns a department", async () => {
    const actorToken = authorityToken;
    await insertAlert(campus.cs.studentId);
    expect(await t.query(api.analytics.overview, { actorToken })).toEqual({
      students: 0,
      sections: 0,
      sessionsHeld: 0,
      openAlerts: 0,
    });
    expect(await t.query(api.analytics.attendanceTrajectories, { actorToken })).toEqual([]);
    expect(await t.query(api.analytics.sectionTrends, { actorToken })).toEqual([]);
    expect(await t.query(api.reviewAlerts.listReviewAlerts, { actorToken })).toEqual([]);
    const report = await t.query(api.analytics.reportRows, { actorToken, period: "weekly" });
    expect(report.rows).toEqual([]);
    expect(report.departments).toEqual([]);
    expect(report.summary.total).toBe(0);
  });

  it("limits every analytics view to the assigned department", async () => {
    await assign([campus.cs.departmentId]);
    await insertAlert(campus.cs.studentId);
    await insertAlert(campus.math.studentId);
    const actorToken = authorityToken;

    expect(await t.query(api.analytics.overview, { actorToken })).toEqual({
      students: 1,
      sections: 1,
      sessionsHeld: 1,
      openAlerts: 1,
    });
    const trajectories = await t.query(api.analytics.attendanceTrajectories, { actorToken });
    expect(trajectories.map((row) => row.studentId)).toEqual([campus.cs.studentId]);
    const trends = await t.query(api.analytics.sectionTrends, { actorToken });
    expect(trends.map((row) => row.courseCode)).toEqual(["CS101"]);
    const report = await t.query(api.analytics.reportRows, { actorToken, period: "weekly" });
    expect(report.rows.map((row) => row.courseCode)).toEqual(["CS101"]);
    expect(report.summary.total).toBe(1);
    expect(report.departments).toEqual(["CS"]);
  });

  it("counts a shared student's classes only in the assigned department", async () => {
    await assign([campus.cs.departmentId]);
    // The CS student also joins, and misses, the maths class.
    await t.run((ctx) =>
      ctx.db.insert("enrollments", {
        studentId: campus.cs.studentId,
        sectionId: campus.math.sectionId,
        enrolledAt: 0,
      }),
    );
    const held = async (actorToken: string) => {
      const rows = await t.query(api.analytics.attendanceTrajectories, { actorToken });
      return rows.find((row) => row.studentId === campus.cs.studentId)?.summary.totalHeld;
    };
    expect(await held(authorityToken)).toBe(1);
    expect(await held(adminToken)).toBe(2);
  });

  it("limits flagged check-ins and ledger anomalies", async () => {
    await assign([campus.cs.departmentId]);
    await t.run(async (ctx) => {
      for (const [index, branch] of [campus.cs, campus.math].entries()) {
        await ctx.db.insert("attendance_events", {
          institutionId: campus.institutionId,
          studentId: branch.studentId,
          sectionId: branch.sectionId,
          sessionId: branch.sessionId,
          state: "flagged",
          origin: "online",
          seq: 10 + index,
          eventHash: `flag-${index}`,
          capturedAt: Date.now() - 1000,
          decision: {
            outcome: "flag",
            evidence: { signals: [] },
            reasonCodes: ["person_face_mismatch"],
            policyVersion: "test",
            decidedAt: Date.now(),
          },
        });
        await ctx.db.insert("event_ledger", {
          institutionId: campus.institutionId,
          category: "attendance",
          type: "challenge_replayed",
          subjectUserId: branch.studentId,
          payload: {},
          seq: index,
          eventHash: `ledger-${index}`,
          createdAt: Date.now() - 1000,
        });
      }
    });
    const scoped = await t.query(api.analytics.anomalyDashboard, { actorToken: authorityToken });
    expect(scoped.proxyAttempts.map((row) => row.studentId)).toEqual([campus.cs.studentId]);
    expect(scoped.verification.byType).toEqual([
      expect.objectContaining({ type: "challenge_replayed", count: 1 }),
    ]);
    const full = await t.query(api.analytics.anomalyDashboard, { actorToken: adminToken });
    expect(full.proxyAttempts).toHaveLength(2);
  });

  it("lets the authority resolve only alerts of their own students", async () => {
    await assign([campus.cs.departmentId]);
    const own = await insertAlert(campus.cs.studentId);
    const other = await insertAlert(campus.math.studentId);
    const actorToken = authorityToken;
    const listed = await t.query(api.reviewAlerts.listReviewAlerts, { actorToken });
    expect(listed.map((row) => row.id)).toEqual([own]);
    await expect(
      t.mutation(api.reviewAlerts.resolveReviewAlert, {
        actorToken,
        alertId: other,
        decision: "dismiss",
      }),
    ).rejects.toThrow("unauthorized");
    await t.mutation(api.reviewAlerts.resolveReviewAlert, {
      actorToken,
      alertId: own,
      decision: "dismiss",
    });
  });

  it("keeps the whole institution visible to an admin", async () => {
    expect(await t.query(api.analytics.overview, { actorToken: adminToken })).toMatchObject({
      students: 2,
      sections: 2,
      sessionsHeld: 2,
    });
  });
});

describe("setUserDepartments", () => {
  it("accepts only a department authority and the admin's own departments", async () => {
    await expect(assign([campus.cs.departmentId], campus.faculty)).rejects.toThrow(
      "only a department authority",
    );
    const other = await seedCampus(t, "BETA");
    await expect(assign([other.cs.departmentId])).rejects.toThrow("unauthorized");
    await expect(assign([campus.cs.departmentId], other.authority)).rejects.toThrow("unauthorized");
    await expect(
      t.mutation(api.users.setUserDepartments, {
        actorToken: authorityToken,
        userId: campus.authority,
        departmentIds: [campus.cs.departmentId],
        previousDepartmentIds: [],
      }),
    ).rejects.toThrow("unauthorized");
  });

  it("refuses a save based on a list that has changed since", async () => {
    await assign([campus.cs.departmentId]);
    await assign([], campus.authority, [campus.cs.departmentId]);
    await expect(
      assign([campus.cs.departmentId, campus.math.departmentId], campus.authority, [
        campus.cs.departmentId,
      ]),
    ).rejects.toThrow("someone else changed");
  });

  it("names the assigned departments for the authority", async () => {
    const actorToken = authorityToken;
    expect(await t.query(api.departments.listMyDepartments, { actorToken })).toEqual([]);
    await assign([campus.math.departmentId, campus.cs.departmentId]);
    const mine = await t.query(api.departments.listMyDepartments, { actorToken });
    expect(mine.map((department) => department.code)).toEqual(["CS", "MATH"]);
  });

  it("clears the departments when the role changes", async () => {
    await assign([campus.cs.departmentId]);
    await t.mutation(api.users.setUserRole, {
      actorToken: adminToken,
      userId: campus.authority,
      role: "faculty",
    });
    const user = await t.run((ctx) => ctx.db.get(campus.authority));
    expect(user?.departmentIds).toBeUndefined();
  });
});
