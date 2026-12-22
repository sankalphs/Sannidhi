import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  ChartColumn,
  FileText,
  Inbox,
  Landmark,
  Smartphone,
  Users,
} from "lucide-react";
import Link from "next/link";

import { PageHeader } from "@/components/shell/page-header";
import { mintActorToken } from "@/lib/auth/actor-token";
import { evaluateAccess } from "@/lib/auth/guard";
import { canReviewAccessRequests, getActiveSession, getSessionRole } from "@/lib/auth/server";
import type { Role } from "@/lib/auth/session";
import { getConvexClient } from "@/lib/convex/server-client";

import { api } from "../../../../convex/_generated/api";
import { OverviewStats } from "./overview-stats";
import { ScopeNotice } from "./scope-notice";

type DirectoryCard = {
  icon: typeof Users;
  title: string;
  description: string;
  href: string;
  cta: string;
};

const DIRECTORY: DirectoryCard[] = [
  {
    icon: Users,
    title: "Users",
    description: "Import people, send invites, and manage roles and statuses.",
    href: "/admin/users",
    cta: "Manage users",
  },
  {
    icon: Inbox,
    title: "Access requests",
    description: "Institutions asking to onboard, queued for review.",
    href: "/admin/requests",
    cta: "Review requests",
  },
  {
    icon: Smartphone,
    title: "Devices",
    description: "Approve replacements and keep the device fleet trustworthy.",
    href: "/admin/devices",
    cta: "Review devices",
  },
  {
    icon: BookOpen,
    title: "Courses & sections",
    description: "Catalog, departments, and roster sync for timetables and sessions.",
    href: "/admin/courses",
    cta: "Manage courses",
  },
  {
    icon: CalendarClock,
    title: "Venues & timetable",
    description: "Rooms with check-in geofences, and the weekly slots faculty start sessions from.",
    href: "/admin/schedule",
    cta: "Manage schedule",
  },
  {
    icon: Landmark,
    title: "Policies",
    description: "Risk thresholds, step-up rules, and department policy scopes.",
    href: "/admin/policies",
    cta: "Edit policies",
  },
  {
    icon: ChartColumn,
    title: "Analytics",
    description: "Attendance trajectories, subject trends, and verification anomalies.",
    href: "/admin/analytics",
    cta: "Open analytics",
  },
  {
    icon: Inbox,
    title: "Review inbox",
    description: "Early-warning alerts routed to human review.",
    href: "/admin/review",
    cta: "Open inbox",
  },
  {
    icon: FileText,
    title: "Reports",
    description: "Rolling-window reports with CSV and PDF exports.",
    href: "/admin/reports",
    cta: "Open reports",
  },
];

/* Mirrors the middleware guard: a card is only shown when this role can open its route. */
function canVisit(role: Role, pathname: string): boolean {
  return evaluateAccess(pathname, role).status === "allow";
}

/** The numbers are a summary: when they cannot load, the page still shows its links. */
async function AtAGlance() {
  try {
    const session = await getActiveSession();
    if (session === null) return null;
    const client = getConvexClient();
    const actorToken = await mintActorToken({
      userId: session.userId,
      role: session.role,
      ...(session.sid !== undefined ? { sid: session.sid } : {}),
    });
    const overview = await client.query(api.analytics.overview, { actorToken });
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">At a glance</h2>
        <ScopeNotice client={client} actorToken={actorToken} role={session.role} />
        <OverviewStats overview={overview} />
      </section>
    );
  } catch (cause) {
    console.error("[admin-overview] stats query failed", cause);
    return null;
  }
}

export default async function AdminPage() {
  const role = await getSessionRole("admin");
  const showRequests = role === "admin" && (await canReviewAccessRequests());
  const cards = DIRECTORY.filter(
    (card) => canVisit(role, card.href) && (card.href !== "/admin/requests" || showRequests),
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={role === "admin" ? "Admin panel" : "Department authority panel"}
        title={role === "admin" ? "Admin dashboard" : "Department dashboard"}
        description={
          role === "admin"
            ? "Directory, academics, and policy controls for your institution."
            : "Academics, schedules, and reports for the departments you oversee."
        }
      />

      <AtAGlance />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Manage</h2>
        <div className="bg-border/70 grid gap-px overflow-hidden rounded-xl border md:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <Link
              key={card.href}
              href={card.href}
              className="group hover:bg-accent bg-card flex flex-col gap-2 p-5 transition-colors"
            >
              <card.icon className="text-primary size-5" />
              <span className="font-medium">{card.title}</span>
              <span className="text-muted-foreground text-sm leading-relaxed">
                {card.description}
              </span>
              <span className="text-primary mt-1 inline-flex items-center gap-1.5 text-sm font-medium">
                {card.cta}
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
