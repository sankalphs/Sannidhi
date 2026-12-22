import { verifyChainWindow, type ChainVerdict } from "@/lib/ledger/chain";
import { computeEventHash } from "@/lib/ledger/hash";

import { DEMO_INSTITUTION_ID, type DemoLedgerEvent } from "./state";

/**
 * Hash-chains the demo ledger with the real ledger hash, and verifies it with
 * the same walker the Convex `ledger.verifyChain` query uses.
 */

function hashEvent(event: DemoLedgerEvent, prevEventHash: string | undefined): Promise<string> {
  return computeEventHash({
    institutionId: DEMO_INSTITUTION_ID,
    category: event.category,
    type: event.type,
    actorUserId: event.actorUserId,
    subjectUserId: event.subjectUserId,
    payload: event.payload,
    seq: event.seq,
    prevEventHash,
  });
}

/** Seals every unsealed event after the last sealed one, in order. */
export async function sealPending(
  ledger: readonly DemoLedgerEvent[],
): Promise<{ seq: number; prevEventHash?: string; eventHash: string }[]> {
  const seals: { seq: number; prevEventHash?: string; eventHash: string }[] = [];
  let prev: string | undefined;
  for (const event of ledger) {
    if (event.eventHash !== undefined) {
      prev = event.eventHash;
      continue;
    }
    const eventHash = await hashEvent(event, prev);
    seals.push({ seq: event.seq, prevEventHash: prev, eventHash });
    prev = eventHash;
  }
  return seals;
}

/** Walks the whole chain; any edited event breaks it at that event's seq. */
export async function verifyDemoLedger(
  ledger: readonly DemoLedgerEvent[],
): Promise<ChainVerdict | { valid: false; pending: true }> {
  const sealed: (DemoLedgerEvent & { eventHash: string })[] = [];
  for (const event of ledger) {
    if (event.eventHash === undefined) return { valid: false, pending: true };
    sealed.push({ ...event, eventHash: event.eventHash });
  }
  return verifyChainWindow({
    window: sealed,
    fromSeq: 0,
    limit: Math.max(1, sealed.length),
    predecessorHash: undefined,
    predecessorRequired: false,
    oldestSurvivingSeq: null,
    recomputeHash: (event) => hashEvent(event, event.prevEventHash),
  });
}
