// The path of a tender from the email to the outcome (KAMCO feedback slice 2, docs/design/kamco-feedback-build-spec.md section 4). PURE.
//
// One current step, one next-step button and a checklist of what is done. The button is the stage's header button (headerAction.ts) or a
// jump to the tab where the work is done; this file only decides which, so the screen never branches on a stage itself.

import { tenderPrimary, type PrimaryFacts, type TenderPrimaryKey } from "./headerAction";
import type { SubmissionCheck } from "./technical/rules";
import type { TenderTabId } from "./tabs";
import type { TenderTipKey } from "./tips";
import type { BoqFilter } from "./boq/table";

export type StepId = "received" | "decision" | "boq" | "costing" | "bid" | "submitted" | "outcome";
export const STEP_ORDER: readonly StepId[] = ["received", "decision", "boq", "costing", "bid", "submitted", "outcome"];
export const STEP_LABEL: Record<StepId, string> = { received: "Received", decision: "Decision", boq: "BOQ", costing: "Costing", bid: "Bid", submitted: "Submitted", outcome: "Won or lost" };

/** The technical part of a bid. Given only when the module is on and the chosen kind has one; absent, the path is as it always was. */
export type TechnicalStepFacts = {
  ask: "technical" | "both";
  /** What stands in the way of sending the technical bid; null while it has not been read. */
  check: SubmissionCheck | null;
};

export type StepFacts = PrimaryFacts & {
  hasBoq: boolean;
  boqLines: number;
  unpriced: number;
  stale: number;
  decisionStanding: "go" | "no_go" | null;
  closingAt: string | null;
  projectId: string | null;
  /** BOQ lines still free text (no catalog product). Absent = unknown, treated as none. */
  noProduct?: number;
  /** Tender number, issuer and bid end date are all filled. */
  detailsFilled?: boolean;
  /** The bid guarantee has been submitted with the bid (or released afterwards). */
  guaranteeSubmitted?: boolean;
  /** The priced total of the BOQ, shown in the Bid step. */
  boqAmount?: number;
  technical?: TechnicalStepFacts | null;
};

export type StepState = "done" | "partial" | "current" | "todo" | "skipped";
export type StepRow = { id: StepId; state: StepState; note?: string };
export type TabJump = { tab: TenderTabId; filter?: BoqFilter; label: string; guide: string };
export type NextStep = {
  title: string;
  detail: string;
  tipKey: TenderTipKey;
  primary: { kind: "header"; key: TenderPrimaryKey } | ({ kind: "tab" } & TabJump) | null;
  secondary?: TabJump;
};
export type Checklist = { label: string; done: boolean }[];

