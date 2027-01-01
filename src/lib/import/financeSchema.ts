import type { FieldSpec, ObjectSpec } from "./types";

// Data Workbench specs of Finance that are not built from field-config (design 14.4). Fixed shape.
// Ledger accounts are the exception (registry object fin_account, with custom fields).

const out = (key: string, label: string): FieldSpec => ({ key, label, type: "text", exportOnly: true, hint: label });

export const FIN_COST_CENTRES_SPEC: ObjectSpec = {
  id: "fin_cost_centres",
  label: "Cost centres",
  icon: "◔",
  description: "Where income and cost are reported.",
  dependsOn: [],
  fields: [
    { key: "code", label: "Code", type: "text", required: true, hint: "Unique code", aliases: ["cost centre", "cc"] },
    { key: "name", label: "Name", type: "text", required: true, hint: "Name" },
    { key: "active", label: "Active", type: "enum", options: ["true", "false"], hint: "false hides it from new postings" },
  ],
  sampleRows: [{ code: "SALES", name: "Sales department", active: "true" }],
};

export const FIN_OPENING_BALANCES_SPEC: ObjectSpec = {
  id: "fin_opening_balances",
  label: "Opening balances",
  icon: "⚖",
  description: "One opening entry dated the day before go-live. Customer and supplier balances come with open items.",
  dependsOn: ["fin_accounts"],
  fields: [
    { key: "account_code", label: "Account code", type: "ref", required: true, hint: "Code of a ledger account", aliases: ["account", "gl code", "main account"] },
    { key: "debit", label: "Debit", type: "number", hint: "Debit balance", aliases: ["dr"] },
    { key: "credit", label: "Credit", type: "number", hint: "Credit balance", aliases: ["cr"] },
    { key: "cost_centre", label: "Cost centre", type: "text", hint: "Optional cost centre code" },
    { key: "description", label: "Description", type: "text", hint: "Optional line text" },
  ],
  sampleRows: [{ account_code: "1010", debit: "250000", credit: "" }, { account_code: "3000", debit: "", credit: "250000" }],
};

export const FIN_JOURNALS_SPEC: ObjectSpec = {
  id: "fin_journals",
  label: "Journals",
  icon: "≣",
  description: "Makes draft journals, one per journal number. Each is approved and posted on its own screen.",
  dependsOn: ["fin_accounts"],
  fields: [
    { key: "journal_no", label: "Journal number", type: "text", required: true, hint: "Rows with the same number make one journal", aliases: ["journal", "voucher"] },
    { key: "journal_date", label: "Date", type: "date", required: true, hint: "Posting date" },
    { key: "description", label: "Description", type: "text", hint: "Journal text" },
    { key: "account_code", label: "Account code", type: "ref", required: true, hint: "Code of a ledger account", aliases: ["account", "gl code"] },
    { key: "debit", label: "Debit", type: "number", hint: "Debit amount", aliases: ["dr"] },
    { key: "credit", label: "Credit", type: "number", hint: "Credit amount", aliases: ["cr"] },
    { key: "cost_centre", label: "Cost centre", type: "text", hint: "Optional cost centre code" },
    { key: "line_description", label: "Line text", type: "text", hint: "Optional line text" },
    out("ref", "Number"), out("status", "Status"),
  ],
  sampleRows: [
    { journal_no: "1", journal_date: "2027-01-31", description: "Rent accrual", account_code: "6010", debit: "12500" },
    { journal_no: "1", journal_date: "2027-01-31", description: "Rent accrual", account_code: "2030", credit: "12500" },
  ],
};
