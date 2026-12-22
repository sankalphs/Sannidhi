"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { renderReportPdf, studentReportTotals, toCsv } from "@/lib/analytics";

type ExportRow = FunctionReturnType<typeof api.analytics.reportRows>["rows"][number];

type ExportProps = {
  rows: ExportRow[];
  period: string;
  label: string;
  departments: string[] | null;
};

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function truncate(text: string, max = 40): string {
  return text.length > max ? text.slice(0, max) : text;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

const TOTAL_COLUMNS = [
  "Student",
  "Email",
  "Counted",
  "Attended",
  "Flagged",
  "Missed",
  "Pending",
  "Attendance",
];
/** Names and emails need the room; the counts are short. */
const TOTAL_COLUMN_WIDTHS = [3, 4, 1.3, 1.3, 1.3, 1.3, 1.3, 1.3];

/** One cell row per student, in TOTAL_COLUMNS order ("Missed" includes rejected check-ins); no percentage until a class counts. */
function totalCells(rows: ExportRow[]): Array<Array<string | number>> {
  return studentReportTotals(rows).map(({ studentName, studentEmail, summary }) => [
    studentName,
    studentEmail,
    summary.totalHeld,
    summary.verifiedCount,
    summary.flaggedCount,
    summary.rejectedCount,
    summary.pendingCount,
    summary.totalHeld === 0 ? "" : `${summary.percentage}%`,
  ]);
}

/**
 * Builds a client-side download (CSV or PDF) for the report rows passed from
 * the RSC. Both end with a per-student totals table: after a blank line in
 * the CSV, on its own page in the PDF. A department-limited report names its
 * departments in the filename and in the PDF subtitle.
 */
function exportRows({ rows, period, label, departments }: ExportProps, format: "csv" | "pdf") {
  const filename = ["sannidhi-attendance-report", period, ...(departments ?? [])]
    .join("-")
    .replace(/[^\w-]+/g, "_");
  const recordedDates = rows.map((row) => formatDate(row.capturedAt));
  const timestamp = formatDate(Date.now());

  if (format === "csv") {
    const csv = toCsv(
      ["Student", "Email", "Course", "Section", "State", "Reason codes", "Recorded at"],
      rows.map((row, index) => [
        row.studentName,
        row.studentEmail,
        row.courseCode,
        row.sectionName,
        row.state,
        row.reasonCodes.join("; "),
        recordedDates[index],
      ]),
    );
    const totals = toCsv(TOTAL_COLUMNS, totalCells(rows));
    downloadBlob(new Blob([`${csv}\r\n${totals}`], { type: "text/csv" }), `${filename}.csv`);
    return;
  }

  const pdf = renderReportPdf({
    title: "Sannidhi attendance report",
    subtitle: [
      label,
      ...(departments !== null ? [`departments: ${departments.join(", ")}`] : []),
      `generated ${timestamp}`,
    ].join(" · "),
    columns: ["Student", "Course", "Section", "State", "Reasons", "Recorded"],
    rows: rows.map((row, index) => [
      truncate(row.studentName),
      truncate(row.courseCode),
      truncate(row.sectionName),
      truncate(row.state),
      truncate(row.reasonCodes.join("; ")),
      truncate(recordedDates[index]),
    ]),
    appendix: {
      title: "Totals per student",
      columns: TOTAL_COLUMNS,
      widths: TOTAL_COLUMN_WIDTHS,
      rows: totalCells(rows).map((cells) => cells.map(String)),
    },
  });
  downloadBlob(new Blob([pdf as BlobPart], { type: "application/pdf" }), `${filename}.pdf`);
}

export function ExportButtons(props: ExportProps) {
  const disabled = props.rows.length === 0;
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        data-testid="export-csv"
        aria-label="Export report as CSV"
        title={disabled ? "No records to export in this window" : undefined}
        disabled={disabled}
        onClick={() => exportRows(props, "csv")}
      >
        Export CSV
      </Button>
      <Button
        variant="outline"
        size="sm"
        data-testid="export-pdf"
        aria-label="Export report as PDF"
        title={disabled ? "No records to export in this window" : undefined}
        disabled={disabled}
        onClick={() => exportRows(props, "pdf")}
      >
        Export PDF
      </Button>
    </div>
  );
}
