import type { CoverageItem, ManualItem, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, WORKFLOW, type EntitySpec } from "./kit";

// Workflows and approvals on Finance & Operations (docs/design/migration-inventory-fa.md, section 6). READ ONLY: no supported list writes a workflow, and
// the cockpit never writes or activates one. A workflow moves by D365's own export (in the source company) and import (in the new one), with
// "Do not activate"; the owner activates it in D365. This floor lists what D365 holds, checks what the workflows point at, and ticks each copy.
// UNVERIFIED: every name below except the list `Workflows` (its name, type and company fields were not read), and every menu path.

const SET = "Approvals";
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
/** A list that is only read: what D365 holds, never written. */
const read = (o: Omit<EntitySpec, "group" | "write" | "on">): StepDef =>
  entityStep({ group: SET, write: "never", on: "scope", ...o, signals: o.signals ?? { names: [words(o.label)], headings: [] } });

const HOW = "Export in the source company, import in the new one, choose Do not activate. Do not import over a workflow the new company has.";
const tick = (id: string, label: string, d365: string, lists: string): ManualItem => ({ id, label, detail: `${HOW} Conditions often name ${lists}.`, d365, assist: WORKFLOW });
const PROC = "Procurement and sourcing > Setup > Procurement and sourcing workflows";
const AP = "Accounts payable > Setup > Accounts payable workflows";
const TYPES: ManualItem[] = [
  tick("pr", "Purchase requisitions", PROC, "amounts and procurement categories"),
  tick("po", "Purchase orders", PROC, "amounts, vendor groups and sites"),
  tick("vinv", "Vendor invoices", AP, "amounts and vendor groups"),
  tick("vinvl", "Vendor invoice lines", AP, "amounts and project groups"),
  tick("vjn", "Vendor invoice journals", AP, "journal names"),
  tick("vpay", "Vendor payment journals", AP, "journal names and amounts"),
  tick("exp", "Expense reports", "Expense management > Setup > Expense management workflows", "amounts and expense categories"),
  tick("invjn", "Inventory journals", "Inventory management > Setup > Inventory management workflows", "journal names and warehouses"),
  tick("fajn", "Fixed asset journals", "Fixed assets > Setup > Fixed asset workflows", "journal names and asset groups"),
  tick("bud", "Budget register entries", "Budgeting > Setup > Budgeting workflows", "budget codes and amounts"),
  tick("vend", "Vendor changes", AP, "vendor groups"),
];

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Approval questions", group: SET },
  // Read as one list for every company until its company field is read on UAT; then `scope` becomes that field.
  read({ id: "list", tip: "whyWorkflow", label: "Workflows in D365", entity: "Workflow", set: "Workflows", scope: "shared" }),
  read({ id: "usr", label: "Users", entity: "SystemUser", set: "SystemUsers", scope: "shared" }),
  read({ id: "ugrp", label: "User groups", entity: "UserGroup", set: "UserGroups", scope: "shared" }),
  read({ id: "urole", label: "Security roles per user and company", entity: "SecurityUserRole", alt: ["SecurityUserRoleOrganization"], set: "SecurityUserRoles", scope: "shared" }),
  // Approvers by reporting line or position, and whether they are employed in the new company, are answered on the People floor.
  manualStep("types", "Copy each workflow", SET, undefined, TYPES, { on: "scope", after: ["hr:emp", "hr:phier"] }),
  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // D365 offers no list for work item queues (read 2026-12-29).
    { id: "queue", label: "Work item queues", detail: "Queues a workflow assigns to; recreate the ones the copied workflows name.", d365: "Organization administration > Setup > Workflow > Work item queues" },
    { id: "limits", label: "Signing limits", detail: "Per company; who may approve how much.", d365: "Procurement and sourcing > Setup > Policies > Signing limit policies" },
    { id: "policy", label: "Purchasing policies", detail: "The policy picks the requisition workflow per company.", d365: "Procurement and sourcing > Setup > Policies > Purchasing policies" },
    { id: "mail", label: "Notification e-mail templates", detail: "The mail a workflow sends to the approver.", d365: "Organization administration > Setup > Organization email templates" },
    { id: "deleg", label: "Delegation", detail: "Who approves when the approver is away.", d365: "Common > Work items > Work items assigned to me > Delegate" },
    { id: "jnswitch", label: "Approval switch on journal names", detail: "Each journal name that needs approval chooses its workflow in the new company.", d365: "General ledger > Journal setup > Journal names" },
  ], { on: "scope", after: ["wf:types"] }),
  manualStep("act", "Activate in D365 (owner)", SET, undefined, [
    { id: "act", label: "Activate each imported workflow", detail: "Only the owner activates, in D365, when the new company starts.", d365: "Each module's workflow page > Versions > Make active", assist: { later: true, why: "whyActivate" } },
  ], { on: "scope", after: ["wf:types"] }),
];

