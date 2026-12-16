// The Rich record header of a tender: the stage bar, the one primary button and the order of the key facts. PURE.
// Everything here is derived from the rules that already exist (headerAction.ts, steps.ts); it adds no rule of its own.

import type { PillarKey } from "@/lib/theme";
import type { TenderPrimary } from "./headerAction";
import type { NextStep } from "./steps";
import type { TenderTabId } from "./tabs";
import type { BoqFilter } from "./boq/table";

/** The six bar segments. The last one is the result and takes the closed stage's own label (Awarded, Lost, No-bid). */
export const RICH_BAR_STAGES = ["received", "bid_no_bid", "estimating", "submitted", "clarifications"] as const;
const BAR_NAMES = ["Received", "Bid/No-bid", "Estimating", "Submitted", "Clarifications", "Result"];

export type RichBar = { labels: string[]; current: number; allDone: boolean };

/** The bar for a stage: 6 segments, the current one named. A closed tender sits on the last segment, which reads as its result. */
export function richTenderBar(stage: string, closedLabel?: string): RichBar {
  const at = (RICH_BAR_STAGES as readonly string[]).indexOf(stage);
  const labels = [...BAR_NAMES];
  if (at === -1) {
    const known = ["awarded", "bid_lost", "no_bid"].includes(stage);
    if (known && closedLabel) labels[5] = closedLabel;
    return { labels, current: known ? 5 : 0, allDone: stage === "awarded" };
  }
  return { labels, current: at, allDone: false };
}

/** One status pill: the stage. Open stages are grey or blue, a closed one carries its result. */
export function richTenderTone(stage: string): PillarKey {
  switch (stage) {
    case "awarded": return "green";
    case "bid_lost": return "red";
    case "estimating":
    case "submitted":
    case "clarifications": return "blue";
    case "received":
    case "bid_no_bid":
    case "no_bid":
    default: return "purple";
  }
}

export type RichPrimary =
  | { kind: "header"; key: TenderPrimary["key"]; label: string; guide: string }
  | { kind: "tab"; tab: TenderTabId; filter?: BoqFilter; label: string; guide: string; openAdd?: boolean }
  | null;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The one primary button (plan 5.3). `tenderButton` is tenderPrimary()'s answer, `next` is tenderSteps().next: when the stage's own
 * header button leads, that button; when the work is on a tab, a button that says what is done there ("Add the BOQ", "Price 28 lines",
 * "Go to Bid"). Nothing else is ever offered.
 */
export function richTenderPrimary(f: { tenderButton: TenderPrimary | null; next: NextStep; unpriced: number; /** What this tender calls its bid tab ("Submission" with a technical bid). */ bidTab?: string }): RichPrimary {
  const p = f.next.primary;
  if (p && p.kind === "tab") {
    if (p.tab === "bid") return { kind: "tab", tab: "bid", label: `Go to ${f.bidTab ?? "Bid"}`, guide: p.guide };
    if (p.filter === "unpriced") return { kind: "tab", tab: "boq", filter: "unpriced", label: `Price ${f.unpriced} ${plural(f.unpriced, "line", "lines")}`, guide: p.guide };
    if (p.tab === "boq") return { kind: "tab", tab: "boq", label: "Add the BOQ", guide: p.guide, openAdd: true };
    return { kind: "tab", tab: p.tab, label: p.label, guide: p.guide };
  }
  if (f.tenderButton) return { kind: "header", key: f.tenderButton.key, label: f.tenderButton.label, guide: f.tenderButton.guide };
  return null;
}

/** The key facts in the header, in order. The header never draws a fifth; a phone shows the first two (CSS in rich-record-header.css). */
export const RICH_TENDER_FACTS = ["closing", "decision", "client", "value"] as const;
export type RichTenderFactKey = (typeof RICH_TENDER_FACTS)[number];

/** The client shown in the header: the issuer's linked account first, else the issuer as typed, else the deal's account. */
export function richTenderClient(f: { issuerAccount: { id: string; name: string } | null; issuerName: string | null; accountName: string }): { name: string; accountId: string | null } {
  if (f.issuerAccount) return { name: f.issuerAccount.name, accountId: f.issuerAccount.id };
  if (f.issuerName && f.issuerName.trim()) return { name: f.issuerName.trim(), accountId: null };
  return { name: f.accountName, accountId: null };
}

/** The reference line beside the title: our ref, then the issuer's tender number. */
export function richTenderReference(ref: string | null, tenderNo: string | null): string {
  return [ref, tenderNo].filter((x): x is string => !!x && x.trim() !== "").join(" · ");
}
