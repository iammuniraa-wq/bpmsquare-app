import { DEFAULT_TENDER_STAGES } from "@/lib/constants";
import { PRICE_SOURCE_LABEL } from "@/lib/tender/boq/price";
import { TENDER_PORTAL_LABEL } from "@/lib/tender/rules";
import { ACTION_KIND_LABEL, ACTION_STATUS_LABEL, REQUIREMENT_STATUSES, REQUIREMENT_STATUS_LABEL } from "@/lib/tender/technical/types";

// Talk to data's semantic layer (docs/design/talk-to-data-v2.md). PURE and client-safe. For each object that gets a full answer it says,
// once, what the money is, what it can be broken down by, which date means what and how a figure is defined. The model never reads
// this and never computes: it picks the object and the filters, and everything shown is worked out from the matched rows by analyze.ts.
//
// Quotations, invoices and contract projects are deliberately absent until their totals can be trusted this way (superseded quote
// revisions would count twice; a project's budget mixes approved and draft): they keep the single-chart answer.

export type TalkDimension = {
  key: string;
  /** The row field, dotted for a nested one. */
  path: string;
  label: string;
  /** Raw value to words. A value with no entry is shown as it is. */
  labels?: Record<string, string>;
  /** A fixed reading order (stages). Absent: biggest first. */
  order?: readonly string[];
  /** Raw value to colour, for values that always wear the same colour. */
  colors?: Record<string, string>;
};

export type TalkModel = {
  one: string;
  many: string;
  titlePath: string;
  refPath: string | null;
  measure: { path: string; label: string } | null;
  dimensions: readonly TalkDimension[];
  /** The date the monthly chart uses, and what it is called on screen. */
  time: { path: string; label: string } | null;
  /** A field with the values open | won | lost | dropped. */
  outcomePath: string | null;
  pivot: readonly [string, string] | null;
  /** Totals only make sense within one parent record (one tender's BOQ). */
  singleParentPath: string | null;
  /** Rows left out of every figure. */
  exclude?: { path: string; value: string };
  /** Cost and margin are added by the server for the in-app answer (costServer.ts), never through the shared data lists. */
  hasCost?: boolean;
  definitions: readonly string[];
};

const OUTCOMES = { open: "Open", won: "Won", lost: "Lost", dropped: "Dropped" };
const tenderStageLabels = Object.fromEntries(DEFAULT_TENDER_STAGES.map((s) => [s.value, s.label]));
const tenderStageColors = Object.fromEntries(DEFAULT_TENDER_STAGES.map((s) => [s.value, s.color ?? ""]).filter(([, v]) => v));
const MARGIN_RULE =
  "Cost is the unit cost recorded on a Bill of quantities line times its quantity. Margin is the line's amount less that cost, worked out only on lines that have a cost. A rate copied from a past bid has no cost, so its margin is unknown, not zero.";

