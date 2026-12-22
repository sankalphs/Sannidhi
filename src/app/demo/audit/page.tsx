"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { verifyDemoLedger } from "@/lib/demo/ledger";
import { tamperTarget, type DemoLedgerEvent } from "@/lib/demo/state";
import { cn } from "@/lib/utils";

import { useDemo } from "../demo-provider";

const SHOWN_EVENTS = 25;

type Verdict =
  { status: "intact"; count: number } | { status: "broken"; seq: number } | { status: "pending" };

export default function DemoAuditPage() {
  const { state, dispatch } = useDemo();
  // A verdict holds the ledger it checked. Any later change (new event, seal, tamper,
  // Reset) makes a new ledger array, which hides the stale verdict.
  const [checked, setChecked] = useState<{ ledger: DemoLedgerEvent[]; verdict: Verdict } | null>(
    null,
  );
  const verdict = checked?.ledger === state.ledger ? checked.verdict : null;
  const [checking, setChecking] = useState(false);
  const names = new Map(state.students.map((student) => [student.id, student.name]));
  const recent = [...state.ledger].reverse().slice(0, SHOWN_EVENTS);
  const target = tamperTarget(state);

  async function verify() {
    setChecking(true);
    try {
      const ledger = state.ledger;
      const result = await verifyDemoLedger(ledger);
      const next: Verdict =
        "pending" in result
          ? { status: "pending" }
          : result.valid
            ? { status: "intact", count: result.count }
            : { status: "broken", seq: result.brokenAtSeq };
      setChecked({ ledger, verdict: next });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Auditor · Rohan Gupta"
        title="Event ledger"
        description="Every state change is appended once and hash-chained to the event before it. Editing any past event breaks the chain from that point."
      />

      <Card>
        <CardHeader>
          <CardTitle>Chain verification</CardTitle>
          <CardDescription>
            Uses the same hash and chain walker as the real ledger, over {state.ledger.length}{" "}
            events.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void verify()} disabled={checking} data-testid="demo-verify">
              <ShieldCheck className="size-4" aria-hidden="true" />
              Verify chain
            </Button>
            <Button
              variant="outline"
              disabled={target === undefined}
              data-testid="demo-tamper"
              onClick={() => {
                if (target === undefined) return;
                dispatch({ type: "tamper", seq: target.seq });
              }}
            >
              <ShieldAlert className="size-4" aria-hidden="true" />
              Edit event #{target?.seq ?? "—"} (simulate tampering)
            </Button>
          </div>
          <div aria-live="polite" data-testid="demo-verdict">
            {verdict?.status === "intact" ? (
              <p className="text-verdict-accept text-sm font-medium">
                Chain intact: {verdict.count} events verified.
              </p>
            ) : verdict?.status === "broken" ? (
              <p className="text-verdict-reject text-sm font-medium">
                Chain broken at event #{verdict.seq}. That event no longer matches its hash.
              </p>
            ) : verdict?.status === "pending" ? (
              <p className="text-muted-foreground text-sm">
                New events are still being sealed. Try again in a moment.
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="demo-ledger-heading">
        <h2 id="demo-ledger-heading" className="text-lg font-semibold">
          Latest {Math.min(SHOWN_EVENTS, state.ledger.length)} events
        </h2>
        {/* Focusable so keyboard users can scroll the table on narrow screens. */}
        <div
          className="focus-visible:ring-ring relative overflow-x-auto rounded-xl border focus-visible:ring-2 focus-visible:outline-hidden"
          tabIndex={0}
          role="region"
          aria-labelledby="demo-ledger-heading"
        >
          <table className="w-full text-sm" data-testid="demo-ledger">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">#</th>
                <th className="px-4 py-2 font-medium">Event</th>
                <th className="px-4 py-2 font-medium">Subject</th>
                <th className="px-4 py-2 font-medium">Outcome</th>
                <th className="px-4 py-2 font-medium">Hash</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((event) => (
                <tr
                  key={event.seq}
                  className={cn(
                    "border-t",
                    verdict?.status === "broken" &&
                      verdict.seq === event.seq &&
                      "bg-destructive/10",
                  )}
                >
                  <td className="px-4 py-2 font-mono text-xs">{event.seq}</td>
                  <td className="px-4 py-2 font-mono text-xs">{event.type}</td>
                  <td className="px-4 py-2">
                    {event.subjectUserId !== undefined
                      ? (names.get(event.subjectUserId) ?? event.subjectUserId)
                      : "—"}
                  </td>
                  <td className="px-4 py-2">
                    {typeof event.payload.outcome === "string" ? event.payload.outcome : "—"}
                  </td>
                  <td className="text-muted-foreground px-4 py-2 font-mono text-xs">
                    {event.eventHash !== undefined
                      ? `${event.eventHash.slice(0, 12)}…`
                      : "sealing…"}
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
