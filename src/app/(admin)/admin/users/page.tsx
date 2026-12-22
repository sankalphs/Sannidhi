import { api } from "../../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Users } from "lucide-react";
import { headers } from "next/headers";

import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { mintActorToken } from "@/lib/auth/actor-token";
import { getActiveSession } from "@/lib/auth/server";
import { getConvexClient } from "@/lib/convex/server-client";
import { formatInstitutionDate } from "@/lib/format/datetime";

import { CopyLinkButton } from "./copy-link-button";
import { DepartmentPicker } from "./department-picker";
import { DirectoryFilters, DirectoryPager, parseDirectoryFilter } from "./directory-filters";
import { ImportPanel } from "./import-panel";
import { PasskeyManager } from "./passkey-manager";
import { RevokeButton } from "./revoke-button";
import { UserActions } from "./user-actions";

type UserRow = FunctionReturnType<typeof api.users.searchDirectory>["rows"][number];

type InviteRow = FunctionReturnType<typeof api.invites.listInvites>[number];

function formatRole(role: string): string {
  return role.replace("_", " ");
}

/** Origin for invite links: the configured public URL, else the host this request came in on. */
async function appOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
  const proto =
    requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

function UserStatusBadge({ status }: { status: UserRow["status"] }) {
  if (status === "invited") return <Badge variant="secondary">invited</Badge>;
  if (status === "suspended") return <Badge variant="destructive">suspended</Badge>;
  return <Badge>active</Badge>;
}

function InviteStatusBadge({ status }: { status: InviteRow["status"] }) {
  if (status === "pending") return <Badge variant="secondary">pending</Badge>;
  if (status === "accepted") return <Badge>accepted</Badge>;
  if (status === "expired") return <Badge variant="outline">expired</Badge>;
  return <Badge variant="destructive">revoked</Badge>;
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getActiveSession();
  if (session === null || session.role !== "admin") {
    return (
      <EmptyState
        icon={Users}
        title="Administrator access required"
        description="User management is restricted to administrators."
      />
    );
  }

  const client = getConvexClient();
  const actorToken = await mintActorToken({
    userId: session.userId,
    role: session.role,
    ...(session.sid !== undefined ? { sid: session.sid } : {}),
  });
  const institution = await client.query(api.users.getMyInstitution, { actorToken });

  if (institution === null) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow="Admin" title="Users" description="People, roles, and enrollments." />
        <EmptyState
          icon={Users}
          title="No institution linked"
          description="Your account is not linked to an institution. Ask your Sannidhi operator to run institution setup."
        />
      </div>
    );
  }

  const filter = parseDirectoryFilter(await searchParams);
  const [directory, invites, departments] = await Promise.all([
    client.query(api.users.searchDirectory, {
      actorToken,
      search: filter.q,
      role: filter.role,
      status: filter.status,
      page: filter.page,
    }),
    client.query(api.invites.listInvites, { actorToken }),
    client.query(api.departments.listDepartments, { actorToken }),
  ]);

  const appUrl = await appOrigin();
  const pendingInvites = invites.filter((invite) => invite.status === "pending");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Admin"
        title="Users"
        description={`People, roles, and enrollments at ${institution.name}.`}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Directory ({directory.totalCount})</h2>
        <DirectoryFilters filter={filter} />
        {directory.matchCount !== directory.totalCount ? (
          <p className="text-muted-foreground text-sm" role="status">
            {directory.matchCount === 0
              ? "Nobody matches this search."
              : `${directory.matchCount} of ${directory.totalCount} people match.`}
          </p>
        ) : null}
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground text-left text-xs tracking-wide uppercase">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {directory.rows.map((user) => (
                <tr key={user._id}>
                  <td className="cell-wrap px-4 py-2 font-medium">{user.name}</td>
                  <td className="text-muted-foreground cell-wrap px-4 py-2 font-mono text-xs">
                    {user.email}
                  </td>
                  <td className="px-4 py-2">{formatRole(user.role)}</td>
                  <td className="px-4 py-2">
                    <UserStatusBadge status={user.status} />
                  </td>
                  <td className="px-4 py-2">
                    <span className="flex flex-wrap items-center justify-end gap-2">
                      {user.status === "invited" ? (
                        <CopyLinkButton email={user.email} appUrl={appUrl} />
                      ) : null}
                      {user.role === "department_authority" ? (
                        <DepartmentPicker
                          userId={user._id}
                          name={user.name}
                          departments={departments}
                          assigned={user.departmentIds ?? []}
                        />
                      ) : null}
                      {user._id !== session.userId && user.status !== "invited" ? (
                        <PasskeyManager userId={user._id} name={user.name} />
                      ) : null}
                      <UserActions
                        userId={user._id}
                        name={user.name}
                        role={user.role}
                        status={user.status}
                        isSelf={user._id === session.userId}
                      />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <DirectoryPager filter={filter} page={directory.page} pageCount={directory.pageCount} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Pending invites ({pendingInvites.length})</h2>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground text-left text-xs tracking-wide uppercase">
              <tr>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Expires</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {pendingInvites.map((invite) => (
                <tr key={invite.inviteId}>
                  <td className="cell-wrap px-4 py-2 font-mono text-xs">{invite.email}</td>
                  <td className="px-4 py-2">{formatRole(invite.role)}</td>
                  <td className="px-4 py-2">
                    <InviteStatusBadge status={invite.status} />
                  </td>
                  <td className="text-muted-foreground px-4 py-2">
                    {formatInstitutionDate(invite.expiresAt)}
                  </td>
                  <td className="px-4 py-2">
                    <span className="flex flex-wrap items-center justify-end gap-2">
                      <CopyLinkButton email={invite.email} appUrl={appUrl} />
                      <RevokeButton inviteId={invite.inviteId} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Invite people</h2>
        <ImportPanel
          institutionId={institution._id}
          existingEmails={directory.activatedEmails}
          appUrl={appUrl}
        />
      </section>
    </div>
  );
}
