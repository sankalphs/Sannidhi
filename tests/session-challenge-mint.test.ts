import { describe, expect, it } from "vitest";

import {
  SESSION_CHALLENGE_TTL_MS,
  mintChallengeToken,
  nonceDigest,
  verifyChallengeToken,
} from "@/lib/session-challenge";

const BASE_INPUT = {
  sessionId: "session-1",
  now: 1_000_000,
};

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function restoreSecret(original: string | undefined): void {
  if (original === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = original;
}

function flipChar(value: string, index: number): string {
  const current = value[index];
  const replacement = ALPHABET[(ALPHABET.indexOf(current) + 13) % ALPHABET.length];
  return value.slice(0, index) + replacement + value.slice(index + 1);
}

describe("session challenge minting", () => {
  it("produces a token that verifies to the session, expiry and nonce", async () => {
    const minted = await mintChallengeToken(BASE_INPUT);
    expect(minted.expiresAt).toBe(BASE_INPUT.now + SESSION_CHALLENGE_TTL_MS);
    expect(await verifyChallengeToken(minted.token)).toEqual({
      ok: true,
      payload: { sessionId: "session-1", expiresAt: minted.expiresAt, nonce: minted.nonce },
    });
  });

  it("stays short enough for an easily scanned QR code", async () => {
    // A Convex document ID has 32 characters; the date is well past 2050.
    const minted = await mintChallengeToken({ sessionId: "k".repeat(32), now: 2_600_000_000_000 });
    expect(minted.token.length).toBeLessThanOrEqual(110);
  });

  it("applies the configured short TTL", async () => {
    const minted = await mintChallengeToken(BASE_INPUT);
    expect(minted.expiresAt - BASE_INPUT.now).toBe(60_000);
  });

  it("generates unique nonces and hashes across mints", async () => {
    const minted = await Promise.all(
      Array.from({ length: 50 }, () => mintChallengeToken(BASE_INPUT)),
    );
    expect(new Set(minted.map((row) => row.nonce)).size).toBe(50);
    expect(new Set(minted.map((row) => row.nonceHash)).size).toBe(50);
    expect(new Set(minted.map((row) => row.token)).size).toBe(50);
  });

  it("digests nonces with sha256 hex stably and distinctively", async () => {
    expect(await nonceDigest("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(await nonceDigest("nonce-a")).toBe(await nonceDigest("nonce-a"));
    expect(await nonceDigest("nonce-a")).not.toBe(await nonceDigest("nonce-b"));
    const minted = await mintChallengeToken(BASE_INPUT);
    expect(minted.nonceHash).toBe(await nonceDigest(minted.nonce));
  });

  it("rejects single-character tampering anywhere in the token", async () => {
    const { token } = await mintChallengeToken(BASE_INPUT);
    for (let i = 0; i < token.length; i += 1) {
      if (token[i] === ".") continue;
      expect(await verifyChallengeToken(flipChar(token, i))).toEqual({
        ok: false,
        reasonCode: "signature_invalid",
      });
    }
  });

  it("rejects a part moved in from another valid token", async () => {
    const [a, b] = await Promise.all([
      mintChallengeToken(BASE_INPUT),
      mintChallengeToken({ sessionId: "session-2", now: BASE_INPUT.now + 1 }),
    ]);
    const other = b.token.split(".");
    for (let part = 0; part < 4; part += 1) {
      const mixed = a.token.split(".").map((value, i) => (i === part ? other[i] : value));
      expect((await verifyChallengeToken(mixed.join("."))).ok).toBe(false);
    }
  });

  it("classifies structurally invalid tokens as token_malformed", async () => {
    const { token } = await mintChallengeToken(BASE_INPUT);
    for (const candidate of [
      "",
      "not-a-token",
      "a.b",
      "a.b.c",
      "a..b.c",
      "!.?.!.?",
      `${token}.x`,
    ]) {
      expect(await verifyChallengeToken(candidate)).toEqual({
        ok: false,
        reasonCode: "token_malformed",
      });
    }
  });

  it("rejects tokens signed with a different secret", async () => {
    const original = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "challenge-secret-alpha-0123456789";
    const { token } = await mintChallengeToken(BASE_INPUT);
    process.env.SESSION_SECRET = "challenge-secret-bravo-0123456789";
    expect((await verifyChallengeToken(token)).ok).toBe(false);
    restoreSecret(original);
  });

  it("throws when SESSION_SECRET is shorter than 16 bytes", async () => {
    const original = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "short";
    await expect(mintChallengeToken(BASE_INPUT)).rejects.toThrow("at least 16 bytes");
    restoreSecret(original);
  });

  it("fails closed when SESSION_SECRET is unset", async () => {
    const original = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    await expect(mintChallengeToken(BASE_INPUT)).rejects.toThrow("SESSION_SECRET must be set");
    await expect(nonceDigest("still-hashable")).resolves.toBeDefined();
    restoreSecret(original);
  });
});
