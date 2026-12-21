import type { FloorId } from "../floors";
import type { CoverageItem, ModuleDef, StepDef } from "../types";
import { cov, entityStep, line, manualStep, type EntitySpec } from "./kit";

// General ledger on Finance & Operations: three floors (foundation, general ledger, tax). Section 10.1 of docs/design/migration-2050.md.
// Lists, scopes, keys and required fields marked `verified` are READ from a live system (docs/design/migration-d365-facts.md, 2026-12-21).
// Everything else is UNVERIFIED: an entity name that is a guess, a key that was not read, a menu path. The reading job tries each name once;
// an item whose list does not answer stays by hand.

const FND = "Foundation", GL = "General ledger", TAX = "Tax";
const e = (floor: FloorId, group: string, o: Omit<EntitySpec, "floor" | "group">): StepDef => entityStep({ floor, group, ...o });
const CF = (field: string): { companyField: string } => ({ companyField: field });

// UNVERIFIED: the data type names of the number sequences a ledger needs, and the field names of the sequence list beyond what the facts file shows.
const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "General ledger questions", group: FND, floor: "fnd" },
  // ---- foundation
  e("fnd", FND, { id: "le", label: "Company", entity: "LegalEntity", set: "LegalEntities", keys: ["LegalEntityId"], scope: CF("LegalEntityId"), write: "never", verified: true }), // UNVERIFIED: the entity name
  e("fnd", FND, { id: "cur", label: "Currencies", entity: "Currency", set: "Currencies", keys: ["CurrencyCode"], scope: "shared", verified: true }),
  e("fnd", FND, { id: "ert", label: "Exchange rate types", entity: "ExchangeRateType", set: "ExchangeRateTypes", keys: ["Name"], scope: "shared", verified: true, after: ["gl:cur"] }),
  e("fnd", FND, { id: "erp", label: "Currency pairs", entity: "ExchangeRateCurrencyPair", set: "ExchangeRateCurrencyPairs", keys: ["FromCurrencyCode", "ToCurrencyCode", "ExchangeRateTypeName"], scope: "shared", verified: true, after: ["gl:ert"] }),
  e("fnd", FND, { id: "er", label: "Exchange rates", entity: "ExchangeRate", set: "ExchangeRates", keys: ["RateTypeName", "FromCurrency", "ToCurrency", "StartDate"], scope: "shared", verified: true, after: ["gl:erp"] }),
  e("fnd", FND, { id: "coa", label: "Chart of accounts", entity: "ChartOfAccounts", set: "ChartOfAccounts", keys: ["ChartOfAccounts"], scope: "shared", verified: true }),
  e("fnd", FND, { id: "mac", label: "Main account categories", entity: "MainAccountCategory", set: "MainAccountCategories", keys: ["ReferenceId"], required: ["MainAccountCategory"], scope: "shared", verified: true }),
  { id: "ma", kind: "object", object: "main_accounts", label: "Main accounts", group: FND, floor: "fnd", after: ["gl:coa", "gl:mac"] },
  e("fnd", FND, { id: "male", label: "Main accounts per company", entity: "MainAccountLegalEntity", set: "MainAccountLegalEntities", keys: ["MainAccountId", "ChartOfAccounts", "LegalEntityId"], scope: CF("LegalEntityId"), verified: true, after: ["gl:ma"] }),
  e("fnd", FND, { id: "dim", label: "Financial dimensions", entity: "DimensionAttribute", set: "DimensionAttributes", keys: ["DimensionName"], required: ["UseValuesFrom"], scope: "shared", write: "never", verified: true }),
  { id: "dimv", kind: "object", object: "dimension_values", label: "Dimension values", group: FND, floor: "fnd", after: ["gl:dim"] },
  e("fnd", FND, { id: "dims", label: "Dimension sets", entity: "FinancialDimensionSet", set: "FinancialDimensionSets", keys: ["Name"], scope: "shared", verified: true, after: ["gl:dim"] }),
  e("fnd", FND, { id: "as", label: "Account structures", entity: "AccountStructure", set: "AccountStructures", keys: ["AccountStructureName", "Status"], scope: "shared", write: "never", verified: true, after: ["gl:ma", "gl:dim"] }),
  e("fnd", FND, { id: "adv", label: "Advanced rules", entity: "AdvancedRule", set: "AdvancedRules", scope: "shared", after: ["gl:as"] }), // keys UNVERIFIED
  e("fnd", FND, { id: "dif", label: "Dimension format for integrations", entity: "DimensionIntegrationFormat", set: "DimensionIntegrationFormats", keys: ["DimensionFormatName", "DimensionFormatType"], scope: "shared", write: "never", verified: true, after: ["gl:dim"] }),
  e("fnd", FND, { id: "fy", label: "Fiscal calendar and years", entity: "FiscalYear", set: "FiscalYears", keys: ["LegalEntityId", "Calendar", "FiscalYear"], required: ["Status"], scope: "shared", write: "never", verified: true }),
  e("fnd", FND, {
    id: "led", label: "Ledger", entity: "Ledger", set: "Ledgers", keys: ["LegalEntityId"], required: ["FiscalCalendar", "AccountingCurrency", "ChartOfAccounts"], scope: CF("LegalEntityId"), shape: "one", verified: true,
    after: ["gl:le", "gl:coa", "gl:cur", "gl:fy", "gl:as"], // the read is verified, the write is UNVERIFIED (U3)
  }),
  e("fnd", FND, { id: "lfp", label: "Ledger calendar (open periods)", entity: "LedgerFiscalPeriod", set: "LedgerFiscalPeriods", keys: ["LedgerName", "Calendar", "YearName", "PeriodName"], scope: "shared", write: "never", verified: true, after: ["gl:led"] }),
  e("fnd", FND, { id: "cra", label: "Currency revaluation accounts", entity: "CurrencyRevaluationAccountV2", set: "CurrencyRevaluationAccountsV2", keys: ["CurrencyCode", "LegalEntityId", "Posting"], scope: CF("LegalEntityId"), verified: true, on: "foreign", after: ["gl:led", "gl:ma"] }),
  // UNVERIFIED: the entity name and the keys of the number sequence list (the list itself is read).
  e("fnd", FND, { id: "seq", label: "Number sequences", entity: "NumberSequencesV2Reference", set: "NumberSequencesV2References", scope: CF("ScopeValue"), write: "never", after: ["gl:le"], extra: [{ name: "NumberSequenceCode", label: "Number sequence code", type: "text" }] }),
  // ---- general ledger
  e("gl", GL, {
    id: "jn", label: "Journal names", entity: "JournalName", set: "JournalNames", keys: ["Name"], required: ["VoucherSeriesCode"], scope: "co", verified: true,
    perCompany: ["VoucherSeriesCode"], refs: [{ field: "VoucherSeriesCode", item: "gl:seq", match: "NumberSequenceCode" }], after: ["gl:seq", "gl:led"],
  }),
  e("gl", GL, { id: "jc", label: "Journal controls", entity: "JournalControl", set: "JournalControls", scope: "co", after: ["gl:jn"] }), // keys UNVERIFIED
  e("gl", GL, { id: "acp", label: "Accrual schemes", entity: "AccrualPlan", set: "AccrualPlans", scope: "shared" }), // keys UNVERIFIED
  manualStep("glhand", "Set by hand in D365", GL, "gl", [
    // UNVERIFIED: every menu path below.
    { id: "sysacc", label: "Accounts for automatic transactions", detail: "Ledger accounts D365 posts to by itself", d365: "General ledger > Ledger setup > Accounts for automatic transactions" },
    { id: "interco", label: "Intercompany accounting", detail: "How the companies post to each other", d365: "General ledger > Ledger setup > Intercompany accounting", on: "interco" },
    { id: "glpar", label: "General ledger parameters", detail: "Ledger posting and journal defaults", d365: "General ledger > Ledger setup > General ledger parameters" },
    { id: "ddesc", label: "Default descriptions", detail: "Text that new postings start with", d365: "General ledger > Ledger setup > Default descriptions" },
    { id: "glwf", label: "Journal approval workflow", detail: "Who approves a journal before it posts", d365: "General ledger > Setup > General ledger workflows", on: "approval" },
    { id: "yearend", label: "Year-end close set-up", detail: "Closing accounts and the year-end routine", d365: "General ledger > Periodic tasks > Year-end close" },
  ]),
  { id: "tb", kind: "object", object: "ledger_balances", label: "Opening balances", group: GL, floor: "gl", cutover: true, after: ["gl:jn", "gl:ma", "gl:dimv", "gl:as"] },
  { id: "hist", kind: "object", object: "ledger_history", label: "Ledger history", group: GL, floor: "gl", cutover: true, on: "history", after: ["gl:tb"] },
  { id: "glrec", kind: "reconcile", label: "Trial balance: debit = credit = old system", group: "Sign-off", floor: "gl" },
  // ---- tax
  e("tax", TAX, { id: "taxa", label: "Sales tax authorities", entity: "TaxAuthority", set: "TaxAuthorities", keys: ["TaxAuthorityCode"], scope: "co", verified: true, on: "vat" }),
  e("tax", TAX, {
    id: "taxp", label: "Settlement periods", entity: "TaxPeriodHead", set: "TaxPeriodHeads", keys: ["TaxPeriodId"], required: ["TaxAuthority"], scope: "co", verified: true, on: "vat", after: ["gl:taxa"],
    lines: line("TaxPeriod", "TaxPeriods", ["TaxPeriodId", "FromDate", "ToDate"], "co"),
  }),
  e("tax", TAX, { id: "taxpg", label: "Ledger posting groups", entity: "TaxPostingGroupV2", set: "TaxPostingGroupsV2", keys: ["TaxPostingGroupCode"], scope: "co", verified: true, on: "vat", after: ["gl:ma"] }),
  e("tax", TAX, {
    id: "taxc", label: "Sales tax codes", entity: "TaxCode", set: "TaxCodes", keys: ["TaxCode"], scope: "co", verified: true, on: "vat", after: ["gl:taxp", "gl:taxpg"],
    lines: line("TaxCodeValueV2", "TaxCodeValuesV2", ["TaxCodeId", "FromDate", "ToDate", "MinimumLimit", "MaximumLimit"], "co"),
  }),
  e("tax", TAX, {
    id: "taxg", label: "Sales tax groups", entity: "TaxGroup", set: "TaxGroups", keys: ["TaxGroupCode"], scope: "co", verified: true, on: "vat", after: ["gl:taxc"],
    lines: line("TaxGroupDetail", "TaxGroupDetails", ["TaxCode", "TaxGroupId"], "co"),
  }),
  e("tax", TAX, {
    id: "taxig", label: "Item sales tax groups", entity: "TaxItemGroupHeading", set: "TaxItemGroupHeadings", keys: ["TaxItemGroup"], scope: "co", verified: true, on: "vat", after: ["gl:taxc"],
    lines: line("TaxItemGroup", "TaxItemGroups", ["TaxItemGroupCode", "TaxCodeId"], "co"),
  }),
  e("tax", TAX, { id: "taxex", label: "Exempt codes", entity: "TaxExemptCode", set: "TaxExemptCodes", scope: "co", on: "vat" }), // keys UNVERIFIED
  manualStep("taxhand", "Set by hand in D365", TAX, "tax", [
    // UNVERIFIED: every menu path below.
    { id: "taxpar", label: "Sales tax parameters", detail: "Tax calculation defaults", d365: "Tax > Setup > Tax configuration > Sales tax parameters" },
    { id: "taxreg", label: "Company tax registration number", detail: "The number printed on invoices", d365: "Organization administration > Organizations > Legal entities" },
    { id: "wht", label: "Withholding tax", detail: "Tax withheld from vendor payments", d365: "Tax > Setup > Withholding tax", on: "wht" },
  ], { on: "vat" }),
];

