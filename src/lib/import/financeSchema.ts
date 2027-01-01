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

export const FIN_OPEN_ITEMS_IMPORT_SPEC: ObjectSpec = {
  id: "fin_open_items_import",
  label: "Open customer and supplier items",
  icon: "⇆",
  description: "What customers and suppliers owed on go-live, one row per document. Posted against opening balance equity.",
  dependsOn: ["fin_accounts"],
  fields: [
    { key: "party_type", label: "Customer or supplier", type: "enum", options: ["customer", "supplier"], required: true, hint: "Who owes whom", aliases: ["type"] },
    { key: "party", label: "Name", type: "ref", required: true, hint: "Account or supplier name, or its ref", aliases: ["customer", "supplier", "account", "account_name"] },
    { key: "doc_ref", label: "Document number", type: "text", required: true, hint: "The old system's invoice or bill number", aliases: ["invoice", "bill", "document", "ref"] },
    { key: "doc_date", label: "Document date", type: "date", required: true, hint: "Date on the document" },
    { key: "due_date", label: "Due date", type: "date", hint: "Defaults to the document date" },
    { key: "amount", label: "Amount still open", type: "number", required: true, hint: "Negative for a credit or an advance" },
  ],
  sampleRows: [{ party_type: "customer", party: "Al Noor Contracting", doc_ref: "OLD-1042", doc_date: "2026-11-20", due_date: "2026-12-20", amount: "18500" }],
};

export const SUPPLIER_BILLS_SPEC: ObjectSpec = {
  id: "supplier_bills",
  label: "Supplier bills",
  icon: "⎘",
  description: "Makes draft bills, one per bill number. Each is matched and posted on its own screen.",
  dependsOn: ["suppliers", "fin_accounts"],
  fields: [
    { key: "bill_no", label: "Bill number", type: "text", required: true, hint: "Rows with the same number make one bill", aliases: ["bill", "voucher"] },
    { key: "supplier_name", label: "Supplier", type: "ref", required: true, hint: "Name of an existing supplier", aliases: ["supplier", "vendor"] },
    { key: "supplier_ref", label: "Supplier invoice number", type: "text", hint: "The supplier's own number", aliases: ["invoice no", "vendor invoice"] },
    { key: "bill_date", label: "Bill date", type: "date", required: true, hint: "Date on the supplier's invoice" },
    { key: "due_date", label: "Due date", type: "date", hint: "Empty: payment terms from Settings" },
    { key: "description", label: "Line text", type: "text", required: true, hint: "What was bought" },
    { key: "account_code", label: "Expense account code", type: "ref", required: true, hint: "Code of a ledger account", aliases: ["account", "gl code"] },
    { key: "qty", label: "Quantity", type: "number", hint: "Default 1" },
    { key: "rate", label: "Rate", type: "number", required: true, hint: "Price per unit, without VAT" },
    { key: "vat_category", label: "VAT category", type: "enum", options: ["S", "Z", "E", "O"], hint: "S standard, Z zero, E exempt, O out of scope" },
    { key: "cost_centre", label: "Cost centre", type: "text", hint: "Optional cost centre code" },
    out("ref", "Number"), out("status", "Status"), out("total", "Total"),
  ],
  sampleRows: [{ bill_no: "1", supplier_name: "Gulf Cement Co", supplier_ref: "INV-88120", bill_date: "2027-01-10", description: "Office rent January", account_code: "6010", qty: "1", rate: "12500", vat_category: "S" }],
};

export const FIN_PAYMENTS_SPEC: ObjectSpec = {
  id: "fin_payments",
  label: "Receipts and payments",
  icon: "⇄",
  description: "Export only: a payment is posted with its allocations in one step on its own screen.",
  dependsOn: [],
  fields: [
    out("ref", "Number"), out("direction", "Direction"), out("payment_date", "Date"), out("party", "Customer or supplier"),
    out("amount", "Amount"), out("charges", "Bank charges"), out("method", "Method"), out("reference", "Reference"),
    out("bank_account", "Bank account"), out("status", "Status"),
  ],
  sampleRows: [],
};

export const FIN_EXCHANGE_RATES_SPEC: ObjectSpec = {
  id: "fin_exchange_rates",
  label: "Exchange rates",
  icon: "¤",
  description: "Base currency for one unit of a foreign currency, per date.",
  dependsOn: [],
  fields: [
    { key: "currency", label: "Currency", type: "text", required: true, hint: "Three-letter code, not the base currency", aliases: ["ccy", "currency code"] },
    { key: "rate_date", label: "Date", type: "date", required: true, hint: "The day the rate applies from", aliases: ["date", "effective date"] },
    { key: "rate", label: "Rate", type: "number", required: true, hint: "Base currency for one unit", aliases: ["exchange rate", "fx rate"] },
  ],
  sampleRows: [{ currency: "USD", rate_date: "2027-01-01", rate: "3.75" }],
};
