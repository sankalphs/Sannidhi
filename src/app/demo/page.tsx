import { ArrowRight, GraduationCap, Landmark, QrCode, ScrollText } from "lucide-react";
import Link from "next/link";

import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const ROLES = [
  {
    href: "/demo/student",
    icon: QrCode,
    title: "Student",
    tryThis:
      "Check in to the live class. Try a new phone, a forwarded code or a check-in from the hostel, and see how the risk engine answers.",
  },
  {
    href: "/demo/faculty",
    icon: GraduationCap,
    title: "Faculty",
    tryThis:
      "Run the live class: rotating QR, live board with reasons, simulated classmates, manual verification and closing the session.",
  },
  {
    href: "/demo/admin",
    icon: Landmark,
    title: "Admin",
    tryThis:
      "Review flagged attempts, spot students below the 75% line, and change the risk policy the engine uses.",
  },
  {
    href: "/demo/audit",
    icon: ScrollText,
    title: "Auditor",
    tryThis:
      "Verify the hash-chained event ledger, then edit one sealed event and watch verification catch it.",
  },
] as const;

export default function DemoHomePage() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Demo"
        title="Try Sannidhi"
        description="One fictional college, four roles. Switch roles from the sidebar at any time; they all share this tab's demo data. Decisions come from the real risk engine."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {ROLES.map((role) => (
          <Link
            key={role.href}
            href={role.href}
            data-testid={`demo-role-${role.title.toLowerCase()}`}
            className="group focus-visible:ring-ring/50 rounded-xl outline-none focus-visible:ring-[3px]"
          >
            <Card className="group-hover:border-primary/40 h-full transition-colors">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <role.icon className="text-primary size-5" aria-hidden="true" />
                  {role.title}
                  <ArrowRight
                    className="text-muted-foreground ml-auto size-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </CardTitle>
                <CardDescription>{role.tryThis}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
      <Card>
        <CardContent className="text-muted-foreground flex flex-col gap-2 text-sm">
          <p className="text-foreground font-medium">What the demo leaves out</p>
          <p>
            Passkeys, the camera check and GPS are simulated with buttons. Sign-in, onboarding,
            course import, reports and the other admin screens are only in the real app.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
