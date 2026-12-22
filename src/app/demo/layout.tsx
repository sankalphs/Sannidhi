import type { Metadata } from "next";
import type { ReactNode } from "react";

import { DemoProvider } from "./demo-provider";
import { DemoShell } from "./demo-shell";

export const metadata: Metadata = {
  title: "Demo — Sannidhi",
  description: "Try Sannidhi as a student, faculty member, admin or auditor with fictional data.",
  robots: { index: false, follow: false },
};

// The seed time must be the request time, not the build time: the live class
// in the demo started "ten minutes ago".
export const dynamic = "force-dynamic";

export default function DemoLayout({ children }: { children: ReactNode }) {
  return (
    <DemoProvider seedNow={Date.now()}>
      <DemoShell>{children}</DemoShell>
    </DemoProvider>
  );
}