const GLP = "General ledger > Chart of accounts", CUR = "General ledger > Currencies", CAL = "General ledger > Calendars", LS = "General ledger > Ledger setup", JS = "General ledger > Journal setup";
const TX = "Tax > Indirect taxes > Sales tax", NS = "Organization administration > Number sequences";
const L = cov; // UNVERIFIED: the menu paths of this module
const coverage: CoverageItem[] = [
  L("le", "Company", "Organization administration > Organizations", { state: "load", step: "le" }),
  L("cur", "Currencies", CUR, { state: "load", step: "cur" }),
  L("ert", "Exchange rate types", CUR, { state: "load", step: "ert" }),
  L("erp", "Currency pairs", CUR, { state: "load", step: "erp" }),
  L("er", "Exchange rates", CUR, { state: "load", step: "er" }),
  L("coa", "Chart of accounts", GLP, { state: "load", step: "coa" }),
  L("mac", "Main account categories", GLP, { state: "load", step: "mac" }),
  L("ma", "Main accounts", GLP, { state: "load", step: "ma" }),
  L("male", "Main accounts per company", GLP, { state: "load", step: "male" }),
  L("dim", "Financial dimensions", "General ledger > Chart of accounts > Dimensions", { state: "load", step: "dim" }),
  L("dimv", "Dimension values", "General ledger > Chart of accounts > Dimensions", { state: "load", step: "dimv" }),
  L("dims", "Dimension sets", "General ledger > Chart of accounts > Dimensions", { state: "load", step: "dims" }),
  L("as", "Account structures", GLP, { state: "load", step: "as" }),
  L("adv", "Advanced rules", GLP, { state: "load", step: "adv" }),
  L("dif", "Dimension format for integrations", "General ledger > Chart of accounts > Dimensions", { state: "load", step: "dif" }),
  L("fy", "Fiscal calendar and years", CAL, { state: "load", step: "fy" }),
  L("led", "Ledger", LS, { state: "load", step: "led" }),
  L("lfp", "Ledger calendar (open periods)", LS, { state: "load", step: "lfp" }),
  L("cra", "Currency revaluation accounts", LS, { state: "ifYes", step: "cra", question: "foreign" }),
  L("seq", "Number sequences", NS, { state: "load", step: "seq" }),
  L("jn", "Journal names", JS, { state: "load", step: "jn" }),
  L("jc", "Journal controls", JS, { state: "load", step: "jc" }),
  L("acp", "Accrual schemes", "General ledger > Setup", { state: "load", step: "acp" }),
  L("sysacc", "Accounts for automatic transactions", LS, { state: "manual", step: "glhand", tick: "sysacc" }),
  L("interco", "Intercompany accounting", LS, { state: "manual", step: "glhand", tick: "interco" }),
  L("glpar", "General ledger parameters", LS, { state: "manual", step: "glhand", tick: "glpar" }),
  L("ddesc", "Default descriptions", LS, { state: "manual", step: "glhand", tick: "ddesc" }),
  L("glwf", "Journal approval workflow", "General ledger > Setup", { state: "manual", step: "glhand", tick: "glwf" }),
  L("tb", "Opening balances", "General ledger > Journal entries", { state: "load", step: "tb" }),
  L("hist", "Ledger history", "General ledger > Journal entries", { state: "ifYes", step: "hist", question: "history" }),
  L("glrec", "Trial balance: debit = credit = old system", "Sign-off", { state: "load", step: "glrec" }),
  L("taxa", "Sales tax authorities", TX, { state: "ifYes", step: "taxa", question: "vat" }),
  L("taxp", "Settlement periods", TX, { state: "ifYes", step: "taxp", question: "vat" }),
  L("taxpg", "Ledger posting groups", TX, { state: "ifYes", step: "taxpg", question: "vat" }),
  L("taxc", "Sales tax codes", TX, { state: "ifYes", step: "taxc", question: "vat" }),
  L("taxg", "Sales tax groups", TX, { state: "ifYes", step: "taxg", question: "vat" }),
  L("taxig", "Item sales tax groups", TX, { state: "ifYes", step: "taxig", question: "vat" }),
  L("taxex", "Exempt codes", TX, { state: "ifYes", step: "taxex", question: "vat" }),
  L("taxpar", "Sales tax parameters", TX, { state: "manual", step: "taxhand", tick: "taxpar" }),
  L("taxreg", "Company tax registration number", TX, { state: "manual", step: "taxhand", tick: "taxreg" }),
  L("wht", "Withholding tax", "Tax > Setup > Withholding tax", { state: "manual", step: "taxhand", tick: "wht" }),
  // Nothing is silently left out.
  L("alloc", "Allocation rules", LS, { state: "notUsed", reason: "Allocation rules are not part of this migration; they can be set up in D365 when the client asks for it." }),
  L("postdef", "Posting definitions", LS, { state: "notUsed", reason: "Posting definitions are not part of this migration; they can be set up in D365 when the client asks for it." }),
  L("dimdef", "Financial dimension default templates", "General ledger > Chart of accounts > Dimensions", { state: "notUsed", reason: "Dimension default templates are not part of this migration; they can be set up in D365 when the client asks for it." }),
  L("budplan", "Budget planning", "Budgeting", { state: "notUsed", reason: "Budget planning is not part of this migration; it can be set up in D365 when the client asks for it." }),
  L("reasons", "Financial reason codes", "General ledger > Setup", { state: "otherModule", module: "Accounts receivable" }),
  L("daily", "Journals, periodic tasks and inquiries", "General ledger > Journal entries, Periodic tasks, Inquiries and reports", { state: "dailyWork" }),
  L("yearend", "Year-end close set-up", "General ledger > Periodic tasks > Year-end close", { state: "manual", step: "glhand", tick: "yearend" }),
];

