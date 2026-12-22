"use client";

import { Camera, ScanLine, UserX } from "lucide-react";
import { useState } from "react";

import { OutcomeScreen } from "@/app/(student)/student/check-in/outcome-screen";
import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatReasonCode } from "@/lib/analytics/labels";
import {
  activeSession,
  CHECK_IN_SCENARIOS,
  courseSummary,
  DEMO_SELF_ID,
  recordFor,
  type DemoRecord,
  type ScenarioId,
} from "@/lib/demo/state";
import { formatInstitutionDateTime } from "@/lib/format/datetime";
import { explainDecision } from "@/lib/risk";

import { useDemo } from "../demo-provider";
import { RecordStamp } from "../record-stamp";

function StepUpCard({ record }: { record: DemoRecord }) {
  const { dispatch } = useDemo();
  const explanation = explainDecision(record.decision, "student");
  const resolve = (face: "match" | "mismatch") =>
    dispatch({ type: "resolveStepUp", recordId: record.id, face, now: Date.now() });
  return (
    <Card data-testid="demo-stepup">
      <CardHeader>
        <CardTitle>{explanation.headline}</CardTitle>
        <CardDescription>{explanation.message}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-wrap gap-2">
          {record.decision.reasonCodes.map((code) => (
            <li key={code}>
              <Badge variant="secondary">{formatReasonCode(code)}</Badge>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-sm">
          The real app opens the camera here. Pick what the camera sees:
        </p>
        <div className="flex flex-wrap gap-2">
          <Button data-testid="demo-face-match" onClick={() => resolve("match")}>
            <Camera className="size-4" aria-hidden="true" />
            My face (match)
          </Button>
          <Button
            variant="outline"
            data-testid="demo-face-mismatch"
            onClick={() => resolve("mismatch")}
          >
            <UserX className="size-4" aria-hidden="true" />
            Someone else (mismatch)
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function DemoStudentPage() {
  const { state, dispatch } = useDemo();
  const [scenario, setScenario] = useState<ScenarioId>("trusted");
  const session = activeSession(state);
  const course =
    session !== undefined ? state.courses.find((c) => c.id === session.courseId) : undefined;
  const record = session !== undefined ? recordFor(state, session.id, DEMO_SELF_ID) : undefined;
  const attempt =
    state.lastAttempt?.studentId === DEMO_SELF_ID && state.lastAttempt.sessionId === session?.id
      ? state.lastAttempt
      : null;
  const me = state.students.find((student) => student.id === DEMO_SELF_ID);

  const rewind = () => {
    if (session !== undefined) {
      dispatch({ type: "rewind", studentId: DEMO_SELF_ID, sessionId: session.id });
    }
  };

  let checkIn;
  if (session === undefined || course === undefined) {
    checkIn = (
      <EmptyState
        icon={ScanLine}
        title="No class is live"
        description="Switch to Faculty in the sidebar and start a class, then come back to check in."
      />
    );
  } else if (record?.state === "step_up") {
    checkIn = <StepUpCard record={record} />;
  } else if (record !== undefined) {
    checkIn = (
      <div className="flex flex-col gap-3">
        {record.reviewed !== undefined ? (
          <Card data-testid="demo-reviewed">
            <CardHeader>
              <CardTitle className="flex items-center gap-3">
                <RecordStamp state={record.state} />
                Faculty review: marked {record.reviewed}
              </CardTitle>
              <CardDescription>
                This settles the check-in. The original decision below stays as evidence.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : null}
        <OutcomeScreen
          outcome={{
            kind: "success",
            courseCode: course.code,
            venueName: course.venueName,
            checkedInAt: record.at,
            decision: record.decision,
          }}
          onRetry={rewind}
        />
        <Button
          variant="outline"
          className="self-center"
          data-testid="demo-rewind"
          onClick={rewind}
        >
          Rewind and try another scenario
        </Button>
      </div>
    );
  } else if (attempt?.kind === "replayed") {
    checkIn = (
      <OutcomeScreen
        outcome={{ kind: "failure", verdict: "replayed", reasonCodes: attempt.reasonCodes }}
        onRetry={rewind}
      />
    );
  } else {
    checkIn = (
      <Card>
        <CardHeader>
          <CardTitle>
            {course.code} · {course.title}
          </CardTitle>
          <CardDescription>
            Live in {course.venueName} since {formatInstitutionDateTime(session.startedAt)}. In the
            real app you scan the rotating QR on the projector.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              dispatch({ type: "checkIn", studentId: DEMO_SELF_ID, scenario, now: Date.now() });
            }}
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">What is happening when you scan?</legend>
              {CHECK_IN_SCENARIOS.map((option) => (
                <label
                  key={option.id}
                  className="has-[:checked]:border-primary has-[:checked]:bg-primary/5 flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                >
                  <input
                    type="radio"
                    name="scenario"
                    value={option.id}
                    data-testid={`demo-scenario-${option.id}`}
                    checked={scenario === option.id}
                    onChange={() => setScenario(option.id)}
                    className="mt-1"
                  />
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">{option.label}</span>
                    <span className="text-muted-foreground text-xs">{option.detail}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button type="submit" className="self-start" data-testid="demo-scan">
              <ScanLine className="size-4" aria-hidden="true" />
              Scan the code
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={`Student · ${me?.name ?? ""}`}
        title="Check in"
        description="Every scenario below runs through the same risk engine as the real app."
      />
      {checkIn}
      <section className="flex flex-col gap-3" aria-labelledby="demo-attendance-heading">
        <h2 id="demo-attendance-heading" className="text-lg font-semibold">
          My attendance
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {state.courses.map((entry) => {
            const summary = courseSummary(state, DEMO_SELF_ID, entry.id);
            const low = summary.totalHeld > 0 && summary.percentage < 75;
            return (
              <Card key={entry.id} data-testid={`demo-summary-${entry.code}`}>
                <CardHeader>
                  <CardDescription>
                    {entry.code} · {entry.title}
                  </CardDescription>
                  <CardTitle className="flex items-center gap-2 text-2xl">
                    {summary.percentage}%
                    {low ? <Badge variant="destructive">Below 75%</Badge> : null}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground text-xs">
                  {summary.verifiedCount} of {summary.totalHeld} classes ·{" "}
                  {summary.mustAttend > 0
                    ? `attend the next ${summary.mustAttend} to reach 75%`
                    : `can miss ${summary.canMiss} and stay above 75%`}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
