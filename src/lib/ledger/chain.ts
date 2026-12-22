/**
 * One link of either hash chain: event_ledger and attendance_events rows both
 * carry this spine, so a single walker verifies both.
 */
export type ChainLink = {
  seq: number;
  prevEventHash?: string;
  eventHash: string;
};

export type ChainVerdict =
  | {
      valid: true;
      /** Seq where verification anchored (0 for intact genesis, else oldest survivor after retention). */
      anchoredAtSeq: number;
      brokenAtSeq: undefined;
      count: number;
      nextCursor?: number;
    }
  | { valid: false; brokenAtSeq: number; count: number };

/**
 * Verifies one window of either chain. When the window's predecessor is gone
 * because retention pruned it, the window is valid iff it starts at the
 * OLDEST SURVIVING row — that row becomes a fresh anchor (its backward pointer
 * references pruned history and is not checked); a hole anywhere else stays a
 * broken link.
 */
export async function verifyChainWindow<T extends ChainLink>(params: {
  window: T[];
  fromSeq: number;
  limit: number;
  predecessorHash: string | undefined;
  predecessorRequired: boolean;
  oldestSurvivingSeq: number | null;
  recomputeHash: (row: T) => Promise<string>;
}): Promise<ChainVerdict> {
  const { window, fromSeq, limit, predecessorHash, predecessorRequired, oldestSurvivingSeq } =
    params;

  if (predecessorRequired && predecessorHash === undefined) {
    const first = window[0];
    if (first === undefined || first.seq !== oldestSurvivingSeq) {
      return { valid: false, brokenAtSeq: (first?.seq ?? fromSeq) - 1, count: 0 };
    }
  }

  if (window.length === 0) {
    return { valid: true, anchoredAtSeq: fromSeq, brokenAtSeq: undefined, count: 0 };
  }

  const first = window[0];
  let expectedSeq = first.seq;
  let expectedPrevEventHash = predecessorHash;

  for (const [index, event] of window.slice(0, limit).entries()) {
    if (event.seq !== expectedSeq) {
      return { valid: false, brokenAtSeq: event.seq, count: event.seq - first.seq };
    }
    // The anchored first row's backward pointer may reference pruned history;
    // every later row must link to the previously verified hash.
    if (
      (index > 0 || predecessorHash !== undefined) &&
      event.prevEventHash !== expectedPrevEventHash
    ) {
      return { valid: false, brokenAtSeq: event.seq, count: event.seq - first.seq };
    }
    if ((await params.recomputeHash(event)) !== event.eventHash) {
      return { valid: false, brokenAtSeq: event.seq, count: event.seq - first.seq };
    }
    expectedSeq += 1;
    expectedPrevEventHash = event.eventHash;
  }

  const verifiedCount = Math.min(window.length, limit);
  return {
    valid: true,
    anchoredAtSeq: first.seq,
    brokenAtSeq: undefined,
    count: verifiedCount,
    ...(window.length > limit ? { nextCursor: window[limit - 1].seq + 1 } : {}),
  };
}
