"use client";

import { Play, Square, Users } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";

import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatReasonCode } from "@/lib/analytics/labels";
import {
  activeSession,
  recordFor,
  type DemoCourse,
  type DemoSession,
  type DemoStudent,
} from "@/lib/demo/state";
import { formatInstitutionDateTime, formatInstitutionTime } from "@/lib/format/datetime";
import { SESSION_CHALLENGE_ROTATION_HINT_MS } from "@/lib/session-challenge";

import { useDemo } from "../demo-provider";
import { RecordStamp } from "../record-stamp";

const ROTATE_SECONDS = SESSION_CHALLENGE_ROTATION_HINT_MS / 1000;
const MIN_REASON = 10;

/** A real QR of a demo-only payload, rotating on the real cadence. */
function RotatingQr({ session, course }: { session: DemoSession; course: DemoCourse }) {
  const [tick, setTick] = useState(0);
  const [qr, setQr] = useState<string | null>(null);
  const rotation = Math.floor(tick / ROTATE_SECONDS);
  const secondsLeft = ROTATE_SECONDS - (tick % ROTATE_SECONDS);

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void import("qrcode").then((qrcode) =>
      qrcode
        .toDataURL(`sannidhi-demo:${session.id}:${rotation}`, { margin: 1, width: 240 })
        .then((url) => {
          if (!cancelled) setQr(url);
        }),
    );
    return () => {
      cancelled = true;
    };
  }, [session.id, rotation]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex size-60 items-center justify-center rounded-lg border bg-white p-2">
        {qr !== null ? (
          <Image
            src={qr}
            alt={`Demo check-in code for ${course.code}`}
            width={240}
            height={240}
            unoptimized
            data-testid="demo-qr"
          />
        ) : null}
      </div>
      <p className="text-muted-foreground font-mono text-xs" aria-live="off">
        Code #{rotation + 1} · new code in {secondsLeft}s
      </p>
    </div>
  );
}

function ManualVerify({ session, student }: { session: DemoSession; student: DemoStudent }) {
  const { dispatch } = useDemo();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) {
    return (
      <Button
        size="sm"
        variant="outline"
        data-testid={`demo-manual-${student.id}`}
        onClick={() => setOpen(true)}
      >
        Mark present
      </Button>
    );
  }
  const ready = reason.trim().length >= MIN_REASON;
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        dispatch({
          type: "manualVerify",
          sessionId: session.id,
          studentId: student.id,
          reason,
          now: Date.now(),
        });
        setOpen(false);
      }}
    >
      <Input
        aria-label={`Reason for marking ${student.name} present`}
        placeholder="Reason, at least 10 characters"
        maxLength={1000}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        data-testid="demo-manual-reason"
        autoFocus
      />
      <Button size="sm" type="submit" disabled={!ready} data-testid="demo-manual-submit">
        Confirm
      </Button>
    </form>
  );
}

export default function DemoFacultyPage() {
  const { state, dispatch } = useDemo();
  const session = activeSession(state);
  const course =
    session !== undefined ? state.courses.find((c) => c.id === session.courseId) : undefined;
  const closed = state.sessions
    .filter((entry) => entry.status === "closed")
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 5);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Faculty · Dr. Kavya Rao"
        title="Class sessions"
        description="Students scan the rotating code; the board shows each decision and its reasons as it lands."
      />

      {session !== undefined && course !== undefined ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                {course.code} · {course.title}
              </CardTitle>
              <CardDescription>
                Live in {course.venueName} since {formatInstitutionDateTime(session.startedAt)}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-6 md:flex-row">
              <RotatingQr session={session} course={course} />
              <div className="flex flex-col gap-3 text-sm">
                <p className="text-muted-foreground max-w-sm">
                  The code is single-use and changes every {ROTATE_SECONDS} seconds, so a photo sent
                  to a friend outside goes stale fast.
                </p>
                <Button
                  variant="outline"
                  data-testid="demo-simulate"
                  onClick={() =>
                    dispatch({ type: "simulateClass", sessionId: session.id, now: Date.now() })
                  }
                >
                  <Users className="size-4" aria-hidden="true" />
                  Simulate classmates checking in
                </Button>
                <Button
                  variant="destructive"
                  data-testid="demo-close-session"
                  onClick={() =>
                    dispatch({ type: "closeSession", sessionId: session.id, now: Date.now() })
                  }
                >
                  <Square className="size-4" aria-hidden="true" />
                  Close session
                </Button>
              </div>
            </CardContent>
          </Card>

          <section className="flex flex-col gap-3" aria-labelledby="demo-board-heading">
            <h2 id="demo-board-heading" className="text-lg font-semibold">
              Live board
            </h2>
            <div className="relative overflow-x-auto rounded-xl border">
              <table className="w-full text-sm" data-testid="demo-board">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th className="px-4 py-2 font-medium">Student</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Reasons</th>
                    <th className="px-4 py-2 font-medium">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state.students.map((student) => {
                    const record = recordFor(state, session.id, student.id);
                    return (
                      <tr
                        key={student.id}
                        className="border-t"
                        data-testid={`demo-board-row-${student.id}`}
                      >
                        <td className="px-4 py-2">
                          <div className="font-medium">{student.name}</div>
                          <div className="text-muted-foreground font-mono text-xs">
                            {student.usn}
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          {record !== undefined ? (
                            <span className="flex flex-col items-start gap-1">
                              <RecordStamp state={record.state} />
                              <span className="text-muted-foreground text-xs">
                                {formatInstitutionTime(record.at)}
                              </span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Not yet</span>
                          )}
                        </td>
                        <td className="cell-wrap text-muted-foreground px-4 py-2 text-xs">
                          {record?.decision.reasonCodes.map(formatReasonCode).join(", ") || "—"}
                        </td>
                        <td className="px-4 py-2 text-right">
                          {record?.state !== "verified" && record?.state !== "corrected" ? (
                            <ManualVerify session={session} student={student} />
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <section className="flex flex-col gap-3" aria-labelledby="demo-today-heading">
          <h2 id="demo-today-heading" className="text-lg font-semibold">
            Start a class
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {state.courses.map((entry) => (
              <Card key={entry.id}>
                <CardHeader>
                  <CardTitle>{entry.code}</CardTitle>
                  <CardDescription>
                    {entry.title} · {entry.venueName}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    data-testid={`demo-start-${entry.code}`}
                    onClick={() =>
                      dispatch({ type: "startSession", courseId: entry.id, now: Date.now() })
                    }
                  >
                    <Play className="size-4" aria-hidden="true" />
                    Start session
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="demo-past-heading">
        <h2 id="demo-past-heading" className="text-lg font-semibold">
          Recent sessions
        </h2>
        <ul className="divide-y rounded-xl border text-sm">
          {closed.map((entry) => {
            const entryCourse = state.courses.find((c) => c.id === entry.courseId);
            const present = state.students.filter((student) => {
              const record = recordFor(state, entry.id, student.id);
              return record?.state === "verified" || record?.state === "corrected";
            }).length;
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <span>
                  <span className="font-medium">{entryCourse?.code}</span>{" "}
                  <span className="text-muted-foreground">
                    {formatInstitutionDateTime(entry.startedAt)}
                  </span>
                </span>
                <span className="text-muted-foreground">
                  {present} of {state.students.length} present
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
