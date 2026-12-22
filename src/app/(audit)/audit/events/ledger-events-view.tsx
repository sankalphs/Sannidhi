"use client";

import { ScrollText } from "lucide-react";
import { Component, type FormEvent, type ReactNode, useState } from "react";

import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { institutionDayStartMs } from "@/lib/format/datetime";
import {
  LEDGER_CATEGORY_LABEL,
  LEDGER_DISPLAY_CATEGORIES,
  type LedgerDisplayCategory,
} from "@/lib/format/ledger";

import { ChainIntegrity } from "../chain-integrity";
import { AttendanceList, LedgerList } from "./history-lists";

const DAY_MS = 24 * 60 * 60 * 1000;

class LedgerErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error !== null) {
      return (
        <EmptyState
          icon={ScrollText}
          title="Ledger unavailable"
          description="This account is not authorized to read the event ledger, or the query failed. Sign in with an administrator or auditor account."
        />
      );
    }
    return this.props.children;
  }
}

export function LedgerEventsView({ actorToken }: { actorToken: string }) {
  return (
    <LedgerErrorBoundary>
      <LedgerEventsViewInner actorToken={actorToken} />
    </LedgerErrorBoundary>
  );
}

type View = "ledger" | "attendance";

const ATTENDANCE_STATES = [
  ["verified", "Verified"],
  ["flagged", "Flagged"],
  ["rejected", "Rejected"],
  ["step_up", "Step-up"],
  ["corrected", "Corrected"],
] as const;
type AttendanceState = (typeof ATTENDANCE_STATES)[number][0];

/** What the filter form holds; empty strings mean "any". Dates are institution-clock days. */
type FilterDraft = {
  category: LedgerDisplayCategory | "";
  type: string;
  state: AttendanceState | "";
  person: string;
  from: string;
  to: string;
};

const EMPTY_FILTERS: FilterDraft = {
  category: "",
  type: "",
  state: "",
  person: "",
  from: "",
  to: "",
};

/** Query arguments shared by both lists; omits empty fields so the defaults apply. */
function sharedFilters(draft: FilterDraft) {
  const fromMs = institutionDayStartMs(draft.from);
  const toStart = institutionDayStartMs(draft.to);
  return {
    ...(draft.person.trim() ? { person: draft.person.trim() } : {}),
    ...(fromMs !== undefined ? { fromMs } : {}),
    ...(toStart !== undefined ? { toMs: toStart + DAY_MS } : {}),
  };
}

const SELECT_CLASS =
  "border-input dark:bg-input/30 focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px]";

function LedgerEventsViewInner({ actorToken }: { actorToken: string }) {
  const [view, setView] = useState<View>("ledger");
  const [draft, setDraft] = useState<FilterDraft>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<FilterDraft>(EMPTY_FILTERS);

  const ledgerFilters = {
    ...sharedFilters(applied),
    ...(applied.category ? { category: applied.category } : {}),
    ...(applied.type.trim() ? { type: applied.type.trim() } : {}),
  };
  const attendanceFilters = {
    ...sharedFilters(applied),
    ...(applied.state ? { state: applied.state } : {}),
  };
  const activeFilters = view === "ledger" ? ledgerFilters : attendanceFilters;
  const filtered = Object.keys(activeFilters).length > 0;

  function update<K extends keyof FilterDraft>(key: K, value: FilterDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    setApplied(draft);
  }

  function reset() {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Auditor panel"
        title="Event ledger"
        description="Tamper-evident chain of attendance events with the full decision trail behind each verdict."
      />
      <ChainIntegrity actorToken={actorToken} />

      <div className="flex flex-col gap-4">
        <div className="bg-muted/50 flex w-fit gap-1 rounded-lg p-1" role="group" aria-label="Show">
          {(
            [
              ["ledger", "Ledger events"],
              ["attendance", "Attendance records"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={view === value ? "secondary" : "ghost"}
              aria-pressed={view === value}
              data-testid={`history-view-${value}`}
              onClick={() => setView(value)}
            >
              {label}
            </Button>
          ))}
        </div>

        <form
          onSubmit={apply}
          className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Filters"
        >
          {view === "ledger" ? (
            <>
              <label className="flex flex-col gap-1.5 text-xs font-medium">
                Category
                <select
                  className={SELECT_CLASS}
                  value={draft.category}
                  onChange={(event) =>
                    update("category", event.target.value as FilterDraft["category"])
                  }
                >
                  <option value="">All categories</option>
                  {LEDGER_DISPLAY_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {LEDGER_CATEGORY_LABEL[category]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium">
                Event type
                <Input
                  value={draft.type}
                  placeholder="e.g. stepup, invite"
                  onChange={(event) => update("type", event.target.value)}
                />
              </label>
            </>
          ) : (
            <label className="flex flex-col gap-1.5 text-xs font-medium">
              Decision
              <select
                className={SELECT_CLASS}
                value={draft.state}
                onChange={(event) => update("state", event.target.value as FilterDraft["state"])}
              >
                <option value="">All decisions</option>
                {ATTENDANCE_STATES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            Person
            <Input
              value={draft.person}
              placeholder="Name or email"
              onChange={(event) => update("person", event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            From
            <Input
              type="date"
              value={draft.from}
              onChange={(event) => update("from", event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            To
            <Input
              type="date"
              value={draft.to}
              onChange={(event) => update("to", event.target.value)}
            />
          </label>
          <div className="flex items-end gap-2">
            <Button type="submit" size="sm" data-testid="history-apply-filters">
              Apply filters
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={reset}>
              Reset
            </Button>
          </div>
        </form>

        {view === "ledger" ? (
          <LedgerList
            key={JSON.stringify(ledgerFilters)}
            actorToken={actorToken}
            filters={ledgerFilters}
            filtered={filtered}
          />
        ) : (
          <AttendanceList
            key={JSON.stringify(attendanceFilters)}
            actorToken={actorToken}
            filters={attendanceFilters}
            filtered={filtered}
          />
        )}
      </div>
    </div>
  );
}
