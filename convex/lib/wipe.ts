import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import schema from "../schema";

/** Every table the schema declares — derived, so a new table can never be missed by a wipe. */
export const ALL_TABLES = Object.keys(schema.tables) as TableNames[];

/** Deletes up to `limit` rows from `table`; returns how many were deleted. */
export async function deleteRows(
  ctx: MutationCtx,
  table: TableNames,
  limit: number,
): Promise<number> {
  const rows = await ctx.db.query(table).take(limit);
  for (const row of rows) {
    await ctx.db.delete(row._id);
  }
  return rows.length;
}

/** Tables whose rows belong to no institution, so deleting one leaves them alone. */
type SharedTable = "access_requests";

/**
 * Every row that belongs to one institution, by table. The return type names
 * each table, so adding one to the schema fails typecheck until it is covered.
 */
export async function institutionRows(
  ctx: QueryCtx,
  institution: Doc<"institutions">,
): Promise<Record<Exclude<TableNames, SharedTable>, Id<TableNames>[]>> {
  const institutionId = institution._id;
  const ids = (rows: { _id: Id<TableNames> }[]) => rows.map((row) => row._id);
  /** Runs `read` for each parent row and joins the results. */
  const each = async <P, R>(parents: P[], read: (parent: P) => Promise<R[]>): Promise<R[]> =>
    (await Promise.all(parents.map(read))).flat();

  const [users, courses, venues, departments, policyRows, attendanceEvents, ledgerEvents] =
    await Promise.all([
      ctx.db
        .query("users")
        .withIndex("by_institution", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("courses")
        .withIndex("by_institution_code", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("venues")
        .withIndex("by_institution", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("departments")
        .withIndex("by_institution", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("policy_rows")
        .withIndex("by_institution_scope", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("attendance_events")
        .withIndex("by_institution_seq", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("event_ledger")
        .withIndex("by_institution_seq", (q) => q.eq("institutionId", institutionId))
        .collect(),
    ]);
  const [invites, devices, replacementRequests, classSessions, alerts, attendanceRequests] =
    await Promise.all([
      ctx.db
        .query("invites")
        .withIndex("by_institution_status", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("devices")
        .withIndex("by_institution_state", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("replacement_requests")
        .withIndex("by_institution_status_requested", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("class_sessions")
        .withIndex("by_institution_status", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("review_alerts")
        .withIndex("by_institution_status_detected", (q) => q.eq("institutionId", institutionId))
        .collect(),
      ctx.db
        .query("attendance_requests")
        .withIndex("by_institution_status", (q) => q.eq("institutionId", institutionId))
        .collect(),
    ]);

  const sections = await each(courses, (course) =>
    ctx.db
      .query("sections")
      .withIndex("by_course", (q) => q.eq("courseId", course._id))
      .collect(),
  );
  const sessionChallenges = await each(classSessions, (session) =>
    ctx.db
      .query("session_challenges")
      .withIndex("by_session_issued", (q) => q.eq("sessionId", session._id))
      .collect(),
  );
  const userIds = new Set(users.map((user) => user._id));

  return {
    session_challenge_redemptions: ids(
      await each(sessionChallenges, (challenge) =>
        ctx.db
          .query("session_challenge_redemptions")
          .withIndex("by_challenge_student", (q) => q.eq("challengeId", challenge._id))
          .collect(),
      ),
    ),
    session_challenges: ids(sessionChallenges),
    verification_challenges: ids(
      await each(classSessions, (session) =>
        ctx.db
          .query("verification_challenges")
          .withIndex("by_session_status", (q) => q.eq("sessionId", session._id))
          .collect(),
      ),
    ),
    attendance_requests: ids(attendanceRequests),
    review_alerts: ids(alerts),
    attendance_events: ids(attendanceEvents),
    event_ledger: ids(ledgerEvents),
    class_sessions: ids(classSessions),
    timetable_slots: ids(
      await each(sections, (section) =>
        ctx.db
          .query("timetable_slots")
          .withIndex("by_section", (q) => q.eq("sectionId", section._id))
          .collect(),
      ),
    ),
    enrollments: ids(
      await each(sections, (section) =>
        ctx.db
          .query("enrollments")
          .withIndex("by_section", (q) => q.eq("sectionId", section._id))
          .collect(),
      ),
    ),
    sections: ids(sections),
    courses: ids(courses),
    policy_rows: ids(policyRows),
    venues: ids(venues),
    departments: ids(departments),
    device_verifications: ids(
      await each(devices, (device) =>
        ctx.db
          .query("device_verifications")
          .withIndex("by_device", (q) => q.eq("deviceId", device._id))
          .collect(),
      ),
    ),
    replacement_requests: ids(replacementRequests),
    devices: ids(devices),
    biometric_records: ids(
      await each(users, (user) =>
        ctx.db
          .query("biometric_records")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .collect(),
      ),
    ),
    passkey_credentials: ids(
      await each(users, (user) =>
        ctx.db
          .query("passkey_credentials")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .collect(),
      ),
    ),
    password_credentials: ids(
      await each(users, (user) =>
        ctx.db
          .query("password_credentials")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .collect(),
      ),
    ),
    sessions: ids(
      await each(users, (user) =>
        ctx.db
          .query("sessions")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .collect(),
      ),
    ),
    // Neither table has an index for this, and both stay small: they hold
    // short-lived rows only.
    auth_challenges: ids(
      (await ctx.db.query("auth_challenges").collect()).filter(
        (row) => row.userId !== undefined && userIds.has(row.userId),
      ),
    ),
    password_login_attempts: ids(
      (await ctx.db.query("password_login_attempts").collect()).filter(
        (row) => row.institutionId === institutionId,
      ),
    ),
    invites: ids(invites),
    users: ids(users),
    institutions: [institutionId],
  };
}
