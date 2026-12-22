import {
  summarizeAttendance,
  type AttendanceRecordState,
  type AttendanceSummary,
} from "@/lib/attendance/projection";

export const REPORT_PERIODS = ["daily", "weekly", "monthly"] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export function isReportPeriod(value: string): value is ReportPeriod {
  return (REPORT_PERIODS as readonly string[]).includes(value);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const REPORT_PERIOD_MS: Record<ReportPeriod, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
};

const REPORT_PERIOD_LABELS: Record<ReportPeriod, string> = {
  daily: "Past 24 hours",
  weekly: "Past 7 days",
  monthly: "Past 30 days",
};

/** Rolling window ending at `now` (exclusive). */
export function reportWindow(
  period: ReportPeriod,
  now: number,
): { startMs: number; endMs: number; label: string } {
  const durationMs = REPORT_PERIOD_MS[period];
  return { startMs: now - durationMs, endMs: now, label: REPORT_PERIOD_LABELS[period] };
}

type StudentReportTotal = {
  studentName: string;
  studentEmail: string;
  summary: AttendanceSummary;
};

/** Collapses report rows into one attendance total per student (by email), sorted by name. */
export function studentReportTotals(
  rows: Array<{ studentName: string; studentEmail: string; state: AttendanceRecordState }>,
): StudentReportTotal[] {
  const byEmail = new Map<string, typeof rows>();
  for (const row of rows) {
    const existing = byEmail.get(row.studentEmail);
    if (existing === undefined) byEmail.set(row.studentEmail, [row]);
    else existing.push(row);
  }
  return [...byEmail.values()]
    .map((studentRows) => ({
      studentName: studentRows[0].studentName,
      studentEmail: studentRows[0].studentEmail,
      summary: summarizeAttendance(studentRows),
    }))
    .sort(
      (a, b) =>
        a.studentName.localeCompare(b.studentName) || a.studentEmail.localeCompare(b.studentEmail),
    );
}
