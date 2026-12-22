const KEY_DOMAIN = "sannidhi:session-challenge:v2";

const TOKEN_PART = /^[A-Za-z0-9_-]+$/;

/** What a check-in code proves: which class session showed it, until when, and which code it was. */
export type ChallengePayload = {
  sessionId: string;
  expiresAt: number;
  nonce: string;
};

export type SignedChallengeVerification =
  { ok: true; payload: ChallengePayload } | { ok: false; reasonCode: string };

function getSecretBytes(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (secret === undefined) {
    throw new Error("SESSION_SECRET must be set");
  }
  const encoded = new TextEncoder().encode(secret);
  if (encoded.byteLength < 16) {
    throw new Error("SESSION_SECRET must be at least 16 bytes");
  }
  return encoded;
}

async function importHmacKey(bytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    bytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

let cachedKeySecret: string | undefined;
let cachedSigningKey: Promise<CryptoKey> | undefined;

async function getSigningKey(): Promise<CryptoKey> {
  const secret = process.env.SESSION_SECRET ?? "";
  if (cachedSigningKey !== undefined && cachedKeySecret === secret) {
    return cachedSigningKey;
  }
  const rawKey = await importHmacKey(getSecretBytes());
  const domainMac = new Uint8Array(
    await crypto.subtle.sign("HMAC", rawKey, new TextEncoder().encode(KEY_DOMAIN)),
  );
  const derived = importHmacKey(domainMac);
  cachedKeySecret = secret;
  cachedSigningKey = derived;
  return derived;
}

export function bytesToBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) {
    difference |= a[i] ^ b[i];
  }
  return difference === 0;
}

async function signPayloadString(payloadString: string): Promise<string> {
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await getSigningKey(),
      new TextEncoder().encode(payloadString),
    ),
  );
  return bytesToBase64url(mac);
}

/**
 * `sessionId.expiry.nonce.signature`, with the expiry in base 36. The token is
 * the QR code's content, so every character makes the code denser: course,
 * section and venue are not in it because the session row already fixes them.
 */
export async function signChallengeToken(payload: ChallengePayload): Promise<string> {
  const signed = [payload.sessionId, payload.expiresAt.toString(36), payload.nonce].join(".");
  return `${signed}.${await signPayloadString(signed)}`;
}

export async function verifyChallengeSignature(
  token: string,
): Promise<SignedChallengeVerification> {
  const parts = token.split(".");
  if (parts.length !== 4 || !parts.every((part) => TOKEN_PART.test(part))) {
    return { ok: false, reasonCode: "token_malformed" };
  }
  const [sessionId, expiry, nonce, signature] = parts;
  const expected = await signPayloadString([sessionId, expiry, nonce].join("."));
  const encoder = new TextEncoder();
  if (!timingSafeEqual(encoder.encode(signature), encoder.encode(expected))) {
    return { ok: false, reasonCode: "signature_invalid" };
  }
  return { ok: true, payload: { sessionId, expiresAt: Number.parseInt(expiry, 36), nonce } };
}
