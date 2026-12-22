"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { formatInstitutionDate } from "@/lib/format/datetime";

type Passkey = {
  credentialId: string;
  label: string | null;
  createdAt: number;
  lastUsedAt: number | null;
};
type PasskeyList = { passkeys: Passkey[]; canSignInWithPassword: boolean };

/** What revoking does, including the lock-out when it is the person's only way in. */
function consequence({ passkeys, canSignInWithPassword }: PasskeyList, name: string): string {
  const effect = "It stops working and its sessions are signed out. You cannot undo this.";
  if (passkeys.length > 1) return `${effect} ${name} can still use their other passkeys.`;
  if (canSignInWithPassword) return `${effect} ${name} can still sign in with their password.`;
  return `${effect} It is the only way ${name} can sign in, and an active account cannot get a new invite. To block access for now, suspend the account instead.`;
}

/** Lists one person's passkeys on demand and revokes a single one, for a lost or stolen phone. */
export function PasskeyManager({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const [list, setList] = useState<PasskeyList | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function request(method: "GET" | "DELETE", credentialId?: string) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/users/passkeys?userId=${encodeURIComponent(userId)}`,
        method === "GET"
          ? undefined
          : {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ credentialId }),
            },
      );
      const data = (await response.json().catch(() => ({}))) as PasskeyList & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Request failed");
      setList({ passkeys: data.passkeys, canSignInWithPassword: data.canSignInWithPassword });
      setConfirming(null);
      if (method === "DELETE") router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed");
    } finally {
      setPending(false);
    }
  }

  const failure = error ? (
    <span role="alert" className="text-destructive text-xs">
      {error}
    </span>
  ) : null;

  if (list === null) {
    return (
      <>
        <Button
          variant="outline"
          size="xs"
          aria-label={`Passkeys for ${name}`}
          disabled={pending}
          onClick={() => void request("GET")}
        >
          {pending ? <Loader2 className="animate-spin" /> : null}
          Passkeys
        </Button>
        {failure}
      </>
    );
  }

  return (
    <div
      role="group"
      aria-label={`Passkeys for ${name}`}
      className="flex w-full flex-col items-end gap-2 text-xs"
    >
      {list.passkeys.length === 0 ? <span>No passkeys.</span> : null}
      {list.passkeys.map((passkey) => (
        <div
          key={passkey.credentialId}
          className="flex flex-wrap items-center justify-end gap-2 text-right"
        >
          <span>
            {passkey.label ?? "Passkey"} · added {formatInstitutionDate(passkey.createdAt)} ·{" "}
            {passkey.lastUsedAt === null
              ? "not used since"
              : `last used ${formatInstitutionDate(passkey.lastUsedAt)}`}
          </span>
          {confirming === passkey.credentialId ? (
            <>
              <span className="cell-wrap max-w-xs">{consequence(list, name)}</span>
              <Button
                variant="destructive"
                size="xs"
                disabled={pending}
                onClick={() => void request("DELETE", passkey.credentialId)}
              >
                {pending ? <Loader2 className="animate-spin" /> : null}
                Confirm revoke
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={pending}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="xs"
              disabled={pending}
              onClick={() => setConfirming(passkey.credentialId)}
            >
              Revoke
            </Button>
          )}
        </div>
      ))}
      <Button variant="ghost" size="xs" disabled={pending} onClick={() => setList(null)}>
        Close
      </Button>
      {failure}
    </div>
  );
}
