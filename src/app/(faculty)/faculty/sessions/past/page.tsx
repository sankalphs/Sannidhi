import { History } from "lucide-react";
import Link from "next/link";

import { api } from "../../../../../../convex/_generated/api";
import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { buttonVariants } from "@/components/ui/button";
import { mintActorToken } from "@/lib/auth/actor-token";
import { getActiveSession } from "@/lib/auth/server";
import { getConvexClient } from "@/lib/convex/server-client";
import { formatInstitutionDate, formatInstitutionTime } from "@/lib/format/datetime";

export const dynamic = "force-dynamic";

/** Closed sessions of the signed-in faculty member; each opens its board. `?before=` pages back. */
export default async function PastSessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const session = await getActiveSession();
  if (session === null) {
    return (
      <EmptyState
        icon={History}
        title="Sign in required"
        description="Sign in with your passkey to see your past class sessions."
      />
    );
  }

  const { before } = await searchParams;
  const cursor = typeof before === "string" && before !== "" ? before : undefined;
  const header = (
    <PageHeader
      eyebrow="Faculty panel"
      title="Past sessions"
      description="Your closed class sessions, newest first. Open one to see its attendance."
      actions={
        <Link
          href="/faculty/sessions"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Today&apos;s sessions
        </Link>
      }
    />
  );

  let result;
  try {
    const actorToken = await mintActorToken({
      userId: session.userId,
      role: session.role,
      ...(session.sid !== undefined ? { sid: session.sid } : {}),
    });
    result = await getConvexClient().query(api.classSessions.listMyPastSessions, {
      actorToken,
      cursor,
    });
  } catch (cause) {
    console.error("[faculty-past-sessions] query failed", cause);
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          icon={History}
          title="Could not load your past sessions"
          description="Something went wrong. Open this page again from Class sessions."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      {result.rows.length === 0 ? (
        <EmptyState
          icon={History}
          title="No past sessions"
          description="Sessions appear here after you close them."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground text-left text-xs tracking-wide uppercase">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Course</th>
                <th className="px-4 py-2 font-medium">Section</th>
                <th className="px-4 py-2 font-medium">Venue</th>
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-4 py-2 text-right font-medium">Attendance</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {result.rows.map((row) => (
                <tr key={row.sessionId} data-testid="past-session-row">
                  <td className="px-4 py-2">{formatInstitutionDate(row.startedAt)}</td>
                  <td className="cell-wrap px-4 py-2">
                    <span className="font-mono text-xs">{row.courseCode}</span> {row.courseTitle}
                    {row.kind === "guest" ? (
                      <span className="text-muted-foreground"> (guest)</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2">{row.sectionName}</td>
                  <td className="px-4 py-2">{row.venueName}</td>
                  <td className="px-4 py-2">
                    {formatInstitutionTime(row.startedAt)}
                    {row.closedAt !== null ? ` – ${formatInstitutionTime(row.closedAt)}` : ""}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Link
                      href={`/faculty/sessions/${row.sessionId}`}
                      aria-label={`Open ${row.courseCode} ${row.sectionName}, ${formatInstitutionDate(row.startedAt)}`}
                      className="text-primary font-medium underline-offset-4 hover:underline"
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Past session pages" className="flex items-center justify-end gap-3">
        {cursor !== undefined ? (
          <Link
            href="/faculty/sessions/past"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Newest
          </Link>
        ) : null}
        {result.nextCursor !== null ? (
          <Link
            href={`/faculty/sessions/past?before=${encodeURIComponent(result.nextCursor)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Older sessions
          </Link>
        ) : null}
      </nav>
    </div>
  );
}
