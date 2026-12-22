import type { AttendanceRecordState, AttendanceSummary } from "@/lib/attendance/projection";
import { summarizeAttendance } from "@/lib/attendance/projection";
import type { Decision } from "@/lib/decision";
import type { DeviceState } from "@/lib/devices/lifecycle";
import type { LedgerEventCategory } from "@/lib/ledger/hash";
import {
  challengePresenceSignal,
  decide,
  deviceTrustSignal,
  evaluateLocationConsistency,
  faceMatchSignal,
  failurePresenceSignal,
  geolocationSignal,
  identitySessionSignal,
  manualAttestationSignals,
  outcomeToAttendanceState,
  resolveRiskPolicy,
  stepUpCarriedSignals,
  type GeoFix,
  type ResolvedRiskPolicy,
  type RiskPolicySettings,
} from "@/lib/risk";

/**
 * The /demo mode's whole world: a fictional college held in browser memory.
 * Every attendance decision runs through the real risk engine (`decide`), so
 * the demo shows true outcomes for each scenario. Nothing here touches the
 * network, cookies or storage.
 */

export type DemoStudent = { id: string; name: string; usn: string; device: DeviceState };

export type DemoCourse = {
  id: string;
  code: string;
  title: string;
  venueName: string;
  venue: { latitude: number; longitude: number; geofenceRadiusMeters: number };
};

export type DemoSession = {
  id: string;
  courseId: string;
  startedAt: number;
  status: "active" | "closed";
  closedAt?: number;
};

export type DemoRecordState = "verified" | "step_up" | "flagged" | "rejected" | "corrected";

export type DemoRecord = {
  id: string;
  sessionId: string;
  studentId: string;
  state: DemoRecordState;
  decision: Decision;
  at: number;
  note?: string;
  /** Set when an admin settles a flagged record; `decision` stays as the original evidence. */
  reviewed?: "present" | "absent";
};

export type DemoLedgerEvent = {
  seq: number;
  category: LedgerEventCategory;
  type: string;
  actorUserId?: string;
  subjectUserId?: string;
  payload: Record<string, unknown>;
  prevEventHash?: string;
  eventHash?: string;
};

export type DemoAttempt =
  | { studentId: string; sessionId: string; kind: "record"; recordId: string }
  | { studentId: string; sessionId: string; kind: "replayed"; reasonCodes: string[] };

export type DemoState = {
  /** Bumped by reset so late ledger seals from the old world are dropped. */
  epoch: number;
  students: DemoStudent[];
  courses: DemoCourse[];
  sessions: DemoSession[];
  records: DemoRecord[];
  ledger: DemoLedgerEvent[];
  /** Replayed-code attempts per student; the engine flags repeat offenders. */
  failures: Record<string, number>;
  policy: RiskPolicySettings;
  policyRevision: number;
  lastAttempt: DemoAttempt | null;
  nextId: number;
};

export const DEMO_INSTITUTION_ID = "demo-institution";
const DEMO_FACULTY_ID = "demo-faculty";
const DEMO_ADMIN_ID = "demo-admin";
/** The student the visitor plays; the others are classmates the demo simulates. */
export const DEMO_SELF_ID = "st-aarav";

const STUDENTS: DemoStudent[] = [
  { id: DEMO_SELF_ID, name: "Aarav Patel", usn: "1SI21CS001", device: "active" },
  { id: "st-ishita", name: "Ishita Bose", usn: "1SI21CS014", device: "active" },
  { id: "st-rohan", name: "Rohan Shetty", usn: "1SI21CS027", device: "active" },
  { id: "st-meera", name: "Meera Krishnan", usn: "1SI21CS033", device: "active" },
  { id: "st-kabir", name: "Kabir Malhotra", usn: "1SI21CS041", device: "new" },
  { id: "st-devika", name: "Devika Nair", usn: "1SI21CS048", device: "active" },
  { id: "st-arjun", name: "Arjun Deshpande", usn: "1SI21CS052", device: "active" },
  { id: "st-sana", name: "Sana Qureshi", usn: "1SI21CS060", device: "active" },
];

/** Share of past classes each student attended; Devika sits below the 75% line. */
const ATTENDANCE_PROPENSITY: Record<string, number> = {
  [DEMO_SELF_ID]: 0.9,
  "st-ishita": 0.95,
  "st-rohan": 0.82,
  "st-meera": 0.9,
  "st-kabir": 0.78,
  "st-devika": 0.55,
  "st-arjun": 0.86,
  "st-sana": 0.92,
};

