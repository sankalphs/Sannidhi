import { AppShell } from "@/components/shell/app-shell";
import { ConvexClientProvider } from "@/components/shell/convex-provider";
import { ROLE_NAV } from "@/lib/auth/nav";
import { getSessionRole } from "@/lib/auth/server";

export default async function AuditLayout({ children }: { children: React.ReactNode }) {
  const role = await getSessionRole("auditor");
  return (
    <ConvexClientProvider>
      <AppShell role={role} nav={ROLE_NAV[role]}>
        {children}
      </AppShell>
    </ConvexClientProvider>
  );
}
