"use client";

import { FlaskConical, LogOut, RotateCcw } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { Wordmark } from "@/components/marketing/wordmark";
import { AppShell } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import type { NavItem } from "@/lib/auth/nav";
import type { Role } from "@/lib/auth/session";

import { useDemo } from "./demo-provider";

/** The sidebar doubles as the role switcher; all roles share one demo world. */
const DEMO_NAV: NavItem[] = [
  { label: "Demo home", href: "/demo", icon: "dashboard" },
  { label: "Student", href: "/demo/student", icon: "qr" },
  { label: "Faculty", href: "/demo/faculty", icon: "graduation" },
  { label: "Admin", href: "/demo/admin", icon: "landmark" },
  { label: "Auditor", href: "/demo/audit", icon: "scroll" },
];

const ROLE_BY_SEGMENT: Record<string, Role> = {
  student: "student",
  faculty: "faculty",
  admin: "admin",
  audit: "auditor",
};

function DemoBanner() {
  const { dispatch } = useDemo();
  return (
    <div
      role="note"
      data-testid="demo-banner"
      className="bg-chalk text-chalk-foreground mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-2 text-sm"
    >
      <p className="flex items-center gap-2">
        <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
        <span>
          <strong>Demo mode.</strong> A fictional college that lives only in this tab. Nothing is
          sent or saved.
        </span>
      </p>
      <Button
        size="sm"
        variant="outline"
        data-testid="demo-reset"
        onClick={() => dispatch({ type: "reset", now: Date.now() })}
      >
        <RotateCcw className="size-4" aria-hidden="true" />
        Reset demo
      </Button>
    </div>
  );
}

const exitLink = (
  <Button
    asChild
    variant="ghost"
    size="sm"
    className="text-current opacity-80 hover:bg-current/10 hover:opacity-100"
  >
    <Link href="/">
      <LogOut className="size-4" aria-hidden="true" />
      Exit demo
    </Link>
  </Button>
);

export function DemoShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const role = ROLE_BY_SEGMENT[pathname.split("/")[2] ?? ""];

  if (role === undefined) {
    return (
      <div className="bg-background min-h-screen">
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 pt-6 sm:px-6">
          <Wordmark />
          {exitLink}
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6"
        >
          <DemoBanner />
          {children}
        </main>
      </div>
    );
  }

  return (
    <AppShell role={role} nav={DEMO_NAV} refreshSession={false} accountAction={exitLink}>
      <DemoBanner />
      {children}
    </AppShell>
  );
}
