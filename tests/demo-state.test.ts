import { describe, expect, it } from "vitest";

import { sealPending, verifyDemoLedger } from "@/lib/demo/ledger";
import {
  activeSession,
  courseSummary,
  demoReducer,
  DEMO_SELF_ID,
  overallSummary,
  recordFor,
  reviewQueue,
  seedDemoState,
  tamperTarget,
  type DemoState,
  type ScenarioId,
} from "@/lib/demo/state";

const NOW = Date.UTC(2026, 11, 22, 5, 0, 0);

function checkIn(state: DemoState, studentId: string, scenario: ScenarioId, now = NOW): DemoState {
  return demoReducer(state, { type: "checkIn", studentId, scenario, now });
}

function liveRecord(state: DemoState, studentId: string) {
  const session = activeSession(state);
  if (session === undefined) throw new Error("no live session");
  return recordFor(state, session.id, studentId);
}

async function sealAll(state: DemoState): Promise<DemoState> {
  return demoReducer(state, {
    type: "sealLedger",
    epoch: state.epoch,
    seals: await sealPending(state.ledger),
  });
}

describe("demo seed", () => {
  const state = seedDemoState(NOW);

  it("opens one live class the visitor has not checked into yet", () => {
    const session = activeSession(state);
    expect(session).toBeDefined();
    expect(liveRecord(state, DEMO_SELF_ID)).toBeUndefined();
    expect(state.records.filter((record) => record.sessionId === session?.id)).toHaveLength(3);
  });

  it("has a term of history with one student below the 75% line", () => {
    expect(state.sessions.filter((session) => session.status === "closed")).toHaveLength(24);
    expect(overallSummary(state, "st-devika").percentage).toBeLessThan(75);
    expect(overallSummary(state, DEMO_SELF_ID).percentage).toBeGreaterThanOrEqual(75);
    expect(courseSummary(state, DEMO_SELF_ID, "c-os").totalHeld).toBe(8);
  });

  it("numbers ledger events without gaps", () => {
    expect(state.ledger.map((event) => event.seq)).toEqual(state.ledger.map((_, index) => index));
  });

  it("is deterministic", () => {
    expect(seedDemoState(NOW).records).toEqual(state.records);
  });
});

describe("demo check-in scenarios run the real risk engine", () => {
  const seed = seedDemoState(NOW);

  it("accepts a trusted phone inside the room", () => {
    const record = liveRecord(checkIn(seed, DEMO_SELF_ID, "trusted"), DEMO_SELF_ID);
    expect(record?.state).toBe("verified");
    expect(record?.decision.outcome).toBe("accept");
  });

  it("steps up a new phone, and a matching face clears it", () => {
    const stepped = checkIn(seed, DEMO_SELF_ID, "new_phone");
    const record = liveRecord(stepped, DEMO_SELF_ID);
    expect(record?.state).toBe("step_up");
    expect(record?.decision.reasonCodes).toContain("device_untrusted");
    const resolved = demoReducer(stepped, {
      type: "resolveStepUp",
      recordId: record!.id,
      face: "match",
      now: NOW,
    });
    expect(liveRecord(resolved, DEMO_SELF_ID)?.state).toBe("verified");
  });

  it("sends a far-away check-in to review even after a face match", () => {
    const stepped = checkIn(seed, DEMO_SELF_ID, "outside");
    const record = liveRecord(stepped, DEMO_SELF_ID);
    expect(record?.decision.reasonCodes).toContain("location_mismatch");
    const resolved = demoReducer(stepped, {
      type: "resolveStepUp",
      recordId: record!.id,
      face: "match",
      now: NOW,
    });
    const after = liveRecord(resolved, DEMO_SELF_ID);
    expect(after?.state).toBe("flagged");
    expect(after?.decision.reasonCodes).toContain("presence_unresolved_after_stepup");
  });

  it("flags a face mismatch", () => {
    const stepped = checkIn(seed, DEMO_SELF_ID, "new_phone");
    const record = liveRecord(stepped, DEMO_SELF_ID)!;
    const resolved = demoReducer(stepped, {
      type: "resolveStepUp",
      recordId: record.id,
      face: "mismatch",
      now: NOW,
    });
    expect(liveRecord(resolved, DEMO_SELF_ID)?.decision.reasonCodes).toContain(
      "person_face_mismatch",
    );
  });

  it("does not hold a missing location against the student", () => {
    expect(liveRecord(checkIn(seed, DEMO_SELF_ID, "location_off"), DEMO_SELF_ID)?.state).toBe(
      "verified",
    );
  });

  it("flags a revoked phone", () => {
    const record = liveRecord(checkIn(seed, DEMO_SELF_ID, "revoked_phone"), DEMO_SELF_ID);
    expect(record?.state).toBe("flagged");
    expect(record?.decision.reasonCodes).toContain("device_distrusted");
  });

  it("rejects a replayed code without a record, and flags repeat offenders", () => {
    let state = checkIn(seed, DEMO_SELF_ID, "replayed");
    expect(liveRecord(state, DEMO_SELF_ID)).toBeUndefined();
    expect(state.lastAttempt).toMatchObject({
      kind: "replayed",
      reasonCodes: ["presence_unverified"],
    });
    state = checkIn(checkIn(state, DEMO_SELF_ID, "replayed"), DEMO_SELF_ID, "replayed");
    const record = liveRecord(checkIn(state, DEMO_SELF_ID, "trusted"), DEMO_SELF_ID);
    expect(record?.decision.reasonCodes).toContain("repeated_anomaly");
  });

  it("keeps one record per student per class", () => {
    const once = checkIn(seed, DEMO_SELF_ID, "trusted");
    expect(checkIn(once, DEMO_SELF_ID, "revoked_phone", NOW + 1)).toBe(once);
  });

  it("rewinds the visitor's attempt and appends the removal to the ledger", () => {
    const once = checkIn(seed, DEMO_SELF_ID, "trusted");
    const session = activeSession(once)!;
    const rewound = demoReducer(once, {
      type: "rewind",
      studentId: DEMO_SELF_ID,
      sessionId: session.id,
    });
    expect(liveRecord(rewound, DEMO_SELF_ID)).toBeUndefined();
    expect(rewound.ledger.slice(0, once.ledger.length)).toEqual(once.ledger);
    expect(rewound.ledger.at(-1)).toMatchObject({
      type: "attendance.demo_rewound",
      payload: { sessionId: session.id, from: "verified" },
    });
    expect(liveRecord(checkIn(rewound, DEMO_SELF_ID, "new_phone"), DEMO_SELF_ID)?.state).toBe(
      "step_up",
    );
  });

  it("follows the admin policy: no step-up for a new phone when it is off", () => {
    const relaxed = demoReducer(seed, {
      type: "setPolicy",
      settings: { stepUpOnWeakDevice: false },
    });
    expect(liveRecord(checkIn(relaxed, DEMO_SELF_ID, "new_phone"), DEMO_SELF_ID)?.state).toBe(
      "verified",
    );
  });
});