const COURSES: DemoCourse[] = [
  {
    id: "c-os",
    code: "CS301",
    title: "Operating Systems",
    venueName: "Lecture Hall 2",
    venue: { latitude: 12.9719, longitude: 77.5937, geofenceRadiusMeters: 60 },
  },
  {
    id: "c-cn",
    code: "CS305",
    title: "Computer Networks",
    venueName: "Networks Lab 3",
    venue: { latitude: 12.9724, longitude: 77.5946, geofenceRadiusMeters: 40 },
  },
  {
    id: "c-ps",
    code: "MA301",
    title: "Probability and Statistics",
    venueName: "Lecture Hall 1",
    venue: { latitude: 12.9714, longitude: 77.5931, geofenceRadiusMeters: 60 },
  },
];

const HISTORY_SESSIONS_PER_COURSE = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MANUAL_REASON = 10;
const MAX_MANUAL_REASON = 1000;

export type ScenarioId =
  "trusted" | "new_phone" | "outside" | "location_off" | "revoked_phone" | "replayed";

type CheckInScenario = {
  id: ScenarioId;
  label: string;
  detail: string;
};

/** What the student is doing when they scan; each maps to real evidence signals. */
export const CHECK_IN_SCENARIOS: readonly CheckInScenario[] = [
  {
    id: "trusted",
    label: "In class, on my usual phone",
    detail: "Trusted device, location inside the room.",
  },
  {
    id: "new_phone",
    label: "In class, on a new phone",
    detail: "The device is not trusted yet, so the engine asks for a step-up.",
  },
  {
    id: "outside",
    label: "In the hostel, 1.2 km away",
    detail: "A friend sent the live code. Location disagrees with the venue.",
  },
  {
    id: "location_off",
    label: "In class, location turned off",
    detail: "Location is optional evidence; a missing fix is not held against you.",
  },
  {
    id: "revoked_phone",
    label: "On a phone the admin revoked",
    detail: "The device was reported lost. Any check-in from it goes to review.",
  },
  {
    id: "replayed",
    label: "Scanning a screenshot of an old code",
    detail:
      "Codes rotate every 30 s, so replays are rejected. After three, your later check-ins go to review until you reset the demo.",
  },
];

export type DemoAction =
  | { type: "reset"; now: number }
  | { type: "startSession"; courseId: string; now: number }
  | { type: "closeSession"; sessionId: string; now: number }
  | { type: "checkIn"; studentId: string; scenario: ScenarioId; now: number }
  | { type: "resolveStepUp"; recordId: string; face: "match" | "mismatch"; now: number }
  | { type: "manualVerify"; sessionId: string; studentId: string; reason: string; now: number }
  | { type: "review"; recordId: string; verdict: "present" | "absent"; now: number }
  | { type: "simulateClass"; sessionId: string; now: number }
  /** Demo only: forget the visitor's record so they can try another scenario. */
  | { type: "rewind"; studentId: string; sessionId: string }
  | { type: "setPolicy"; settings: RiskPolicySettings }
  | {
      type: "sealLedger";
      epoch: number;
      seals: { seq: number; prevEventHash?: string; eventHash: string }[];
    }
  | { type: "tamper"; seq: number };

