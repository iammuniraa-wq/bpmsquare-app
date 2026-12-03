import { ACTION_KINDS, REQUIREMENT_STATUSES } from "@/lib/tender/technical/types";
import type { FieldSpec, ObjectSpec } from "./types";

// The four child objects of a tender's technical bid as Data Workbench families (bpmsquarecore 3b-4; docs/design/technical-bid.md):
// requirements, bid actions (the breakdown), schedule activities and the internal review register. Static specs like Tender WBS items.
//
// Import ADDS rows to a tender, found by its Deal ID or client tender number; a row that repeats one already there is skipped, so loading the
// same file twice adds nothing. Update matches on the row's own Record ID. The values are the stored codes, so an export loads straight back.
// The register amount is an internal cost allowance: it is in this staff-only export because the people who can export it see it on the
// Internal review screen. It is never in the v1 API or MCP.

const TENDER_REF: FieldSpec = {
  key: "tender_ref", label: "Tender", type: "ref", required: true, hint: "Deal ID (OPP-0044) or the client tender number of an existing tender",
  aliases: ["tender", "tender no", "tender number", "client tender number", "deal", "deal id", "opportunity"],
};
const OWNER: FieldSpec = { key: "owner_email", label: "Owner (email)", type: "email", hint: "Login email of a user of this workspace. No e-mail is sent to them by a file", aliases: ["owner", "owner email", "responsible", "assigned to"] };
const DEPARTMENT: FieldSpec = { key: "department", label: "Department", type: "text", hint: "Optional", aliases: ["dept", "discipline"] };
const DUE: FieldSpec = { key: "due_date", label: "Due date", type: "date", hint: "YYYY-MM-DD or DD/MM/YYYY", aliases: ["due", "deadline"] };
const SOME_TENDER = "(Deal ID or client tender number of an existing tender)";

export const TENDER_REQUIREMENTS_SPEC: ObjectSpec = {
  id: "tender_requirements",
  label: "Tender requirements",
  icon: "☑",
  description: "What the client asks the bidder to show on the technical bid of a tender, with points, owner and status.",
  dependsOn: ["opportunities"],
  fields: [
    TENDER_REF,
    { key: "title", label: "Requirement", type: "text", required: true, hint: "Up to 200 characters. A title already on the tender is skipped on Import", aliases: ["title", "requirement title", "criterion"] },
    { key: "points", label: "Points", type: "number", hint: "Evaluation points, 0 to 1000", aliases: ["marks", "weight", "score"] },
    { key: "mandatory", label: "Mandatory", type: "boolean", hint: "true or false", aliases: ["is mandatory", "must"] },
    DEPARTMENT,
    OWNER,
    DUE,
    { key: "status", label: "Status", type: "enum", options: REQUIREMENT_STATUSES, hint: "todo (not started), doing (in progress) or ready", aliases: ["state"] },
    { key: "answer_note", label: "Answer note", type: "longtext", hint: "How it is answered, up to 4000 characters", aliases: ["answer", "note", "notes"] },
    { key: "source_ref", label: "Source reference", type: "text", hint: "Clause or section in the client's documents", aliases: ["source", "clause", "reference"] },
    { key: "source_page", label: "Source page", type: "integer", hint: "Page number in the client's document", aliases: ["page"] },
  ],
  sampleRows: [
    { tender_ref: SOME_TENDER, title: "Method statement", points: "20", mandatory: "true", status: "todo" },
    { tender_ref: SOME_TENDER, title: "Similar projects in the last five years", points: "15", mandatory: "false", status: "todo" },
  ],
};

export const TENDER_BID_ACTIONS_SPEC: ObjectSpec = {
  id: "tender_bid_actions",
  label: "Tender bid actions",
  icon: "✓",
  description: "The lines of a complex tender's Bid breakdown: key facts, tasks, contract points, risks, questions and procurement.",
  dependsOn: ["opportunities"],
  fields: [
    TENDER_REF,
    { key: "kind", label: "Kind", type: "enum", required: true, options: ACTION_KINDS, hint: "fact, task, contract, risk, question or procurement. A requirement is added with Tender requirements", aliases: ["type", "category"] },
    { key: "title", label: "Title", type: "text", required: true, hint: "Up to 300 characters", aliases: ["action", "task", "item"] },
    { key: "detail", label: "Detail", type: "longtext", hint: "Up to 2000 characters", aliases: ["details", "description"] },
    // A new line is always open; what is decided is changed afterwards.
    { key: "status", label: "Status", type: "enum", options: ["suggested", "open", "done", "dismissed"], updateOnly: true, hint: "open, done or dismissed. suggested is only what an export shows for a line nobody has decided" },
    OWNER,
    DEPARTMENT,
    DUE,
    { key: "points", label: "Points", type: "number", updateOnly: true, hint: "Only on requirement lines", aliases: ["marks"] },
    { key: "mandatory", label: "Mandatory", type: "boolean", updateOnly: true, hint: "Only on requirement lines" },
  ],
  sampleRows: [
    { tender_ref: SOME_TENDER, kind: "task", title: "Collect the audited accounts" },
    { tender_ref: SOME_TENDER, kind: "question", title: "Confirm the site access hours" },
  ],
};

