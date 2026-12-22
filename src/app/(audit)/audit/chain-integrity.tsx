"use client";

import { api } from "../../../../convex/_generated/api";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Loader2, ShieldCheck } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const MAX_CHAIN_WINDOWS = 8;

type ChainWindow = FunctionReturnType<typeof api.ledger.verifyChain>;
type ChainStatus =
  | { state: "valid"; count: number }
  | { state: "truncated"; count: number }
  | { state: "broken"; brokenAtSeq: number }
  | { state: "error" };

type FetchChainPage = (args: {
  actorToken: string;
  limit: number;
  fromSeq?: number;
}) => Promise<ChainWindow>;

/**
 * Walks a whole chain through its windowed verify query until it ends or
 * breaks. Hitting the walk cap is a distinct "truncated" verdict: only a
 * chain that actually reached its end may report as valid.
 */
async function walkChain(fetchPage: FetchChainPage, actorToken: string): Promise<ChainStatus> {
  let cursorSeq: number | undefined;
  let verifiedCount = 0;
  try {
    for (let window = 0; window < MAX_CHAIN_WINDOWS; window += 1) {
      const result = await fetchPage({
        actorToken,
        limit: 500,
        ...(cursorSeq !== undefined ? { fromSeq: cursorSeq } : {}),
      });
      if (!result.valid) {
        return { state: "broken", brokenAtSeq: result.brokenAtSeq ?? -1 };
      }
      verifiedCount += result.count;
      if (!("nextCursor" in result) || result.nextCursor === undefined) {
        return { state: "valid", count: verifiedCount };
      }
      cursorSeq = result.nextCursor;
    }
    return { state: "truncated", count: verifiedCount };
  } catch {
    return { state: "error" };
  }
}

function ChainStatusBadge({
  status,
  testId,
  label,
  noun,
}: {
  status: ChainStatus | null;
  testId: string;
  label: string;
  noun: string;
}) {
  if (status === null) return null;
  if (status.state === "valid") {
    return (
      <Badge
        data-testid={testId}
        className="border-verdict-accept/35 bg-verdict-accept/10 text-verdict-accept"
      >
        {label} valid · {status.count} {noun}
      </Badge>
    );
  }
  if (status.state === "truncated") {
    return (
      <Badge
        data-testid={testId}
        className="border-amber-500/40 bg-amber-500/10 whitespace-normal text-amber-600 dark:text-amber-400"
      >
        {label} partially verified · first {status.count} {noun} valid, walk limit reached
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" data-testid={testId}>
      {status.state === "broken"
        ? `${label} broken at seq ${status.brokenAtSeq}`
        : "Verification failed"}
    </Badge>
  );
}

function ChainCheck({
  title,
  description,
  verify,
  buttonTestId,
  ...badge
}: {
  title: string;
  description: ReactNode;
  verify: () => Promise<ChainStatus>;
  buttonTestId: string;
  testId: string;
  label: string;
  noun: string;
}) {
  const [verifying, setVerifying] = useState(false);
  const [status, setStatus] = useState<ChainStatus | null>(null);

  async function run() {
    setVerifying(true);
    setStatus(await verify());
    setVerifying(false);
  }

  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border p-4">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-muted-foreground text-xs leading-relaxed">{description}</p>
      <Button
        variant="outline"
        size="sm"
        data-testid={buttonTestId}
        onClick={() => void run()}
        disabled={verifying}
      >
        {verifying ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
        Verify {badge.noun}
      </Button>
      <ChainStatusBadge status={status} {...badge} />
    </div>
  );
}

/** Verifies the two hash chains on demand and shows each verdict. Needs an admin or auditor token. */
export function ChainIntegrity({ actorToken }: { actorToken: string }) {
  const convex = useConvex();
  return (
    <section className="grid gap-3 sm:grid-cols-2" aria-label="Chain integrity">
      <ChainCheck
        title="Ledger events"
        description="Administrative, security and session events, in one hash chain."
        verify={() => walkChain((args) => convex.query(api.ledger.verifyChain, args), actorToken)}
        buttonTestId="verify-chain"
        testId="chain-status"
        label="Ledger chain"
        noun="ledger events"
      />
      <ChainCheck
        title="Attendance records"
        description="Every check-in decision (verified, flagged, corrected…), kept in a separate chain — so its count differs from the ledger's."
        verify={() =>
          walkChain((args) => convex.query(api.ledger.verifyAttendanceChain, args), actorToken)
        }
        buttonTestId="verify-attendance-chain"
        testId="attendance-chain-status"
        label="Attendance chain"
        noun="attendance records"
      />
    </section>
  );
}
