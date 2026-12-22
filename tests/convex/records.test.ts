import { beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { createBackend, seedCampus, tokenFor, type Backend, type Campus } from "./harness";

let t: Backend;
let campus: Campus;

beforeEach(async () => {
  t = createBackend();
  campus = await seedCampus(t, "ALPHA");
  await seedCampus(t, "BETA");
});

describe("listMyPastSessions", () => {
  it("pages the caller's closed sessions, newest first, without gaps or repeats", async () => {
    await t.run(async (ctx) => {
      const startedAt = Date.now();
      const fields = {
        institutionId: campus.institutionId,
        courseId: campus.cs.courseId,
        sectionId: campus.cs.sectionId,
        venueId: (await ctx.db.query("venues").first())!._id,
        facultyId: campus.faculty,
        kind: "guest" as const,
        status: "closed" as const,
        startedAt,
        windowEndsAt: startedAt,
      };
      for (let i = 0; i < 30; i += 1) await ctx.db.insert("class_sessions", fields);
      await ctx.db.insert("class_sessions", { ...fields, status: "active" });
      await ctx.db.insert("class_sessions", { ...fields, facultyId: campus.admin });
    });
    const actorToken = await tokenFor(campus.faculty, "faculty");
    const first = await t.query(api.classSessions.listMyPastSessions, { actorToken });
    expect(first.rows).toHaveLength(25);
    expect(first.rows[0]).toMatchObject({
      courseCode: "CS101",
      sectionName: "A",
      venueName: "LH-1",
    });
    const second = await t.query(api.classSessions.listMyPastSessions, {
      actorToken,
      cursor: first.nextCursor!,
    });
    expect(second.nextCursor).toBeNull();
    const ids = [...first.rows, ...second.rows].map((row) => row.sessionId);
    expect(new Set(ids).size).toBe(32);
    expect(ids.at(-1)).toBe(campus.cs.sessionId);
  });

  it("is for faculty only", async () => {
    await expect(
      t.query(api.classSessions.listMyPastSessions, {
        actorToken: await tokenFor(campus.cs.studentId, "student"),
      }),
    ).rejects.toThrow("unauthorized");
  });
});

describe("listAttendanceRecords", () => {
  it("lists the institution's records newest first, and pages by sequence", async () => {
    const actorToken = await tokenFor(campus.auditor, "auditor");
    const { records } = await t.query(api.ledger.listAttendanceRecords, { actorToken });
    expect(records.map((record) => record.studentEmail)).toEqual([
      "math student@alpha.test",
      "cs student@alpha.test",
    ]);
    const older = await t.query(api.ledger.listAttendanceRecords, {
      actorToken,
      cursorSeq: records[0].seq,
    });
    expect(older.records.map((record) => record.courseCode)).toEqual(["CS101"]);
  });

  it("filters by person and decision", async () => {
    const actorToken = await tokenFor(campus.admin, "admin");
    const list = (filters: { person?: string; state?: "verified" | "flagged" }) =>
      t.query(api.ledger.listAttendanceRecords, { actorToken, ...filters });
    expect((await list({ person: "MATH" })).records).toHaveLength(1);
    expect((await list({ state: "verified" })).records).toHaveLength(2);
    expect((await list({ state: "flagged" })).records).toEqual([]);
  });

  it("refuses students and faculty", async () => {
    for (const [userId, role] of [
      [campus.cs.studentId, "student"],
      [campus.faculty, "faculty"],
    ] as const) {
      await expect(
        t.query(api.ledger.listAttendanceRecords, { actorToken: await tokenFor(userId, role) }),
      ).rejects.toThrow("unauthorized");
    }
  });
});
