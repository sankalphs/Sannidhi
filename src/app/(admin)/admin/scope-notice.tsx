import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../../../convex/_generated/api";

/**
 * Tells a department authority which departments the page covers, or why it is
 * empty when none is assigned. Renders nothing for admins, who see everything.
 */
export async function ScopeNotice({
  client,
  actorToken,
  role,
}: {
  client: ConvexHttpClient;
  actorToken: string;
  role: string;
}) {
  if (role !== "department_authority") return null;
  const departments = await client.query(api.departments.listMyDepartments, { actorToken });
  return (
    <p className="bg-muted/50 rounded-xl border p-4 text-sm" data-testid="scope-notice">
      {departments.length === 0
        ? "No department is assigned to you, so there is nothing to show yet. Ask an administrator to assign your departments on the Users page."
        : `Showing only your departments: ${departments.map((department) => department.name).join(", ")}.`}
    </p>
  );
}