const YN = ["Yes", "No"];
export const GL_MODULE: ModuleDef = {
  id: "gl", label: "General ledger", frd: "3", find: "general ledger, chart of accounts, financial dimensions, currencies, ledger, journals, tax", available: true, targets: ["fo"],
  // UNVERIFIED: the sequences a ledger needs. Not listed here so the older prerequisite check does not call them missing; the `seq` item reads the list.
  sequences: [],
  coverage, prereqs: [],
  questions: [
    {
      key: "dimorder", group: "Dimensions", label: "Which order do the financial dimensions take?", options: ["As in D365 today", "As in the document"], find: "the order of the financial dimensions in the account string",
      infer: { item: "gl:dif", kind: "any", yes: "As in D365 today", no: "As in the document" }, standard: "As in D365 today",
    },
    { key: "foreign", group: "Currencies", label: "Postings in foreign currencies?", options: YN, find: "postings in foreign currencies and their revaluation", infer: { item: "gl:cra", kind: "any", yes: "Yes", no: "No" }, standard: "Yes" },
    { key: "vat", group: "Tax", label: "Does the company charge VAT?", options: YN, find: "VAT or sales tax charged on sales and purchases", infer: { item: "gl:taxc", kind: "any", yes: "Yes", no: "No" }, standard: "Yes" },
    { key: "wht", group: "Tax", label: "Withholding tax on vendor payments?", options: YN, find: "withholding tax on payments to vendors", standard: "No" },
    { key: "interco", group: "Companies", label: "Do the companies post to each other?", options: YN, find: "intercompany postings between the companies", ask: "always", manyTargets: true, standard: "Yes" },
    { key: "history", group: "Opening balances", label: "Bring ledger history, or only the balances?", options: ["Only the balances", "Balances and monthly history"], find: "whether ledger history or only opening balances move", ask: "always", standard: "Only the balances", offWhen: ["Only the balances"] },
    { key: "approval", group: "Journals", label: "Must journals be approved before posting?", options: YN, find: "approval of journals before they are posted", standard: "No" },
    {
      key: "ledger", group: "Companies", label: "Fill the empty fields of the ledger from the source company?", options: ["Fill the empty fields", "Leave the ledger as it is"], find: "the ledger of a company that exists but is not complete",
      ask: "always", per: { emptyRequired: "gl:led" },
    },
  ],
  steps,
};
