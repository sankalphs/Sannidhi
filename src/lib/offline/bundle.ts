import { canonicalEventJson } from "@/lib/ledger/hash";

/**
 * Offline capture crypto for the faculty device queue (spec §13+§20).
 *
 * Client contract:
 * 1. Online, before losing connectivity: call `mintOfflineBundle(actorToken,
 *    sessionId)` and store the returned session, key and window end on the device.
 * 2. Offline, per attested student: build an `OfflineRecord` with a fresh
 *    random `nonce` (unique per queued record, never reused) and the device
 *    clock as `capturedAt`, then `signRecord(key, record)` and persist the
 *    `SignedOfflineRecord`.
 * 3. Back online, within OFFLINE_SYNC_GRACE_MS of the session's window end:
 *    send the queued signed records to `syncOfflineBatch(actorToken, records)`. The server re-verifies each HMAC
 *    against the key it stored at mint time, dedupes replays via
 *    `nonceHash(sessionId, nonce)`, and appends survivors to the same ledger
 *    append seam online check-in uses, tagged origin "offline-faculty".
 *
 * `capturedAt` is display-only device-clock evidence; server time stays
 * authoritative for everything the ledger stamps.
 */

export type OfflineBundle = {
  sessionId: string;
  key: string;
  /** End of the class window the key was issued for; absent on bundles stored by older versions. */
  windowEndsAt?: number;
};

/**
 * Whether a bundle was issued for an earlier window of its session. A restart
 * opens a new window and retires the key, so the bundle can neither sign nor
 * sync. Pass the session's current window end.
 */
export function isBundleRetired(bundle: OfflineBundle, windowEndsAt: number): boolean {
  return bundle.windowEndsAt !== undefined && bundle.windowEndsAt !== windowEndsAt;
}

export type OfflineRecord = {
  sessionId: string;
  sectionId: string;
  studentId: string;
  capturedAt: number;
  nonce: string;
  note?: string;
};

export type SignedOfflineRecord = OfflineRecord & { signature: string };

const BUNDLE_KEY_BYTES = 32;

/** How long after a session's window ends its offline queue may still sync. */
export const OFFLINE_SYNC_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** Whether records for a session whose window ends at `windowEndsAt` may still sync at `now`. */
export function isOfflineSyncOpen(windowEndsAt: number, now: number): boolean {
  return now <= windowEndsAt + OFFLINE_SYNC_GRACE_MS;
}

/**
 * The key a mint hands back. An active session keeps the key it already has,
 * so a concurrent device, tab, or in-flight record never loses its bundle;
 * only a session without a key gets a fresh one. Closing or restarting the
 * session by hand clears the key, which is where rotation happens; auto-close
 * keeps it for devices that are still offline.
 */
export function resolveMintKey(
  current: string | undefined,
  create: () => string,
): { key: string; rotate: boolean } {
  if (current !== undefined) return { key: current, rotate: false };
  return { key: create(), rotate: true };
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) {
    throw new Error("malformed hex string");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** 32 random bytes as hex — the per-session pre-authorization secret held by faculty device and server. */
export function mintBundleKey(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(BUNDLE_KEY_BYTES)));
}

async function hmacSha256Hex(key: string, payload: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    hexToBytes(key) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(payload)),
  );
  return bytesToHex(mac);
}

/** Signs the canonical JSON of the record fields; the signature field itself never enters the MAC. */
export async function signRecord(key: string, record: OfflineRecord): Promise<SignedOfflineRecord> {
  const signature = await hmacSha256Hex(key, canonicalEventJson({ ...record }));
  return { ...record, signature };
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) {
    difference |= a[i] ^ b[i];
  }
  return difference === 0;
}

/** Recomputes the HMAC over the received fields and compares digests without early-exiting on content. */
export async function verifySignature(key: string, signed: SignedOfflineRecord): Promise<boolean> {
  const { signature, ...record } = signed;
  let expected: string;
  try {
    expected = await hmacSha256Hex(key, canonicalEventJson(record));
    return timingSafeEqual(hexToBytes(expected), hexToBytes(signature));
  } catch {
    return false;
  }
}

/** Replay-dedupe key stored as attendance_events.syncNonceHash; scoped to the session. */
export async function nonceHash(sessionId: string, nonce: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sessionId}:${nonce}`)),
  );
  return bytesToHex(digest);
}
