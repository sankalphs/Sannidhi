import { beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { createBackend, seedCampus, tokenFor, type Backend, type Campus } from "./harness";

let t: Backend;
let campus: Campus;
let adminToken: string;

beforeEach(async () => {
  t = createBackend();
  campus = await seedCampus(t, "ALPHA");
  await seedCampus(t, "BETA");
  adminToken = await tokenFor(campus.admin, "admin");
});

function insertPeople(count: number, status: "invited" | "active") {
  return t.run(async (ctx) => {
    for (let i = 0; i < count; i += 1) {
      await ctx.db.insert("users", {
        institutionId: campus.institutionId,
        email: `bulk${i}@alpha.test`,
        name: `Bulk ${String(i).padStart(3, "0")}`,
        usn: `1AL21CS${String(i).padStart(3, "0")}`,
        role: "student",
        status,
        createdAt: 0,
      });
    }
  });
}

const search = (args: Record<string, unknown> = {}) =>
  t.query(api.users.searchDirectory, { actorToken: adminToken, ...args });

describe("searchDirectory", () => {
  it("lists only the admin's institution, by name", async () => {
    const result = await search();
    expect(result.rows.map((row) => row.name)).toEqual([
      "Admin",
      "Auditor",
      "Authority",
      "CS Student",
      "Faculty",
      "MATH Student",
    ]);
    expect(result).toMatchObject({ page: 1, pageCount: 1, matchCount: 6, totalCount: 6 });
  });

  it("matches name, email and USN without case, and combines filters", async () => {
    await insertPeople(3, "invited");
    expect((await search({ search: " bulk 001 " })).matchCount).toBe(1);
    expect((await search({ search: "BULK2@" })).matchCount).toBe(1);
    expect((await search({ search: "1al21cs" })).matchCount).toBe(3);
    expect((await search({ role: "student" })).matchCount).toBe(5);
    expect((await search({ role: "student", status: "active" })).matchCount).toBe(2);
    expect((await search({ search: "nobody" })).rows).toEqual([]);
  });

  it("pages through everyone once and clamps pages that do not exist", async () => {
    await insertPeople(100, "active");
    const pages = await Promise.all([1, 2, 3].map((page) => search({ page })));
    expect(pages.map((result) => result.rows.length)).toEqual([50, 50, 6]);
    expect(new Set(pages.flatMap((result) => result.rows.map((row) => row._id))).size).toBe(106);
    expect((await search({ page: 99 })).page).toBe(3);
    expect((await search({ page: -1 })).page).toBe(1);
  });

  it("returns every activated email whatever the filter", async () => {
    await insertPeople(1, "invited");
    const { activatedEmails } = await search({ search: "nobody" });
    expect(activatedEmails).toHaveLength(6);
    expect(activatedEmails).not.toContain("bulk0@alpha.test");
  });

  it("refuses everyone but admins", async () => {
    const actorToken = await tokenFor(campus.faculty, "faculty");
    await expect(search({ actorToken })).rejects.toThrow("unauthorized");
  });
});

describe("removeInvitedUser", () => {
  async function invite(name = "New") {
    return t.run(async (ctx) => {
      const email = `${name}@alpha.test`.toLowerCase();
      const userId = await ctx.db.insert("users", {
        institutionId: campus.institutionId,
        email,
        name,
        role: "student",
        status: "invited",
        createdAt: 0,
      });
      const inviteId = await ctx.db.insert("invites", {
        institutionId: campus.institutionId,
        email,
        role: "student",
        tokenHash: `hash-${name}`,
        status: "pending",
        invitedByUserId: campus.admin,
        createdAt: 0,
        expiresAt: Date.now() + 1000,
      });
      const enrollmentId = await ctx.db.insert("enrollments", {
        studentId: userId,
        sectionId: campus.cs.sectionId,
        enrolledAt: 0,
      });
      return { userId, inviteId, enrollmentId };
    });
  }

  it("deletes the person and their enrollment, and revokes their invite", async () => {
    const { userId, inviteId, enrollmentId } = await invite();
    await t.mutation(api.users.removeInvitedUser, { actorToken: adminToken, userId });
    await t.run(async (ctx) => {
      expect(await ctx.db.get(userId)).toBeNull();
      expect(await ctx.db.get(enrollmentId)).toBeNull();
      expect((await ctx.db.get(inviteId))?.status).toBe("revoked");
      const events = await ctx.db.query("event_ledger").collect();
      expect(events.map((event) => event.type)).toEqual(["identity.user_removed"]);
    });
  });

  it("refuses an active person, and an invited one who already has a password", async () => {
    await expect(
      t.mutation(api.users.removeInvitedUser, {
        actorToken: adminToken,
        userId: campus.cs.studentId,
      }),
    ).rejects.toThrow("already activated");

    const { userId } = await invite();
    await t.run((ctx) =>
      ctx.db.insert("password_credentials", {
        userId,
        hash: "hash",
        createdAt: 0,
      }),
    );
    await expect(
      t.mutation(api.users.removeInvitedUser, { actorToken: adminToken, userId }),
    ).rejects.toThrow("already started using");
  });

  it("refuses an admin of another institution", async () => {
    const other = await seedCampus(t, "GAMMA");
    const { userId } = await invite();
    await expect(
      t.mutation(api.users.removeInvitedUser, {
        actorToken: await tokenFor(other.admin, "admin"),
        userId,
      }),
    ).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.get(userId))).not.toBeNull();
  });
});
