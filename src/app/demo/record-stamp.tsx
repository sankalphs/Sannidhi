import { VerdictStamp, type Verdict } from "@/components/marketing/verdict-stamp";
import type { DemoRecordState } from "@/lib/demo/state";

const VERDICT: Record<DemoRecordState, { verdict: Verdict; label?: string }> = {
  verified: { verdict: "accept", label: "Verified" },
  corrected: { verdict: "accept", label: "Corrected" },
  step_up: { verdict: "step-up" },
  flagged: { verdict: "flag", label: "Flagged" },
  rejected: { verdict: "reject", label: "Rejected" },
};

/** A record's state as the verdict stamp the real app uses. */
export function RecordStamp({ state }: { state: DemoRecordState }) {
  const { verdict, label } = VERDICT[state];
  return <VerdictStamp verdict={verdict} label={label} />;
}
