import { ConvexError, v } from "convex/values";

import { statusChangeRefusal } from "../src/lib/users/status-change";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { assertSameInstitution, requireAdminUser, resolveActorUser } from "./lib/actor";

const roleValidator = v.union(
  v.literal("student"),
  v.literal("faculty"),
  v.literal("department_authority"),
  v.literal("admin"),
  v.literal("auditor"),
);

const statusValidator = v.union(v.literal("invited"), v.literal("active"), v.literal("suspended"));

/** Superseded by searchDirectory; kept only so the previous frontend works while a deploy rolls out. */
export const listUsers = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdminUser(ctx, args.actorToken);
    return ctx.db
      .query("users")
      .withIndex("by_institution", (q) => q.eq("institutionId", admin.institutionId))
      .collect();
  },
});

const DIRECTORY_PAGE_SIZE = 50;

/**
 * One page of the institution's people, by name, narrowed by text (name,
 * email or USN), role and status. `page` is clamped to the pages that exist.
 * `activatedEmails` covers everyone, not the page: the invite form uses it to
 * skip people who already have an account.
 */
export const searchDirectory = query({
  args: {
    actorToken: v.string(),
    search: v.optional(v.string()),
    role: v.optional(roleValidator),
    status: v.optional(statusValidator),
    page: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdminUser(ctx, args.actorToken);
    const everyone = await ctx.db
      .query("users")
      .withIndex("by_institution", (q) => q.eq("institutionId", admin.institutionId))
      .collect();

    const needle = args.search?.trim().toLowerCase() ?? "";
    const matches = everyone
      .filter(
        (user) =>
          (args.role === undefined || user.role === args.role) &&
          (args.status === undefined || (user.status ?? "active") === args.status) &&
          (needle === "" ||
            [user.name, user.email, user.usn ?? ""].some((field) =>
              field.toLowerCase().includes(needle),
            )),
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a._id.localeCompare(b._id));

    const pageCount = Math.max(1, Math.ceil(matches.length / DIRECTORY_PAGE_SIZE));
    const page = Math.min(Math.max(Math.trunc(args.page ?? 1) || 1, 1), pageCount);
    return {
      rows: matches.slice((page - 1) * DIRECTORY_PAGE_SIZE, page * DIRECTORY_PAGE_SIZE),
      page,
      pageCount,
      matchCount: matches.length,
      totalCount: everyone.length,
      activatedEmails: everyone
        .filter((user) => user.status !== "invited")
        .map((user) => user.email),
    };
  },
});

export const getMyInstitution = query({
  args: { actorToken: v.string() },
  handler: async (ctx, args): Promise<Doc<"institutions"> | null> => {
    const user = await resolveActorUser(ctx, args.actorToken);
    if (user === null) throw new ConvexError("unauthorized");
    return ctx.db.get(user.institutionId);
  },
});

async function requireAdminAndTarget(
  ctx: MutationCtx,
  actorToken: string,
  userId: Id<"users">,
): Promise<{ admin: Doc<"users">; target: Doc<"users"> }> {
  const admin = await requireAdminUser(ctx, actorToken);
  const target = await ctx.db.get(userId);
  if (target === null) throw new ConvexError("user not found");
  assertSameInstitution(admin.institutionId, target.institutionId);
  return { admin, target };
}

/**
 * Suspends an active account (signing it out everywhere) or reactivates a
 * suspended one. Admin-only, same institution; admins cannot suspend
 * themselves. Not-yet-activated people are handled by revoking their invite.
 */
export const setUserStatus = mutation({
  args: {
    actorToken: v.string(),
    userId: v.id("users"),
    status: v.union(v.literal("active"), v.literal("suspended")),
  },
  handler: async (ctx, args) => {
    const { admin, target } = await requireAdminAndTarget(ctx, args.actorToken, args.userId);
    const refusal = statusChangeRefusal(target.status, args.status, target._id === admin._id);
    if (refusal !== null) throw new ConvexError(refusal);

    await ctx.db.patch(target._id, { status: args.status });
    const revokedSessions =
      args.status === "suspended"
        ? await ctx.runMutation(internal.sessions.revokeAllForUser, { userId: target._id })
        : 0;

    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: target.institutionId,
      category: "identity",
      type: args.status === "suspended" ? "identity.user_suspended" : "identity.user_reactivated",
      actorUserId: admin._id,
      subjectUserId: target._id,
      payload: { email: target.email, revokedSessions },
    });
    return { ok: true as const };
  },
});

/**
 * Changes someone's role and signs them out so their next sign-in carries
 * it. Admin-only, same institution; admins cannot change their own role.
 */