export function currentStep(f: Pick<StepFacts, "stage" | "hasBoq" | "unpriced" | "technical">): StepId {
  switch (f.stage) {
    case "received": return "received";
    case "bid_no_bid": return "decision";
    // A technical-only bid has no bill of quantities and no costing: estimating is preparing the bid.
    case "estimating": return f.technical?.ask === "technical" ? "bid" : !f.hasBoq ? "boq" : f.unpriced > 0 ? "costing" : "bid";
    case "submitted":
    case "clarifications": return "submitted";
    case "awarded":
    case "bid_lost":
    case "no_bid": return "outcome";
    default: return "received";
  }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const openTechnical: TabJump = { tab: "technical", label: "Open the Technical bid", guide: "tender.next.technical" };
const REQUIREMENT_BLOCKERS: readonly string[] = ["no_requirements", "mandatory_open"];

/** The technical bid's two checks before sending, from the same rule every sending route enforces. */
function technicalChecks(check: SubmissionCheck | null | undefined): Checklist {
  if (!check) return [];
  const stands = (codes: readonly string[]) => check.blockers.some((b) => codes.includes(b.code));
  return [{ label: "Mandatory requirements ready", done: !stands(REQUIREMENT_BLOCKERS) }, { label: "Attached files checked for prices", done: !stands(["files_unchecked"]) }];
}

/** The Next row while a blocker stops the technical bid: requirements are worked on in its own tab, the file price check on Submission. */
function technicalBlocked(check: SubmissionCheck): NextStep {
  const detail = `${check.blockers.map((b) => b.title).join(". ")}.`;
  const submission: TabJump = { tab: "bid", label: "Open the Submission tab", guide: "tender.next.bid" };
  return check.blockers.some((b) => REQUIREMENT_BLOCKERS.includes(b.code))
    ? { title: "Next: finish the technical bid", detail, tipKey: "nextStep", primary: { kind: "tab", ...openTechnical }, secondary: submission }
    : { title: "Next: check the attached files", detail, tipKey: "nextStep", primary: { kind: "tab", ...submission } };
}

export function tenderSteps(f: StepFacts, fmt: (n: number) => string = (n) => String(n)): { steps: StepRow[]; current: StepId; next: NextStep; checklist: Checklist } {
  const current = currentStep(f);
  const technicalOnly = f.technical?.ask === "technical";
  const order = technicalOnly ? STEP_ORDER.filter((id) => id !== "boq" && id !== "costing") : STEP_ORDER;
  const at = order.indexOf(current);
  const noBid = f.stage === "no_bid";
  const unpricedLines = f.hasBoq && !technicalOnly ? f.unpriced : 0;
  const steps = order.map((id, i): StepRow => {
    let state: StepState = i < at ? "done" : i === at ? "current" : "todo";
    let note: string | undefined;
    if (id === "costing" && unpricedLines > 0 && i <= at) {
      note = `${Math.max(0, f.boqLines - unpricedLines)} of ${f.boqLines} priced`;
      if (i < at) state = "partial";
    }
    if (id === "bid" && i < at && !noBid) {
      if (f.bids > 0) { if (unpricedLines > 0) note = `${unpricedLines} ${unpricedLines === 1 ? "line" : "lines"} unpriced`; }
      else state = "todo";
    }
    // The outcome step is the end of the path: once it is reached it is done, it has no "next".
    if (id === "outcome" && current === "outcome") state = "done";
    if (noBid && i > order.indexOf("decision")) { state = "skipped"; note = undefined; }
    if (noBid && id === "decision") state = "done";
    return note ? { id, state, note } : { id, state };
  });

  const header = tenderPrimary(f);
  const headerPrimary = header ? ({ kind: "header", key: header.key } as const) : null;
  const uploadBoq: TabJump = { tab: "boq", label: "Open the BOQ", guide: "tender.next.boq" };
  const filled = f.detailsFilled !== false;
  const proposed = f.proposalPending === true || f.decisionStanding !== null;
  const approved = f.approvedGo === true;
  const priced = Math.max(0, f.boqLines - f.unpriced);
  const noProduct = f.noProduct ?? 0;

  let next: NextStep;
  let checklist: Checklist;
  switch (current) {
    case "received":
      next = { title: "Next: decide bid or no-bid", detail: "Propose go or no-go with a reason; an approver decides.", tipKey: "decision", primary: headerPrimary };
      checklist = [{ label: "Client tender number, issuer and bid end date filled", done: filled }, { label: "Bid decision proposed", done: proposed }];
      break;
    case "decision":
      next = approved && technicalOnly
        ? { title: "Next: prepare the technical bid", detail: "The go is approved. Work through what the client asks you to show.", tipKey: "nextStep", primary: { kind: "tab", ...openTechnical } }
        : approved
        ? { title: "Next: upload the client's BOQ", detail: "The go is approved. Upload the client's Excel to start pricing.", tipKey: "boqTab", primary: { kind: "tab", ...uploadBoq } }
        : f.proposalPending === true
          ? { title: "Next: get the bid decision approved", detail: "A proposal is waiting for an approver.", tipKey: "decision", primary: headerPrimary }
          : { title: "Next: decide bid or no-bid", detail: "Propose go or no-go with a reason; an approver decides.", tipKey: "decision", primary: headerPrimary };
      checklist = [{ label: "Proposal made", done: proposed }, { label: "Approved", done: approved }];
      break;
    case "boq":
      next = { title: "Next: upload the client's BOQ", detail: "The lines come from the client's own Excel file.", tipKey: "nextStep", primary: { kind: "tab", ...uploadBoq } };
      checklist = [{ label: "BOQ uploaded", done: f.hasBoq }, { label: "Lines linked to products", done: f.hasBoq && noProduct === 0 }];
      break;
    case "costing":
      next = {
        title: "Next: price every BOQ line",
        detail: `${priced} of ${f.boqLines} lines have a cost. ${f.unpriced} still ${plural(f.unpriced, "needs", "need")} one.`,
        tipKey: "boqPriceAll",
        primary: { kind: "tab", tab: "boq", filter: "unpriced", label: `Open the ${f.unpriced} ${plural(f.unpriced, "line", "lines")}`, guide: "tender.next.unpriced" },
        secondary: { tab: "costing", label: "Open Costing", guide: "tender.next.costing" },
      };
      checklist = [{ label: "Every line has a cost", done: f.unpriced === 0 }, { label: "No stale price", done: f.stale === 0 }];
      break;
    case "bid": {
      // Submitting happens on the Bid tab only: the button here opens that tab at its Submit button. With a technical part the tab is
      // called Submission.
      const check = f.technical?.check;
      const tabName = f.technical ? "Submission" : "Bid";
      const submit = { kind: "tab", tab: "bid", label: `Open the ${tabName} tab`, guide: "tender.next.bid" } as const;
      next = check?.blocked
        ? technicalBlocked(check)
        : technicalOnly
          ? { title: "Next: submit the bid", detail: check?.overridden ? "Sending is allowed with blockers still open." : check ? "The technical bid has no blocker." : "Submitting is on the Submission tab.", tipKey: "nextStep", primary: submit }
          : { title: "Next: submit the bid", detail: `${f.boqLines} ${plural(f.boqLines, "line", "lines")} priced, total ${fmt(f.boqAmount ?? 0)}.`, tipKey: "bidSubmit", primary: submit };
      checklist = [
        { label: "Approved go decision", done: approved },
        { label: "Bid guarantee submitted", done: f.guaranteeSubmitted === true },
        ...(technicalOnly ? [] : [{ label: "Every line priced", done: f.hasBoq && f.unpriced === 0 }]),
        ...technicalChecks(check),
      ];
      break;
    }
    case "submitted":
      next = { title: "Next: record the outcome", detail: "When the issuer answers, record how the tender ended.", tipKey: "outcomeRecord", primary: headerPrimary };
      checklist = [{ label: "Outcome recorded", done: false }];
      break;
    default: {
      const won = f.stage === "awarded" && f.outcome === "won";
      if (won) {
        next = { title: "Won", detail: "Create the contract project to plan the budget.", tipKey: "outcome", primary: headerPrimary };
        checklist = [{ label: "Contract project created", done: f.projectId !== null }];
      } else {
        next = { title: noBid ? "No-bid" : "Lost", detail: noBid ? "This tender was not bid." : "The tender was not awarded to us.", tipKey: "outcome", primary: null };
        checklist = [{ label: "Outcome recorded", done: true }];
      }
    }
  }
  return { steps, current, next, checklist };
}