export const TALK_MODELS: Record<string, TalkModel> = {
  tenders: {
    one: "tender", many: "tenders", titlePath: "title", refPath: "ref",
    measure: { path: "amount", label: "Value" },
    dimensions: [
      { key: "stage", path: "stage", label: "Stage", labels: tenderStageLabels, order: DEFAULT_TENDER_STAGES.map((s) => s.value), colors: tenderStageColors },
      { key: "client", path: "account_name", label: "Client" },
      { key: "portal", path: "portal", label: "Portal", labels: TENDER_PORTAL_LABEL as Record<string, string> },
    ],
    time: { path: "closed_at", label: "date closed" },
    outcomePath: "outcome",
    pivot: ["client", "stage"],
    singleParentPath: null,
    hasCost: true,
    definitions: [
      "Value is the tender deal's amount: the expected value until its Bill of quantities has lines, then the total of those lines.",
      "Win rate is won divided by won plus lost, counted by tender. Dropped and no-bid tenders do not count.",
      "Months use the date the tender was closed. A tender with no closing date is not in the monthly chart.",
      MARGIN_RULE,
    ],
  },
  opportunities: {
    one: "deal", many: "deals", titlePath: "title", refPath: "ref",
    measure: { path: "amount", label: "Value" },
    dimensions: [
      { key: "stage", path: "stage", label: "Stage" },
      { key: "client", path: "account_name", label: "Client" },
      { key: "outcome", path: "outcome", label: "Result", labels: OUTCOMES, order: ["open", "won", "lost", "dropped"] },
      { key: "source", path: "source", label: "Source" },
    ],
    time: { path: "closed_at", label: "date closed" },
    outcomePath: "outcome",
    pivot: ["client", "outcome"],
    singleParentPath: null,
    definitions: [
      "Value is the deal's amount.",
      "Win rate is won divided by won plus lost, counted by deal. Dropped deals do not count.",
      "Months use the date the deal was closed.",
    ],
  },
  tender_boq_lines: {
    one: "line", many: "lines", titlePath: "description", refPath: "item_no",
    measure: { path: "amount", label: "Amount" },
    dimensions: [
      { key: "source", path: "rate_source", label: "Price source", labels: PRICE_SOURCE_LABEL as Record<string, string> },
      { key: "status", path: "status", label: "Line status", labels: { priced: "Priced", unpriced: "Unpriced", stale: "Price out of date" }, order: ["priced", "stale", "unpriced"] },
      { key: "unit", path: "unit", label: "Unit" },
    ],
    time: null, outcomePath: null, pivot: null,
    singleParentPath: "tender_id",
    exclude: { path: "status", value: "removed" },
    hasCost: true,
    definitions: [
      "Amount is the line's quantity times our unit rate. Lines removed in a later revision of the Bill of quantities are left out.",
      "The price source says where the rate came from.",
      MARGIN_RULE,
    ],
  },
  // Counted, never summed: points are marks, not money.
  tender_requirements: {
    one: "requirement", many: "requirements", titlePath: "title", refPath: "tender_ref",
    measure: null,
    dimensions: [
      { key: "status", path: "status", label: "Status", labels: REQUIREMENT_STATUS_LABEL as Record<string, string>, order: REQUIREMENT_STATUSES },
      { key: "department", path: "department", label: "Department" },
      { key: "owner", path: "owner_name", label: "Owner" },
      { key: "mandatory", path: "mandatory", label: "Mandatory", labels: { true: "Mandatory", false: "Not mandatory" } },
      { key: "tender", path: "tender_ref", label: "Tender" },
    ],
    time: { path: "due_date", label: "due date" },
    outcomePath: null,
    pivot: ["department", "status"],
    singleParentPath: null,
    definitions: ["Each requirement counts once. Points are marks, not money.", "Months use the due date. A requirement with no due date is not in the monthly chart."],
  },
  tender_actions: {
    one: "action", many: "actions", titlePath: "title", refPath: "tender_ref",
    measure: null,
    dimensions: [
      { key: "status", path: "status", label: "Status", labels: ACTION_STATUS_LABEL as Record<string, string>, order: ["suggested", "open", "done"] },
      { key: "kind", path: "kind", label: "Kind", labels: ACTION_KIND_LABEL as Record<string, string> },
      { key: "department", path: "department", label: "Department" },
      { key: "owner", path: "owner_name", label: "Owner" },
      { key: "tender", path: "tender_ref", label: "Tender" },
    ],
    time: { path: "due_date", label: "due date" },
    outcomePath: null,
    pivot: ["department", "status"],
    singleParentPath: null,
    exclude: { path: "status", value: "dismissed" },
    definitions: ["Each line of a bid breakdown counts once. Dismissed lines are left out. Suggested means nobody has accepted it yet.", "Months use the due date. A line with no due date is not in the monthly chart."],
  },
  cases: {
    one: "case", many: "cases", titlePath: "equipment_label", refPath: "ref",
    measure: null,
    dimensions: [
      { key: "status", path: "status", label: "Status" },
      { key: "client", path: "account.name", label: "Client" },
      { key: "type", path: "type", label: "Type" },
      { key: "disposition", path: "disposition", label: "Disposition" },
    ],
    time: { path: "intake_at", label: "date opened" },
    outcomePath: null,
    pivot: ["client", "status"],
    singleParentPath: null,
    definitions: ["Each case counts once.", "Months use the date the case was opened."],
  },
};

export const talkModel = (object: string): TalkModel | null => (Object.prototype.hasOwnProperty.call(TALK_MODELS, object) ? TALK_MODELS[object] : null);
