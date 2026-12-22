import { beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { createBackend, seedCampus, tokenFor, type Backend, type Campus } from "./harness";

let t: Backend;
let campus: Campus;
let adminToken: string;

beforeEach(async () => {
  t = createBackend();
  campus = await seedCampus(t, "ALPHA");
  adminToken = await tokenFor(campus.admin, "admin");
  await t.run(async (ctx) => {
    for (const credentialId of ["phone", "laptop"]) {
      const userId = campus.cs.studentId;
      await ctx.db.insert("passkey_credentials", {
        userId,
        credentialId,
        publicKey: "key",
        counter: 0,
        createdAt: 0,
      });
      await ctx.db.insert("sessions", {
        userId,
        tokenHash: `session-${credentialId}`,
        credentialId,
        createdAt: 0,
        expiresAt: Date.now() + 60_000,
      });
    }
  });
});

const list = (actorToken = adminToken) =>
  t.query(api.passkeysInternal.listUserPasskeys, { actorToken, userId: campus.cs.studentId });

describe("passkey revocation", () => {
  it("removes one passkey and signs out only its sessions", async () => {
    await t.mutation(api.passkeysInternal.revokeCredential, {
      actorToken: adminToken,
      credentialId: "phone",
    });
    const { passkeys, canSignInWithPassword } = await list();
    expect(passkeys.map((passkey) => passkey.credentialId)).toEqual(["laptop"]);
    expect(canSignInWithPassword).toBe(false);

    const sessions = await t.run((ctx) => ctx.db.query("sessions").collect());
    const revoked = sessions.filter((session) => session.revokedAt !== undefined);
    expect(revoked.map((session) => session.credentialId)).toEqual(["phone"]);
  });

  it("never shows key material", async () => {
    expect(JSON.stringify(await list())).not.toContain("publicKey");
  });

  it("is limited to admins of the same institution", async () => {
    const other = await seedCampus(t, "BETA");
    for (const actorToken of [
      await tokenFor(other.admin, "admin"),
      await tokenFor(campus.faculty, "faculty"),
    ]) {
      await expect(list(actorToken)).rejects.toThrow();
      await expect(
        t.mutation(api.passkeysInternal.revokeCredential, { actorToken, credentialId: "phone" }),
      ).rejects.toThrow("unauthorized");
    }
    expect((await list()).passkeys).toHaveLength(2);
  });
});
