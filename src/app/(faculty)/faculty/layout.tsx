import { AppShell } from "@/components/shell/app-shell";
import { ConvexClientProvider } from "@/components/shell/convex-provider";
import { ROLE_NAV } from "@/lib/auth/nav";
import type { Role } from "@/lib/auth/session";

export default function FacultyLayout({ children }: { children: React.ReactNode }) {
  const role: Role = "faculty";
  return (
    <ConvexClientProvider>
      <AppShell role={role} nav={ROLE_NAV[role]}>
        {children}
      </AppShell>
    </ConvexClientProvider>
  );
}
