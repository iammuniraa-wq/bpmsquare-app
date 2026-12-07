import type { Confidence } from "./types";
import type { BomProposalLine } from "./proposal";

// The pure side of the Extraction review screen: how the bill of materials is filtered, how sure a line is as bars, and which of the three steps
// (review the lines, check against D365, create the item and BOM) a revision is on. The screen reads this; nothing here talks to a server.

export type LineGroup = "ready" | "code" | "qty";
export type LineFilter = "all" | LineGroup;

/** A mapped line is ready; a missing quantity is its own group; a missing item code or mix code is "needs code". */
export const lineGroup = (l: Pick<BomProposalLine, "status">): LineGroup => (l.status === "mapped" ? "ready" : l.status === "qty_needed" ? "qty" : "code");

export type FilterCounts = Record<LineFilter, number>;

export function filterCounts(lines: readonly Pick<BomProposalLine, "status">[]): FilterCounts {
  const out: FilterCounts = { all: lines.length, ready: 0, code: 0, qty: 0 };
  for (const l of lines) out[lineGroup(l)] += 1;
  return out;
}

export function filterLines<T extends Pick<BomProposalLine, "status">>(lines: readonly T[], f: LineFilter): T[] {
  return f === "all" ? [...lines] : lines.filter((l) => lineGroup(l) === f);
}

/** How many bars of three to fill: low is one, medium two, high three. */
export const confidenceBars = (c: Confidence): 1 | 2 | 3 => (c === "high" ? 3 : c === "medium" ? 2 : 1);

export type StepFacts = {
  /** A check against D365 was run on the current ticks and edits. */
  checked: boolean;
  /** That check stopped on a blocker. */
  blocked: boolean;
  /** The item and BOM were sent to D365. */
  sent: boolean;
  /** The revision is final in D365. */
  locked: boolean;
  /** The BOM or route waits for a person to approve it in D365. */
  waiting: boolean;
  /** D365 approved the BOM and made it active. */
  approved: boolean;
};

export type StepStatus = "done" | "current" | "todo";
export type FinalState = "none" | "waiting" | "approved" | "locked";

/** Step 1 is current until a check was run; a check with a blocker keeps step 2 current; a clean one moves on to creating. Sent finishes all three. */
export function stepState(f: StepFacts): { steps: [StepStatus, StepStatus, StepStatus]; current: 1 | 2 | 3 | null; final: FinalState } {
  const final: FinalState = f.locked ? "locked" : f.sent && f.waiting ? "waiting" : f.sent && f.approved ? "approved" : "none";
  if (f.sent) return { steps: ["done", "done", "done"], current: null, final };
  if (f.checked && !f.blocked) return { steps: ["done", "done", "current"], current: 3, final };
  if (f.checked) return { steps: ["done", "current", "todo"], current: 2, final };
  return { steps: ["current", "todo", "todo"], current: 1, final };
}

/** What the bottom bar says will happen: the ticked lines, the item and the company when it is known, and what is left out. */
export function actionSummary(i: { ticked: number; total: number; item: string; company: string | null }): { text: string; leftOut: string | null } {
  const lines = `${i.ticked} ${i.ticked === 1 ? "line" : "lines"} ticked`;
  const text = [lines, `item ${i.item} with one BOM`, ...(i.company ? [`company ${i.company}`] : [])].join(" \u00b7 ");
  const left = Math.max(0, i.total - i.ticked);
  return { text, leftOut: left === 0 ? null : `${left} ${left === 1 ? "line is" : "lines are"} left out. You can send ${left === 1 ? "it" : "them"} later.` };
}

/** The one-line version for a phone: "3 of 9 ticked". */
export const tickedShort = (ticked: number, total: number): string => `${ticked} of ${total} ticked`;

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();
/** Notes the checks already say (a note becomes a "Reading" check with the same words), so the panel shows each sentence once. */
export function uniqueNotes(notes: readonly string[], checks: readonly { detail: string }[]): string[] {
  const said = checks.map((c) => norm(c.detail));
  const seen = new Set<string>();
  return notes.filter((n) => {
    const k = norm(n);
    if (!k || seen.has(k) || said.some((d) => d === k)) return false;
    seen.add(k);
    return true;
  });
}

/** Rows to show before "Show all". */
export const ROWS_SHOWN = 10;
export const visibleRows = <T,>(rows: readonly T[], all: boolean): T[] => (all || rows.length <= ROWS_SHOWN + 1 ? [...rows] : rows.slice(0, ROWS_SHOWN));