export const TENDER_SCHEDULE_ACTIVITIES_SPEC: ObjectSpec = {
  id: "tender_schedule_activities",
  label: "Tender schedule activities",
  icon: "▤",
  description: "The schedule and resources of a complex technical bid: each activity with its start week, duration, people and man-hours.",
  dependsOn: ["opportunities"],
  fields: [
    TENDER_REF,
    { key: "name", label: "Activity", type: "text", required: true, hint: "Up to 200 characters", aliases: ["activity name", "name", "task name"] },
    { key: "start_week", label: "Start week", type: "integer", required: true, hint: "1 to 520", aliases: ["start", "week"] },
    { key: "weeks", label: "Weeks", type: "integer", required: true, hint: "Duration, 1 to 520", aliases: ["duration", "duration weeks"] },
    { key: "people", label: "People", type: "integer", hint: "Direct workers", aliases: ["workers", "manpower", "headcount"] },
    { key: "man_hours", label: "Man-hours", type: "number", hint: "Direct man-hours", aliases: ["man hours", "manhours", "hours"] },
    { key: "equipment", label: "Equipment", type: "text", hint: "Up to 300 characters", aliases: ["plant"] },
    // How the row got there: a file always says "import", so it is never something a file sets.
    { key: "source", label: "Source", type: "text", exportOnly: true, hint: "planner, costing or import" },
  ],
  sampleRows: [
    { tender_ref: SOME_TENDER, name: "Mobilisation", start_week: "1", weeks: "2", people: "6", man_hours: "480" },
    { tender_ref: SOME_TENDER, name: "Erection", start_week: "3", weeks: "8", people: "14", man_hours: "4480", equipment: "Mobile crane" },
  ],
};

export const TENDER_BID_REGISTER_SPEC: ObjectSpec = {
  id: "tender_bid_register",
  label: "Tender internal review",
  icon: "⚑",
  description: "Internal only: department reviews, vendor deviations and risks of a complex technical bid, with their cost allowances.",
  dependsOn: ["opportunities"],
  fields: [
    TENDER_REF,
    { key: "kind", label: "Kind", type: "enum", required: true, options: ["review", "deviation", "risk"], hint: "review, deviation or risk. Not changed by an Update", aliases: ["type", "entry type"] },
    { key: "title", label: "Title", type: "text", required: true, hint: "Up to 300 characters", aliases: ["entry", "item"] },
    DEPARTMENT,
    { key: "status", label: "Status", type: "enum", options: ["todo", "doing", "done"], hint: "todo, doing or done (department reviews)" },
    { key: "cover", label: "How it is covered", type: "longtext", hint: "Deviations and risks, up to 1000 characters", aliases: ["cover", "mitigation"] },
    { key: "likelihood", label: "Likelihood", type: "enum", options: ["low", "medium", "high"], hint: "Risks: low, medium or high" },
    { key: "impact", label: "Impact", type: "enum", options: ["low", "medium", "high"], hint: "Risks: low, medium or high" },
    { key: "amount", label: "Allowance (internal)", type: "number", hint: "Deviations and risks. An internal cost figure: do not pass the file on to the client", aliases: ["allowance", "contingency", "amount"] },
    OWNER,
  ],
  sampleRows: [
    { tender_ref: SOME_TENDER, kind: "review", title: "Safety review", status: "todo" },
    { tender_ref: SOME_TENDER, kind: "risk", title: "Ground water at the pit", likelihood: "medium", impact: "high", amount: "5000" },
  ],
};

export const TENDER_TECHNICAL_SPECS = {
  tender_requirements: TENDER_REQUIREMENTS_SPEC,
  tender_bid_actions: TENDER_BID_ACTIONS_SPEC,
  tender_schedule_activities: TENDER_SCHEDULE_ACTIVITIES_SPEC,
  tender_bid_register: TENDER_BID_REGISTER_SPEC,
} as const;

export type TenderTechnicalObjectId = keyof typeof TENDER_TECHNICAL_SPECS;
export const TENDER_TECHNICAL_IDS = Object.keys(TENDER_TECHNICAL_SPECS) as TenderTechnicalObjectId[];

/** What an Update file may change. The tender is the parent and is not moved by a file; an entry's kind is read only to be checked. */
export const TENDER_TECHNICAL_UPDATE_KEYS: Record<TenderTechnicalObjectId, readonly string[]> = {
  tender_requirements: ["title", "points", "mandatory", "department", "owner_email", "due_date", "status", "answer_note", "source_ref", "source_page"],
  tender_bid_actions: ["kind", "title", "detail", "status", "owner_email", "department", "due_date", "points", "mandatory"],
  tender_schedule_activities: ["name", "start_week", "weeks", "people", "man_hours", "equipment"],
  tender_bid_register: ["kind", "title", "department", "status", "cover", "likelihood", "impact", "amount", "owner_email"],
};