// ---------------------------------------------------------------------------
// Deterministic randomness, so every reset rebuilds the same college.

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** FNV-1a plus a murmur3 finalizer: near keys ("s-1", "s-2") land far apart. */
function unitRandom(key: string): number {
  let h = hashString(key);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// Small immutable helpers.

function nextId(state: DemoState, prefix: string): [string, DemoState] {
  return [`${prefix}-${state.nextId}`, { ...state, nextId: state.nextId + 1 }];
}

function appendEvent(
  state: DemoState,
  event: Omit<DemoLedgerEvent, "seq" | "prevEventHash" | "eventHash">,
): DemoState {
  return { ...state, ledger: [...state.ledger, { ...event, seq: state.ledger.length }] };
}

export function demoPolicy(state: DemoState): ResolvedRiskPolicy {
  return resolveRiskPolicy([{ settings: state.policy, revision: state.policyRevision }]);
}

function findCourse(state: DemoState, courseId: string): DemoCourse | undefined {
  return state.courses.find((course) => course.id === courseId);
}

function findStudent(state: DemoState, studentId: string): DemoStudent | undefined {
  return state.students.find((student) => student.id === studentId);
}

export function recordFor(
  state: DemoState,
  sessionId: string,
  studentId: string,
): DemoRecord | undefined {
  return state.records.find(
    (record) => record.sessionId === sessionId && record.studentId === studentId,
  );
}

function recordStateOf(decision: Decision): DemoRecordState {
  return outcomeToAttendanceState(decision.outcome);
}

/** A point about 1.2 km north of the venue: far outside any geofence. */
function farFix(course: DemoCourse): GeoFix {
  return { latitude: course.venue.latitude + 0.011, longitude: course.venue.longitude };
}

function insideFix(course: DemoCourse): GeoFix {
  return {
    latitude: course.venue.latitude + 0.0001,
    longitude: course.venue.longitude,
    accuracyMeters: 12,
  };
}

// ---------------------------------------------------------------------------
// The check-in path: same signal composition as convex/checkin.ts.

function checkInDecision(
  state: DemoState,
  course: DemoCourse,
  session: DemoSession,
  student: DemoStudent,
  scenario: Exclude<ScenarioId, "replayed">,
  now: number,
): Decision {
  const policy = demoPolicy(state);
  const device: DeviceState =
    scenario === "new_phone" ? "new" : scenario === "revoked_phone" ? "revoked" : student.device;
  const fix =
    scenario === "outside"
      ? farFix(course)
      : scenario === "location_off"
        ? null
        : insideFix(course);
  const location = evaluateLocationConsistency({
    fix,
    consent: fix === null ? "denied" : "granted",
    availability: "ok",
    venue: course.venue,
    policy: {
      defaultRadiusMeters: policy.locationDefaultRadiusMeters,
      inconclusiveMarginMeters: policy.locationInconclusiveMarginMeters,
      maxAccuracyMarginMeters: policy.locationMaxAccuracyMarginMeters,
    },
  });
  return decide({
    signals: [
      identitySessionSignal(),
      deviceTrustSignal({ state: device }),
      challengePresenceSignal(session.id),
      geolocationSignal(location),
    ],
    anomalies: { recentSecurityFailures: state.failures[student.id] ?? 0 },
    now,
    policy,
  });
}

function checkIn(
  state: DemoState,
  studentId: string,
  scenario: ScenarioId,
  sessionId: string | null,
  now: number,
): DemoState {
  const session =
    sessionId === null
      ? state.sessions.find((candidate) => candidate.status === "active")
      : state.sessions.find((candidate) => candidate.id === sessionId);
  const student = findStudent(state, studentId);
  if (session === undefined || session.status !== "active" || student === undefined) return state;
  const course = findCourse(state, session.courseId);
  if (course === undefined) return state;
  // One settled record per student per class, as in the real redeem path.
  if (recordFor(state, session.id, studentId) !== undefined) return state;

  if (scenario === "replayed") {
    const decision = decide({
      signals: [
        identitySessionSignal(),
        deviceTrustSignal({ state: student.device }),
        failurePresenceSignal("replayed"),
      ],
      now,
      policy: demoPolicy(state),
    });
    const next = appendEvent(
      {
        ...state,
        failures: { ...state.failures, [studentId]: (state.failures[studentId] ?? 0) + 1 },
        lastAttempt: {
          studentId,
          sessionId: session.id,
          kind: "replayed",
          reasonCodes: decision.reasonCodes,
        },
      },
      {
        category: "attendance",
        type: "attendance.challenge_rejected",
        subjectUserId: studentId,
        payload: { sessionId: session.id, verdict: "replayed", outcome: decision.outcome },
      },
    );
    return next;
  }

  const decision = checkInDecision(state, course, session, student, scenario, now);
  const [recordId, withId] = nextId(state, "r");
  const record: DemoRecord = {
    id: recordId,
    sessionId: session.id,
    studentId,
    state: recordStateOf(decision),
    decision,
    at: now,
  };
  return appendEvent(
    {
      ...withId,
      records: [...withId.records, record],
      lastAttempt: { studentId, sessionId: session.id, kind: "record", recordId },
    },
    {
      category: "attendance",
      type: "attendance.checked_in",
      subjectUserId: studentId,
      payload: {
        sessionId: session.id,
        courseCode: course.code,
        outcome: decision.outcome,
        reasonCodes: decision.reasonCodes,
      },
    },
  );
}

/** Same composition as challenges.ts: session signals + carried location + face check. */
function resolveStepUp(
  state: DemoState,
  recordId: string,
  face: "match" | "mismatch",
  now: number,
): DemoState {
  const record = state.records.find((candidate) => candidate.id === recordId);
  if (record === undefined || record.state !== "step_up") return state;
  const student = findStudent(state, record.studentId);
  if (student === undefined) return state;
  const decision = decide({
    signals: [
      identitySessionSignal(),
      deviceTrustSignal({ state: deviceUsed(record) ?? student.device }),
      challengePresenceSignal(record.sessionId),
      ...stepUpCarriedSignals(record.decision),
      faceMatchSignal(
        face === "match"
          ? { verdict: "match", similarity: 0.91 }
          : { verdict: "mismatch", similarity: 0.38 },
      ),
    ],
    anomalies: { recentSecurityFailures: 0 },
    now,
    policy: demoPolicy(state),
  });
  const updated: DemoRecord = { ...record, state: recordStateOf(decision), decision, at: now };
  return appendEvent(
    {
      ...state,
      records: state.records.map((candidate) => (candidate.id === recordId ? updated : candidate)),
    },
    {
      category: "attendance",
      type: "attendance.stepup_resolved",
      subjectUserId: record.studentId,
      payload: {
        sessionId: record.sessionId,
        face,
        outcome: decision.outcome,
        reasonCodes: decision.reasonCodes,
      },
    },
  );
}

/** The device state the original decision saw, so a step-up keeps judging the same phone. */
function deviceUsed(record: DemoRecord): DeviceState | undefined {
  const signal = record.decision.evidence.signals.find(
    (candidate) => candidate.category === "device",
  );
  return signal?.detail as DeviceState | undefined;
}

function manualVerify(
  state: DemoState,
  sessionId: string,
  studentId: string,
  reason: string,
  now: number,
): DemoState {
  const trimmed = reason.trim();
  if (trimmed.length < MIN_MANUAL_REASON || trimmed.length > MAX_MANUAL_REASON) return state;
  const session = state.sessions.find((candidate) => candidate.id === sessionId);
  if (session === undefined || findStudent(state, studentId) === undefined) return state;
  const decision = decide({
    signals: manualAttestationSignals(trimmed),
    now,
    policy: demoPolicy(state),
  });
  const existing = recordFor(state, sessionId, studentId);
  let next: DemoState;
  if (existing !== undefined) {
    next = {
      ...state,
      records: state.records.map((candidate) =>
        candidate.id === existing.id
          ? {
              ...candidate,
              state: "verified",
              decision,
              at: now,
              note: trimmed,
              reviewed: undefined,
            }
          : candidate,
      ),
    };
  } else {
    const [recordId, withId] = nextId(state, "r");
    next = {
      ...withId,
      records: [
        ...withId.records,
        { id: recordId, sessionId, studentId, state: "verified", decision, at: now, note: trimmed },
      ],
    };
  }
  return appendEvent(next, {
    category: "attendance",
    type: "attendance.manual_verified",
    actorUserId: DEMO_FACULTY_ID,
    subjectUserId: studentId,
    payload: { sessionId, reason: trimmed, outcome: decision.outcome },
  });
}

function review(
  state: DemoState,
  recordId: string,
  verdict: "present" | "absent",
  now: number,
): DemoState {
  const record = state.records.find((candidate) => candidate.id === recordId);
  if (record === undefined || record.state !== "flagged") return state;
  const nextState: DemoRecordState = verdict === "present" ? "corrected" : "rejected";
  return appendEvent(
    {
      ...state,
      records: state.records.map((candidate) =>
        candidate.id === recordId
          ? { ...candidate, state: nextState, at: now, reviewed: verdict }
          : candidate,
      ),
    },
    {
      category: "attendance",
      type: verdict === "present" ? "attendance.corrected" : "attendance.review_rejected",
      actorUserId: DEMO_ADMIN_ID,
      subjectUserId: record.studentId,
      payload: { sessionId: record.sessionId, from: "flagged", to: nextState },
    },
  );
}

function startSession(state: DemoState, courseId: string, now: number): DemoState {
  const course = findCourse(state, courseId);
  if (course === undefined) return state;
  if (state.sessions.some((session) => session.status === "active")) return state;
  const [sessionId, withId] = nextId(state, "s");
  return appendEvent(
    {
      ...withId,
      sessions: [...withId.sessions, { id: sessionId, courseId, startedAt: now, status: "active" }],
    },
    {
      category: "attendance",
      type: "session.started",
      actorUserId: DEMO_FACULTY_ID,
      payload: { sessionId, courseCode: course.code },
    },
  );
}

/** Closing a class sends unfinished step-ups to the review inbox, so none stay pending. */
function closeSession(state: DemoState, sessionId: string, now: number): DemoState {
  const session = state.sessions.find((candidate) => candidate.id === sessionId);
  if (session === undefined || session.status !== "active") return state;
  let next: DemoState = state;
  for (const record of state.records) {
    if (record.sessionId !== sessionId || record.state !== "step_up") continue;
    next = appendEvent(
      {
        ...next,
        records: next.records.map((candidate) =>
          candidate.id === record.id ? { ...candidate, state: "flagged", at: now } : candidate,
        ),
      },
      {
        category: "attendance",
        type: "attendance.stepup_expired",
        subjectUserId: record.studentId,
        payload: { sessionId, from: "step_up", to: "flagged" },
      },
    );
  }
  return appendEvent(
    {
      ...next,
      sessions: next.sessions.map((candidate) =>
        candidate.id === sessionId ? { ...candidate, status: "closed", closedAt: now } : candidate,
      ),
    },
    {
      category: "attendance",
      type: "session.closed",
      actorUserId: DEMO_FACULTY_ID,
      payload: { sessionId },
    },
  );
}

/** Classmates' scenario mix: honest students are the norm. */
const CLASSMATE_SCENARIOS: readonly Exclude<ScenarioId, "replayed">[] = [
  "trusted",
  "trusted",
  "trusted",
  "trusted",
  "trusted",
  "location_off",
  "new_phone",
  "outside",
];

function classmateScenario(
  student: DemoStudent,
  sessionId: string,
): Exclude<ScenarioId, "replayed"> {
  if (student.device === "new") return "new_phone";
  const pick = Math.floor(unitRandom(`${student.id}:${sessionId}`) * CLASSMATE_SCENARIOS.length);
  return CLASSMATE_SCENARIOS[pick];
}

/** Checks in every classmate still missing; simulated students pass any camera check. */
function simulateClass(state: DemoState, sessionId: string, now: number): DemoState {
  let next = state;
  let offset = 0;
  for (const student of state.students) {
    if (student.id === DEMO_SELF_ID) continue;
    if (recordFor(next, sessionId, student.id) !== undefined) continue;
    offset += 1;
    const at = now + offset;
    next = checkIn(next, student.id, classmateScenario(student, sessionId), sessionId, at);
    const record = recordFor(next, sessionId, student.id);
    if (record?.state === "step_up") next = resolveStepUp(next, record.id, "match", at);
  }
  // Simulation is not the visitor's own attempt.
  return { ...next, lastAttempt: state.lastAttempt };
}

// ---------------------------------------------------------------------------
// Seed: a term of history plus one live class.

export function seedDemoState(now: number, epoch = 0): DemoState {
  let state: DemoState = {
    epoch,
    students: STUDENTS,
    courses: COURSES,
    sessions: [],
    records: [],
    ledger: [],
    failures: {},
    policy: {},
    policyRevision: 0,
    lastAttempt: null,
    nextId: 1,
  };

  for (let week = HISTORY_SESSIONS_PER_COURSE; week >= 1; week -= 1) {
    for (const [index, course] of COURSES.entries()) {
      const startedAt = now - week * 3 * DAY_MS - (index + 1) * 2 * 60 * 60 * 1000;
      state = startSession(state, course.id, startedAt);
      const session = state.sessions[state.sessions.length - 1];
      for (const [position, student] of STUDENTS.entries()) {
        const roll = unitRandom(`${student.id}:${session.id}`);
        const propensity = ATTENDANCE_PROPENSITY[student.id] ?? 0.85;
        if (roll >= propensity) continue; // absent: absences are never written
        const at = startedAt + (position + 1) * 45_000;
        const scenario = roll > propensity - 0.03 ? "outside" : "trusted";
        state = checkIn(state, student.id, scenario, session.id, at);
        const record = recordFor(state, session.id, student.id);
        if (record?.state === "step_up") state = resolveStepUp(state, record.id, "match", at);
      }
      state = closeSession(state, session.id, startedAt + 55 * 60 * 1000);
    }
  }

  // The live class: started ten minutes ago, three classmates already in.
  const liveStart = now - 10 * 60 * 1000;
  state = startSession(state, COURSES[0].id, liveStart);
  const live = state.sessions[state.sessions.length - 1];
  for (const [position, id] of ["st-ishita", "st-meera", "st-sana"].entries()) {
    state = checkIn(state, id, "trusted", live.id, liveStart + (position + 1) * 60_000);
  }
  return { ...state, lastAttempt: null };
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case "reset":
      return seedDemoState(action.now, state.epoch + 1);
    case "startSession":
      return startSession(state, action.courseId, action.now);
    case "closeSession":
      return closeSession(state, action.sessionId, action.now);
    case "checkIn":
      return checkIn(state, action.studentId, action.scenario, null, action.now);
    case "resolveStepUp":
      return resolveStepUp(state, action.recordId, action.face, action.now);
    case "manualVerify":
      return manualVerify(state, action.sessionId, action.studentId, action.reason, action.now);
    case "review":
      return review(state, action.recordId, action.verdict, action.now);
    case "simulateClass":
      return simulateClass(state, action.sessionId, action.now);
    case "rewind": {
      const record = recordFor(state, action.sessionId, action.studentId);
      const cleared = { ...state, lastAttempt: null };
      if (record === undefined) return cleared;
      // The ledger is append-only: the removal is itself an event.
      return appendEvent(
        { ...cleared, records: state.records.filter((candidate) => candidate.id !== record.id) },
        {
          category: "attendance",
          type: "attendance.demo_rewound",
          actorUserId: action.studentId,
          subjectUserId: action.studentId,
          payload: { sessionId: action.sessionId, from: record.state },
        },
      );
    }
    case "setPolicy":
      return {
        ...state,
        policy: { ...state.policy, ...action.settings },
        policyRevision: state.policyRevision + 1,
      };
    case "sealLedger": {
      if (action.epoch !== state.epoch) return state;
      const bySeq = new Map(action.seals.map((seal) => [seal.seq, seal]));
      return {
        ...state,
        ledger: state.ledger.map((event) => {
          const seal = bySeq.get(event.seq);
          return seal === undefined || event.eventHash !== undefined
            ? event
            : { ...event, prevEventHash: seal.prevEventHash, eventHash: seal.eventHash };
        }),
      };
    }
    case "tamper":
      return {
        ...state,
        ledger: state.ledger.map((event) =>
          event.seq === action.seq
            ? {
                ...event,
                payload: {
                  ...event.payload,
                  outcome: event.payload.outcome === "accept" ? "reject" : "accept",
                },
              }
            : event,
        ),
      };
  }
}