describe("demo faculty and admin actions", () => {
  const seed = seedDemoState(NOW);
  const sessionId = activeSession(seed)!.id;

  it("needs a real reason for a manual verify", () => {
    const short = demoReducer(seed, {
      type: "manualVerify",
      sessionId,
      studentId: "st-rohan",
      reason: "here",
      now: NOW,
    });
    expect(short).toBe(seed);
    const done = demoReducer(seed, {
      type: "manualVerify",
      sessionId,
      studentId: "st-rohan",
      reason: "Seen in the front row, phone battery dead",
      now: NOW,
    });
    expect(liveRecord(done, "st-rohan")?.decision.reasonCodes).toEqual(["faculty_manual_override"]);
  });

  it("simulates every classmate but leaves the visitor alone", () => {
    const state = demoReducer(seed, { type: "simulateClass", sessionId, now: NOW });
    for (const student of state.students) {
      const record = liveRecord(state, student.id);
      if (student.id === DEMO_SELF_ID) expect(record).toBeUndefined();
      else expect(record?.state).not.toBe("step_up");
    }
  });

  it("clears a flagged attempt from the review queue", () => {
    const flagged = checkIn(seed, DEMO_SELF_ID, "revoked_phone");
    const item = reviewQueue(flagged).find((entry) => entry.student.id === DEMO_SELF_ID)!;
    const reviewed = demoReducer(flagged, {
      type: "review",
      recordId: item.record.id,
      verdict: "present",
      now: NOW,
    });
    const record = liveRecord(reviewed, DEMO_SELF_ID);
    expect(record?.state).toBe("corrected");
    expect(record?.reviewed).toBe("present");
    expect(record?.decision.outcome).toBe("flag");
    expect(reviewQueue(reviewed).some((entry) => entry.record.id === item.record.id)).toBe(false);
  });

  it("closes the class, after which nobody can check in", () => {
    const closed = demoReducer(seed, { type: "closeSession", sessionId, now: NOW });
    expect(activeSession(closed)).toBeUndefined();
    expect(checkIn(closed, DEMO_SELF_ID, "trusted")).toBe(closed);
  });

  it("sends an unfinished step-up to review when the class closes", () => {
    const stepUp = checkIn(seed, DEMO_SELF_ID, "new_phone");
    const recordId = liveRecord(stepUp, DEMO_SELF_ID)!.id;
    const closed = demoReducer(stepUp, { type: "closeSession", sessionId, now: NOW });
    expect(recordFor(closed, sessionId, DEMO_SELF_ID)?.state).toBe("flagged");
    expect(closed.ledger.map((event) => event.type).slice(-2)).toEqual([
      "attendance.stepup_expired",
      "session.closed",
    ]);
    expect(reviewQueue(closed).some((entry) => entry.record.id === recordId)).toBe(true);
    expect(overallSummary(closed, DEMO_SELF_ID)).toEqual(
      overallSummary(
        demoReducer(checkIn(seed, DEMO_SELF_ID, "revoked_phone"), {
          type: "closeSession",
          sessionId,
          now: NOW,
        }),
        DEMO_SELF_ID,
      ),
    );
  });
});

describe("demo ledger", () => {
  it("verifies when sealed and breaks at the edited event", async () => {
    const sealed = await sealAll(seedDemoState(NOW));
    expect(await verifyDemoLedger(sealed.ledger)).toMatchObject({ valid: true });
    const target = tamperTarget(sealed)!;
    const tampered = demoReducer(sealed, { type: "tamper", seq: target.seq });
    expect(await verifyDemoLedger(tampered.ledger)).toMatchObject({
      valid: false,
      brokenAtSeq: target.seq,
    });
  });

  it("reports pending while events are unsealed", async () => {
    expect(await verifyDemoLedger(seedDemoState(NOW).ledger)).toEqual({
      valid: false,
      pending: true,
    });
  });

  it("drops seals computed for the world before a reset", async () => {
    const seed = seedDemoState(NOW);
    const seals = await sealPending(seed.ledger);
    const reset = demoReducer(seed, { type: "reset", now: NOW });
    const stale = demoReducer(reset, { type: "sealLedger", epoch: seed.epoch, seals });
    expect(stale.ledger.every((event) => event.eventHash === undefined)).toBe(true);
  });
});
