/// <reference types="vite/client" />
import { convexTest, type TestConvex } from "convex-test";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { mintActorToken } from "@/lib/auth/actor-token";
import type { Role } from "@/lib/auth/session";

const modules = import.meta.glob(["../../convex/**/*.{ts,js}", "!**/*.d.ts"]);

export type Backend = TestConvex<typeof schema>;

/** A fresh in-memory Convex backend that runs the real functions and schema. */
export function createBackend(): Backend {
  return convexTest(schema, modules);
}

/** Actor token for a user, as the Next server mints it. */
export function tokenFor(userId: Id<"users">, role: Role): Promise<string> {
  return mintActorToken({ userId, role });
}

export type Campus = {
  institutionId: Id<"institutions">;
  admin: Id<"users">;
  faculty: Id<"users">;
  authority: Id<"users">;
  auditor: Id<"users">;
  /** One department, course, section, student and closed class each, by the same key. */
  cs: Branch;
  math: Branch;
};

export type Branch = {
  departmentId: Id<"departments">;
  courseId: Id<"courses">;
  sectionId: Id<"sections">;
  studentId: Id<"users">;
  sessionId: Id<"class_sessions">;
};

const HOUR = 60 * 60 * 1000;

/**
 * An institution with two departments. In each, one enrolled student attended
 * one closed class yesterday and was verified. The authority has no
 * department yet.
 */
export async function seedCampus(t: Backend, code: string): Promise<Campus> {
  return t.run(async (ctx) => {
    const now = Date.now();
    const institutionId = await ctx.db.insert("institutions", {
      name: `${code} College`,
      code,
      createdAt: now,
    });
    const user = (role: Role, name: string, status: Doc<"users">["status"] = "active") =>
      ctx.db.insert("users", {
        institutionId,
        email: `${name}@${code}.test`.toLowerCase(),
        name,
        role,
        status,
        createdAt: now,
      });
    const admin = await user("admin", "Admin");
    const faculty = await user("faculty", "Faculty");
    const authority = await user("department_authority", "Authority");
    const auditor = await user("auditor", "Auditor");
    const venueId = await ctx.db.insert("venues", { institutionId, name: "LH-1" });

    const branch = async (name: string, seq: number): Promise<Branch> => {
      const departmentId = await ctx.db.insert("departments", {
        institutionId,
        code: name,
        name,
        createdAt: now,
      });
      const courseId = await ctx.db.insert("courses", {
        institutionId,
        code: `${name}101`,
        title: name,
        departmentId,
      });
      const sectionId = await ctx.db.insert("sections", { courseId, name: "A" });
      const studentId = await user("student", `${name} Student`);
      await ctx.db.insert("enrollments", {
        studentId,
        sectionId,
        enrolledAt: now - 48 * HOUR,
      });
      const startedAt = now - 24 * HOUR;
      const sessionId = await ctx.db.insert("class_sessions", {
        institutionId,
        courseId,
        sectionId,
        venueId,
        facultyId: faculty,
        kind: "guest",
        status: "closed",
        startedAt,
        windowEndsAt: startedAt + HOUR,
        closedAt: startedAt + HOUR,
      });
      await ctx.db.insert("attendance_events", {
        institutionId,
        studentId,
        sectionId,
        sessionId,
        state: "verified",
        origin: "online",
        seq,
        eventHash: `${code}-${seq}`,
        capturedAt: startedAt + 60_000,
      });
      return { departmentId, courseId, sectionId, studentId, sessionId };
    };

    return {
      institutionId,
      admin,
      faculty,
      authority,
      auditor,
      cs: await branch("CS", 0),
      math: await branch("MATH", 1),
    };
  });
}