// ---------------------------------------------------------------------------
// Read models the screens render.

export function activeSession(state: DemoState): DemoSession | undefined {
  return state.sessions.find((session) => session.status === "active");
}

function projectRecordState(state: DemoRecordState): AttendanceRecordState {
  return state === "step_up" ? "pending" : state;
}

/** Same rules as student history: closed classes without a record count as absent. */
export function courseSummary(
  state: DemoState,
  studentId: string,
  courseId: string,
): AttendanceSummary {
  const records: { state: AttendanceRecordState }[] = [];
  for (const session of state.sessions) {
    if (session.courseId !== courseId) continue;
    const record = recordFor(state, session.id, studentId);
    if (record !== undefined) records.push({ state: projectRecordState(record.state) });
    else if (session.status === "closed") records.push({ state: "absent" });
  }
  return summarizeAttendance(records);
}

export function overallSummary(state: DemoState, studentId: string): AttendanceSummary {
  const records: { state: AttendanceRecordState }[] = [];
  for (const session of state.sessions) {
    const record = recordFor(state, session.id, studentId);
    if (record !== undefined) records.push({ state: projectRecordState(record.state) });
    else if (session.status === "closed") records.push({ state: "absent" });
  }
  return summarizeAttendance(records);
}

type ReviewItem = {
  record: DemoRecord;
  student: DemoStudent;
  course: DemoCourse;
  session: DemoSession;
};

/** Flagged attempts waiting for a human, newest first. */
export function reviewQueue(state: DemoState): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const record of state.records) {
    if (record.state !== "flagged") continue;
    const student = findStudent(state, record.studentId);
    const session = state.sessions.find((candidate) => candidate.id === record.sessionId);
    const course = session !== undefined ? findCourse(state, session.courseId) : undefined;
    if (student === undefined || session === undefined || course === undefined) continue;
    items.push({ record, student, course, session });
  }
  return items.sort((a, b) => b.record.at - a.record.at);
}

/** The newest sealed event whose outcome a forger would want to flip. */
export function tamperTarget(state: DemoState): DemoLedgerEvent | undefined {
  const sealed = state.ledger.filter((event) => event.eventHash !== undefined);
  return (
    [...sealed].reverse().find((event) => event.payload.outcome === "flag") ??
    [...sealed].reverse().find((event) => event.payload.outcome !== undefined)
  );
}
