"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/client/post-json";

type AdminAction = "suspend" | "revoke" | "activate";

const ACTION_LABEL: Record<AdminAction, string> = {
  activate: "Reactivate",
  suspend: "Suspend",
  revoke: "Revoke",
};

const CHECK_IN_EFFECT =
  "The student cannot check in until they have an active device. Sign-in still works.";

const CONFIRM_EFFECT: Record<Exclude<AdminAction, "activate">, string> = {
  suspend: `${CHECK_IN_EFFECT} You can reactivate it later.`,
  revoke: `${CHECK_IN_EFFECT} You cannot undo this.`,
};

/** One admin device action; suspend and revoke ask for a second click to confirm. */
export function DeviceActionButton({
  action,
  deviceId,
  label,
}: {
  action: AdminAction;
  deviceId: string;
  label?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true);
    setError(null);
    try {
      await postJson("/api/admin/devices", { action, deviceId });
      setConfirming(false);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Action failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      {action !== "activate" && confirming ? (
        <>
          <span className="cell-wrap max-w-xs text-xs">{CONFIRM_EFFECT[action]}</span>
          <Button variant="destructive" size="xs" disabled={pending} onClick={run}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            Confirm {action}
          </Button>
          <Button variant="ghost" size="xs" disabled={pending} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      ) : (
        <Button
          variant={action === "revoke" ? "destructive" : "outline"}
          size="xs"
          disabled={pending}
          onClick={action !== "activate" ? () => setConfirming(true) : run}
        >
          {pending ? <Loader2 className="animate-spin" /> : null}
          {label ?? ACTION_LABEL[action]}
        </Button>
      )}
      {error ? <span className="text-destructive text-xs">{error}</span> : null}
    </span>
  );
}

export function ReplacementDecisionButtons({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "approve" | "reject") {
    setPending(decision);
    setError(null);
    try {
      await postJson("/api/admin/devices/replacement", { requestId, decision });
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Decision failed");
    } finally {
      setPending(null);
    }
  }

  return (
    <span className="flex items-center gap-2">
      <Button size="xs" disabled={pending !== null} onClick={() => decide("approve")}>
        {pending === "approve" ? <Loader2 className="animate-spin" /> : null}
        Approve
      </Button>
      <Button
        variant="outline"
        size="xs"
        disabled={pending !== null}
        onClick={() => decide("reject")}
      >
        {pending === "reject" ? <Loader2 className="animate-spin" /> : null}
        Reject
      </Button>
      {error ? <span className="text-destructive text-xs">{error}</span> : null}
    </span>
  );
}
