import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * What an analytics caller may see. `sectionIds` and `studentIds` are null
 * for an admin, who sees the whole institution.
 */
export type AnalyticsScope = {
  courses: Doc<"courses">[];
  sectionIds: ReadonlySet<Id<"sections">> | null;
  studentIds: ReadonlySet<Id<"users">> | null;
};

/**
 * Resolves the caller's scope. A department authority sees the courses linked
 * to the departments an admin assigned to them (users.departmentIds), and the
 * students enrolled in those courses. No assigned department means no data.
 */
export async function resolveAnalyticsScope(
  ctx: QueryCtx | MutationCtx,
  caller: Doc<"users">,
): Promise<AnalyticsScope> {
  const courses = await ctx.db
    .query("courses")
    .withIndex("by_institution_code", (q) => q.eq("institutionId", caller.institutionId))
    .collect();
  if (caller.role === "admin") return { courses, sectionIds: null, studentIds: null };

  const own = new Set(caller.departmentIds ?? []);
  const ownCourses = courses.filter(
    (course) => course.departmentId !== undefined && own.has(course.departmentId),
  );
  const sectionIds = new Set<Id<"sections">>();
  const studentIds = new Set<Id<"users">>();
  for (const course of ownCourses) {
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_course", (q) => q.eq("courseId", course._id))
      .collect();
    for (const section of sections) {
      sectionIds.add(section._id);
      const enrollments = await ctx.db
        .query("enrollments")
        .withIndex("by_section", (q) => q.eq("sectionId", section._id))
        .collect();
      for (const enrollment of enrollments) studentIds.add(enrollment.studentId);
    }
  }
  return { courses: ownCourses, sectionIds, studentIds };
}

/** Whether `id` is inside a scope set; a null set (admin) contains everything. */
export function inScope<T>(ids: ReadonlySet<T> | null, id: T | undefined): boolean {
  return ids === null || (id !== undefined && ids.has(id));
}

/**
 * The departments a department authority oversees, by code: what their data
 * is limited to. Null for an admin, whose data has no such limit.
 */
export async function scopeDepartments(
  ctx: QueryCtx | MutationCtx,
  caller: Doc<"users">,
): Promise<Doc<"departments">[] | null> {
  if (caller.role === "admin") return null;
  const rows = await Promise.all((caller.departmentIds ?? []).map((id) => ctx.db.get(id)));
  return rows.filter((row) => row !== null).sort((a, b) => a.code.localeCompare(b.code));
}
