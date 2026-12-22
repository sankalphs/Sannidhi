import { ScrollText } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { buttonVariants } from "@/components/ui/button";
import { mintActorToken } from "@/lib/auth/actor-token";
import { getActiveSession } from "@/lib/auth/server";

import { ChainIntegrity } from "./chain-integrity";

export const dynamic = "force-dynamic";

export default async function AuditPage() {
  const session = await getActiveSession();
  const actorToken =
    session === null
      ? null
      : await mintActorToken({
          userId: session.userId,
          role: session.role,
          ...(session.sid !== undefined ? { sid: session.sid } : {}),
        });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Auditor panel"
        title="Audit dashboard"
        description="Read-only visibility into system events."
      />
      {actorToken !== null ? <ChainIntegrity actorToken={actorToken} /> : null}
      <EmptyState
        icon={ScrollText}
        title="Event ledger"
        description="Every attendance decision and administrative action is recorded in an append-only, tamper-evident ledger. Open it to browse events and check that nothing has been altered."
        action={
          <Link href="/audit/events" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Open the ledger
          </Link>
        }
      />
    </div>
  );
}
