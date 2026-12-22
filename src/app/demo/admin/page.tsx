"use client";

import { Inbox } from "lucide-react";

import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatReasonCode } from "@/lib/analytics/labels";
import { demoPolicy, overallSummary, reviewQueue } from "@/lib/demo/state";
import { formatInstitutionDateTime } from "@/lib/format/datetime";

import { useDemo } from "../demo-provider";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

export default function DemoAdminPage() {
  const { state, dispatch } = useDemo();
  const queue = reviewQueue(state);
  const policy = demoPolicy(state);
  const summaries = state.students.map((student) => ({
    student,
    summary: overallSummary(state, student.id),
  }));
  const held = state.sessions.filter((session) => session.status === "closed").length;
  const average =
    summaries.length > 0
      ? Math.round(
          summaries.reduce((total, entry) => total + entry.summary.percentage, 0) /
            summaries.length,
        )
      : 0;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Admin · Ananya Iyer"
        title="Institution overview"
        description="Nothing acts on a student automatically: flagged attempts wait here for a person."
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Students" value={state.students.length} />
        <Stat label="Classes held" value={held} />
        <Stat label="Average attendance" value={`${average}%`} />
        <Stat label="Waiting for review" value={queue.length} />
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="demo-review-heading">
        <h2 id="demo-review-heading" className="text-lg font-semibold">
          Review inbox
        </h2>
        {queue.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="Nothing to review"
            description="Flagged check-ins land here with the evidence behind them."
          />
        ) : (
          <ul className="flex flex-col gap-3" data-testid="demo-review-list">
            {queue.map(({ record, student, course, session }) => (
              <li key={record.id}>
                <Card data-testid={`demo-review-${record.id}`}>
                  <CardHeader>
                    <CardTitle className="text-base">
                      {student.name} · {course.code}
                    </CardTitle>
                    <CardDescription>
                      Class of {formatInstitutionDateTime(session.startedAt)}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <ul className="flex flex-wrap gap-2">
                      {record.decision.reasonCodes.map((code) => (
                        <li key={code}>
                          <Badge variant="secondary">{formatReasonCode(code)}</Badge>
                        </li>
                      ))}
                    </ul>
                    <ul className="text-muted-foreground flex flex-col gap-1 font-mono text-xs">
                      {record.decision.evidence.signals.map((signal) => (
                        <li key={`${signal.category}:${signal.source}`} className="cell-wrap">
                          {signal.category} · {signal.source} · {signal.status}
                          {signal.detail !== undefined ? ` · ${signal.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        data-testid="demo-review-present"
                        onClick={() =>
                          dispatch({
                            type: "review",
                            recordId: record.id,
                            verdict: "present",
                            now: Date.now(),
                          })
                        }
                      >
                        Mark present
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="demo-review-absent"
                        onClick={() =>
                          dispatch({
                            type: "review",
                            recordId: record.id,
                            verdict: "absent",
                            now: Date.now(),
                          })
                        }
                      >
                        Confirm absent
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="demo-policy-heading">
        <h2 id="demo-policy-heading" className="text-lg font-semibold">
          Risk policy
        </h2>
        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                data-testid="demo-policy-weak-device"
                checked={policy.stepUpOnWeakDevice}
                onChange={(event) =>
                  dispatch({
                    type: "setPolicy",
                    settings: { stepUpOnWeakDevice: event.target.checked },
                  })
                }
              />
              <span>
                <span className="font-medium">Step up on untrusted devices</span>
                <span className="text-muted-foreground block text-xs">
                  A new phone must pass a camera check before the check-in counts.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                data-testid="demo-policy-strict-presence"
                checked={policy.strictPresence}
                onChange={(event) =>
                  dispatch({
                    type: "setPolicy",
                    settings: { strictPresence: event.target.checked },
                  })
                }
              />
              <span>
                <span className="font-medium">Strict presence</span>
                <span className="text-muted-foreground block text-xs">
                  A location mismatch goes straight to review instead of a step-up.
                </span>
              </span>
            </label>
            <p className="text-muted-foreground font-mono text-xs">Policy {policy.stamp}</p>
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="demo-trajectory-heading">
        <h2 id="demo-trajectory-heading" className="text-lg font-semibold">
          Attendance by student
        </h2>
        <div className="relative overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Student</th>
                <th className="px-4 py-2 font-medium">Attendance</th>
                <th className="px-4 py-2 font-medium">Outlook</th>
              </tr>
            </thead>
            <tbody>
              {summaries.map(({ student, summary }) => (
                <tr key={student.id} className="border-t">
                  <td className="px-4 py-2 font-medium">{student.name}</td>
                  <td className="px-4 py-2">
                    <span className="flex items-center gap-2">
                      {summary.percentage}%
                      {summary.percentage < 75 ? (
                        <Badge variant="destructive">Below 75%</Badge>
                      ) : null}
                    </span>
                  </td>
                  <td className="text-muted-foreground px-4 py-2 text-xs">
                    {summary.mustAttend > 0
                      ? `Must attend the next ${summary.mustAttend}`
                      : `Can miss ${summary.canMiss}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