const L = cov;
const ifYes = (id: string, label: string, path: string) => L(id, label, path, { state: "ifYes", step: id, question: "scope" });
const coverage: CoverageItem[] = [
  ifYes("list", "Workflows", "Each module > Setup > Workflows"),
  ifYes("usr", "Users", "System administration > Users > Users"),
  ifYes("ugrp", "User groups", "System administration > Users > User groups"),
  ifYes("urole", "Security roles per user", "System administration > Users > Users > Roles"),
  L("hand-queue", "Work item queues", "Organization administration > Setup > Workflow > Work item queues", { state: "manual", step: "hand", tick: "queue" }),
  ...TYPES.map((i) => L(`types-${i.id}`, `${i.label} workflow`, i.d365, { state: "assist", step: "types", tick: i.id })),
  L("hand-limits", "Signing limits", "Procurement and sourcing > Setup > Policies", { state: "manual", step: "hand", tick: "limits" }),
  L("hand-policy", "Purchasing policies", "Procurement and sourcing > Setup > Policies", { state: "manual", step: "hand", tick: "policy" }),
  L("hand-mail", "Notification e-mail templates", "Organization administration > Setup", { state: "manual", step: "hand", tick: "mail" }),
  L("hand-deleg", "Delegation", "Common > Work items", { state: "manual", step: "hand", tick: "deleg" }),
  L("hand-jnswitch", "Approval switch on journal names", "General ledger > Journal setup > Journal names", { state: "manual", step: "hand", tick: "jnswitch" }),
  L("act-act", "Activate the workflows", "Each module > Setup > Workflows", { state: "assist", step: "act", tick: "act" }),
  L("glwf", "Ledger journal workflows", "General ledger > Setup > General ledger workflows", { state: "otherModule", module: "General ledger" }),
  L("arwf", "Receivables workflows", "Accounts receivable > Setup > Accounts receivable workflows", { state: "otherModule", module: "Accounts receivable" }),
  L("pmawf", "Project budget, timesheet, project journal, invoice proposal and change order workflows", "Project management and accounting > Setup > Project management and accounting workflows", { state: "otherModule", module: "Project management and accounting" }),
  L("approvers", "Approvers by reporting line or position, and their employment in the new company", "Human resources > Positions", { state: "otherModule", module: "Human resources" }),
  L("daily", "Work items and workflow history", "Common > Work items", { state: "dailyWork" }),
];

const COPY = "Copy", LEAVE = "Leave out";
const questions: Question[] = [
  {
    key: "scope", group: "Approvals", label: "Approval workflows", title: "Copy the approval workflows?", ask: "always",
    options: [COPY, LEAVE], offWhen: [LEAVE], standard: COPY,
    find: "approval workflows, purchase requisition approval, purchase order approval, vendor invoice approval, journal approval, expense approval, approvers and limits",
  },
];

export const WF_MODULE: ModuleDef = {
  id: "wf", label: "Workflows and approvals", frd: "", find: "workflows, approvals, approval workflow, approvers, work item queues", available: true, targets: ["fo"],
  sequences: [],
  coverage,
  prereqs: [],
  questions,
  steps,
};
