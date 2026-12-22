import type { FunctionReturnType } from "convex/server";
import { ShieldAlert } from "lucide-react";

import type { api } from "../../../../convex/_generated/api";

function StatCard({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="bg-card rounded-xl border p-5">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="font-mono text-2xl font-semibold tabular-nums" data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

/** Cohort counters for the admin overview and the analytics page, within the viewer's scope. */
export function OverviewStats({
  overview,
}: {
  overview: FunctionReturnType<typeof api.analytics.overview>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard label="Students" value={overview.students} testId="stat-students" />
      <StatCard label="Sections" value={overview.sections} testId="stat-sections" />
      <StatCard label="Sessions held" value={overview.sessionsHeld} testId="stat-sessions" />
      <div className="bg-card rounded-xl border p-5">
        <p className="text-sm">
          Open alerts
          {overview.openAlerts > 0 ? <ShieldAlert className="ml-1 inline size-3.5" /> : null}
        </p>
        <p
          className={`font-mono text-2xl font-semibold tabular-nums ${overview.openAlerts > 0 ? "text-verdict-flag" : ""}`}
          data-testid="stat-open-alerts"
        >
          {overview.openAlerts}
        </p>
      </div>
    </div>
  );
}