export const setUserRole = mutation({
  args: { actorToken: v.string(), userId: v.id("users"), role: roleValidator },
  handler: async (ctx, args) => {
    const { admin, target } = await requireAdminAndTarget(ctx, args.actorToken, args.userId);
    if (target._id === admin._id) throw new ConvexError("you cannot change your own role");
    if (target.role === args.role) return { ok: true as const };

    // Departments belong to the department-authority role; a later promotion starts unassigned.
    await ctx.db.patch(target._id, { role: args.role, departmentIds: undefined });
    const revokedSessions = await ctx.runMutation(internal.sessions.revokeAllForUser, {
      userId: target._id,
    });

    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: target.institutionId,
      category: "identity",
      type: "identity.role_changed",
      actorUserId: admin._id,
      subjectUserId: target._id,
      payload: { email: target.email, from: target.role, to: args.role, revokedSessions },
    });
    return { ok: true as const };
  },
});

/**
 * Sets which departments a department authority oversees; analytics, reports
 * and the review inbox show them only those. Admin-only, same institution.
 * `previousDepartmentIds` is what the admin saw: a save based on an older list
 * is refused, so it cannot restore access that someone else took away.
 */
export const setUserDepartments = mutation({
  args: {
    actorToken: v.string(),
    userId: v.id("users"),
    departmentIds: v.array(v.id("departments")),
    previousDepartmentIds: v.array(v.id("departments")),
  },
  handler: async (ctx, args) => {
    const { admin, target } = await requireAdminAndTarget(ctx, args.actorToken, args.userId);
    if (target.role !== "department_authority") {
      throw new ConvexError("only a department authority can be assigned to departments");
    }
    const seen = new Set(args.previousDepartmentIds);
    const current = target.departmentIds ?? [];
    if (current.length !== seen.size || current.some((id) => !seen.has(id))) {
      throw new ConvexError(
        "someone else changed these departments — reload the page and try again",
      );
    }
    const departmentIds = [...new Set(args.departmentIds)];
    for (const departmentId of departmentIds) {
      const department = await ctx.db.get(departmentId);
      if (department === null) throw new ConvexError("department not found");
      assertSameInstitution(admin.institutionId, department.institutionId);
    }
    await ctx.db.patch(target._id, { departmentIds });
    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: target.institutionId,
      category: "identity",
      type: "identity.departments_changed",
      actorUserId: admin._id,
      subjectUserId: target._id,
      payload: { email: target.email, from: target.departmentIds ?? [], to: departmentIds },
    });
    return { ok: true as const };
  },
});

/**
 * Deletes someone who never activated — still "invited", with no attendance,
 * device, passkey, password or biometrics — and revokes their pending
 * invites; any roster enrollments go with them. Anyone with history is
 * refused (suspend them instead) so the evidence trail stays intact.
 */
export const removeInvitedUser = mutation({
  args: { actorToken: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    const { admin, target } = await requireAdminAndTarget(ctx, args.actorToken, args.userId);
    if (target.status !== "invited") {
      throw new ConvexError(
        `${target.name} has already activated their account — suspend it instead of removing it`,
      );
    }
    const userId = target._id;
    const history = await Promise.all([
      ctx.db
        .query("attendance_events")
        .withIndex("by_student_section", (q) => q.eq("studentId", userId))
        .first(),
      ctx.db
        .query("devices")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("passkey_credentials")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("password_credentials")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("biometric_records")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
    ]);
    if (history.some((row) => row !== null)) {
      throw new ConvexError(
        `${target.name} has already started using Sannidhi — suspend the account instead of removing it`,
      );
    }
    const taughtSlot = await ctx.db
      .query("timetable_slots")
      .withIndex("by_faculty_day", (q) => q.eq("facultyId", userId))
      .first();
    if (taughtSlot !== null) {
      throw new ConvexError(
        `${target.name} is assigned to a timetable slot — reassign it on the Schedule page first`,
      );
    }

    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_student", (q) => q.eq("studentId", userId))
      .collect();
    for (const enrollment of enrollments) await ctx.db.delete(enrollment._id);

    const revokedInviteIds: Id<"invites">[] = [];
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_email", (q) => q.eq("email", target.email))
      .collect();
    for (const invite of invites) {
      if (invite.institutionId !== target.institutionId || invite.status !== "pending") continue;
      await ctx.db.patch(invite._id, { status: "revoked" });
      revokedInviteIds.push(invite._id);
    }

    await ctx.db.delete(userId);
    await ctx.runMutation(internal.ledger.appendLedgerEvent, {
      institutionId: target.institutionId,
      category: "identity",
      type: "identity.user_removed",
      actorUserId: admin._id,
      subjectUserId: userId,
      payload: {
        email: target.email,
        name: target.name,
        role: target.role,
        revokedInviteIds,
        removedEnrollments: enrollments.length,
      },
    });
    return { ok: true as const };
  },
});
