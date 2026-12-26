import type { Assist, CoverageItem, EntityDef, EntityField, ManualItem, ModuleDef, PrefillRow, Question, StepDef } from "../types";
import { cov, entityStep, line, manualStep, type EntitySpec } from "./kit";

// Accounts receivable on Finance & Operations (section 10.2 of docs/design/migration-2050.md, corrected from docs/design/migration-d365-facts.md).
// An item marked `verified` has its entity, list, keys and scope READ from a live system on 2026-12-21. Everything else is UNVERIFIED: the field names
// that are guesses, the entity names of items D365 showed only as a list name, and the menu paths. The reading job tries each name once; an item whose
// list does not answer is set by hand. The order of `steps` is the order of the definition; the load order follows `after`.

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const b = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "bool", ...o });

/** The entity a copy treats an object step as (docs/design/migration-d365-facts.md). */
const asEntity = (s: Omit<EntitySpec, "id" | "label" | "group">): EntityDef => (entityStep({ id: "x", label: "x", group: "x", ...s }) as Extract<StepDef, { kind: "entity" }>).entity;

const YN = ["Yes", "No"];
// The by-hand lists of the facts file.
const READ_GAPS = "2026-12-26";
// UNVERIFIED: the field that names a workflow (only the list and its key were read).
const WORKFLOW: Assist = { read: { set: "Workflows", scope: "shared", verified: false }, check: { kind: "match", on: ["Name"] }, why: "whyWorkflow" };
const SET = "AR set-up";
const MASTERS = "AR masters";
const OPENING = "Opening balances";
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const CF = (field: string): { companyField: string } => ({ companyField: field });

type Codes = Omit<EntitySpec, "group" | "floor" | "label" | "id" | "entity"> & { description?: string | null; /** UNVERIFIED: a key field name that is only a guess (the older templates use it). */ guessKey?: string };
/** A list of codes. `Description` is an UNVERIFIED field name that the older template shows until the field list is read. */
const codes = (id: string, label: string, part: string | undefined, entity: string, o: Codes = {}): StepDef => {
  const key = o.keys?.[0];
  const { description, guessKey, ...rest } = o;
  const desc = description === null ? [] : [t(description ?? "Description", "Description", { max: 60 })];
  const guess = guessKey ? [t(guessKey, guessKey.replace(/([a-z])([A-Z])/g, "$1 $2"), { key: true, required: true, max: 20 })] : [];
  return entityStep({
    id, label, group: SET, part, entity, scope: "co", ...rest,
    extra: [...guess, ...(rest.extra ?? []), ...desc],
    signals: rest.signals ?? { names: [words(label)], headings: key ? [key.toLowerCase()] : [] },
  });
};

// UNVERIFIED: the value of Unit ("Day") and that Interval is the length of one bucket (30, 30, 30, 90 = 30 / 60 / 90 / 180).
const bucket = (when: string, i: number, interval: number): PrefillRow => ({ when: { key: "aging", is: when }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", LineNum: String(i), Period: String(i), Unit: "Day", Interval: String(interval) } });
const AGING: PrefillRow[] = [
  ...[30, 30, 30, 90].map((v, i) => bucket("30 / 60 / 90 / 180 / 180+", i + 1, v)),
  ...[30, 30, 30].map((v, i) => bucket("30 / 60 / 90 / 90+", i + 1, v)),
];

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "AR questions", group: SET },
  {
    id: "terms", part: "Payments setup", kind: "object", object: "payment_terms", copyAs: asEntity({ entity: "PaymentTerm", set: "PaymentTerms", keys: ["Name"], scope: "co", verified: true, extra: [t("Description", "Description", { max: 60 })] }), label: "Terms of payment", group: SET, section: "6.1", needs: [],
    signals: { names: ["terms?.?of.?payment", "payment.?terms?"], headings: ["paymenttermid", "paymtermid", "termsofpayment", "numberofdays", "numofdays", "paymentmethod"] },
  },
  codes("mop", "Methods of payment", "Payments setup", "CustomerPaymentMethod", {
    set: "CustomerPaymentMethods", keys: ["Name"], verified: true, after: ["gl:ma"], section: "6.1",
    // UNVERIFIED: the length 10 (the older template used it for the code).
    keyMax: 10,
    extra: [t("PaymentType", "Payment type"), t("PaymentStatus", "Payment status"), t("AccountType", "Account type"), t("PaymentAccount", "Payment account"), b("BridgingPosting", "Bridging posting"), b("CloseOnPostedInvoice", "Close on posted invoice")],
    signals: { names: ["(methods?|modes?).?of.?payment", "payment.?(methods?|modes?)"], headings: ["methodofpayment", "paymmode", "paymenttype", "paymentstatus"] },
  }),
  codes("payd", "Payment days", "Payments setup", "PaymentDay", { set: "PaymentDays", keys: ["Name", "Frequency", "DayOfWeek", "DayOfMonth"], verified: true, description: null }),
  codes("psch", "Payment schedules", "Payments setup", "PaymentSchedule", { set: "PaymentSchedules", keys: ["Name"], verified: true, on: "instalments" }),
  codes("cdisc", "Cash discounts", "Payments setup", "CashDiscount", { set: "CashDiscounts", keys: ["CashDiscountCode"], verified: true, on: "cashdisc", after: ["gl:ma"], extra: [n("Percent", "Percent"), n("NumberOfDays", "Days")] }),
  {
    id: "grp", part: "Groups and profiles", kind: "object", object: "customer_groups", copyAs: asEntity({ entity: "CustomerGroup", set: "CustomerGroups", keys: ["CustomerGroupId"], scope: "co", verified: true, refs: [{ field: "PaymentTerms", item: "ar:terms" }], extra: [t("Description", "Description", { max: 60 }), t("PaymentTerms", "Terms of payment")] }), label: "Customer groups", group: SET, section: "6.1", needs: [], after: ["ar:terms", "gl:taxg"],
    signals: { names: ["customer.?groups?"], headings: ["customergroup", "customergroupid", "clearingperiod", "termsofpayment", "taxgroup"] },
  },
  // The legacy read (`public`) stays on the lines entity because the older screens propose the receivables account from its fields; the new reading job reads the header by `set`.
  {
    ...entityStep({
      id: "pp", label: "Customer posting profiles", group: SET, part: "Groups and profiles", section: "6.1", after: ["ar:grp", "gl:ma"],
      entity: "Customer posting profiles", public: "CustomerPostingProfileLine", set: "CustomerPostingProfiles", keys: ["PostingProfile"], scope: "co", verified: true,
      refs: [{ field: "AccountOrGroupNumber", item: "ar:grp" }],
      lines: { name: "CustomerPostingProfileLine", public: "CustomerPostingProfileLine", set: "CustomerPostingProfileLines", keys: ["PostingProfile", "AccountCode", "AccountOrGroupNumber"], scope: "co", verified: "2026-12-21", fields: [] },
      required: ["SummaryMainAccountIdDisplayValue"], extra: [t("AccountCode", "Account code", { key: true }), t("AccountOrGroupNumber", "Customer group", { key: true }), t("Description", "Description", { max: 60 })],
      signals: { names: ["posting.?profiles?"], headings: ["postingprofile", "summaryaccount", "accountrelation"] },
    }),
    needs: ["pp"], propose: "posting_profiles",
  } as StepDef,
  codes("reason", "Customer reason codes", "Codes, forms and retention", "ReasonCode", { set: "ReasonCodes", keys: ["ReasonCodeId"], scope: "shared", verified: true }),
  codes("wo", "Customer write-off reason codes", "Codes, forms and retention", "WriteOffFinancialReasonsSetup", { set: "WriteOffFinancialReasonsSetup", keys: ["Company", "WriteOffReason"], scope: CF("Company"), verified: true, after: ["gl:ma"], description: "WriteOffDescription" }),
  codes("edoc", "Electronic document property types", "Codes, forms and retention", "EInvoicePropertyV2", { set: "EInvoicePropertiesV2", scope: "shared", on: "zatca", guessKey: "PropertyType" }), // keys UNVERIFIED
  codes("bcls", "Billing classifications", "Codes, forms and retention", "BillingClassification", { set: "BillingClassifications", keys: ["BillingClassification"], verified: true, on: "billing" }),
  codes("bcode", "Billing codes", "Codes, forms and retention", "BillingClassificationCode", {
    set: "BillingClassificationCodes", keys: ["BillingCode"], verified: true, on: "billing", after: ["ar:bcls"], description: "BillingCodeDescription",
    lines: line("BillingCodeVersion", "BillingCodeVersions", ["BillingCode", "ValidFrom", "ValidTo"], "co"),
  }),
  codes("bfld", "Billing code custom fields", "Codes, forms and retention", "BillingCodeCustomField", { set: "BillingCodeCustomFields", keys: ["BillingCode", "CustomField", "ValidFrom", "ValidTo"], verified: true, on: "billing", after: ["ar:bcode"], description: null }),
  // UNVERIFIED: the entity names of the charge items (D365 showed only list names, or nothing). Each is by hand until its list answers.
  codes("achg", "Auto charges", "Codes, forms and retention", "AutoCharge", { on: "charges", guessKey: "AutoChargeCode" }),
  // UNVERIFIED: which of the two spellings is the entity and which the list; D365's answer names the list.
  codes("chg", "Charge codes", "Codes, forms and retention", "SalesCharge", { alt: ["SalesCharges"], set: "SalesCharges", keys: ["ChargeCode"], verified: READ_GAPS, on: "charges", after: ["gl:ma"] }),
  codes("cchg", "Customer charge groups", "Codes, forms and retention", "CustomerChargeGroup", { alt: ["CustomerChargeGroups"], set: "CustomerChargeGroup", keys: ["GroupId"], verified: READ_GAPS, on: "charges" }),
  codes("dchg", "Delivery charges groups", "Codes, forms and retention", "DeliveryChargeGroup", { on: "charges", guessKey: "DeliveryChargeGroup" }),
  codes("ichg", "Item charge groups", "Codes, forms and retention", "ItemChargeGroup", { on: "charges", guessKey: "ItemChargeGroup" }),
  codes("int", "Interest codes", "Codes, forms and retention", "CustomerPaymentInterestCode", { set: "CustomerPaymentInterestCodes", keys: ["InterestCode"], verified: true, on: "interest", after: ["gl:ma"] }),
  codes("ret", "Retention terms", "Codes, forms and retention", "CustomerRetentionTerm", { set: "CustomerRetentionTerms", keys: ["RetentionTerm"], verified: true, on: "retention", section: "6.8" }),
  // UNVERIFIED: the entity name (the list and its keys are read).
  codes("rets", "Retention release schedules", "Codes, forms and retention", "CustomerRetentionTermSchedule", { set: "CustomerRetentionTermSchedules", keys: ["RetentionTerm", "PercentComplete"], verified: READ_GAPS, on: "retention", after: ["ar:ret"], refs: [{ field: "RetentionTerm", item: "ar:ret" }], description: null }),
  // UNVERIFIED in this block: the entity names of the calendar exceptions and rules.
  codes("pcal", "Payment calendars", "Payments setup", "PaymentCalendar", { set: "PaymentCalendars", keys: ["Name"], scope: "shared", verified: READ_GAPS }),
  codes("pcalx", "Payment calendar exceptions", "Payments setup", "PaymentCalendarException", { set: "PaymentCalendarExceptions", keys: ["PaymentCalendarName", "ExceptionDate"], scope: "shared", verified: READ_GAPS, after: ["ar:pcal"], refs: [{ field: "PaymentCalendarName", item: "ar:pcal", match: "Name" }], description: null }),
  codes("pcalc", "Payment calendar configuration", "Payments setup", "PaymentCalendarRule", { set: "PaymentCalendarRules", keys: ["ModuleType", "Priority"], verified: READ_GAPS, after: ["ar:pcal"], description: null }),
  // UNVERIFIED: that this list is the one behind the D365 page "Invoice origin codes" (its name differs).
  codes("origin", "Invoice origin codes", "Codes, forms and retention", "PaymentOriginCode", { set: "PaymentOriginCodes", keys: ["Code"], verified: READ_GAPS }),
  // UNVERIFIED: the entity name.
  codes("block", "Blocking exclusion rules", "Credit management", "CreditManagementBlockExclusionRule", { set: "CreditManagementBlockExclusionRules", keys: ["RuleId", "RuleType", "TableGroupAll", "CustRelation", "RiskGroupId"], optionalKeys: ["CustRelation", "RiskGroupId"], verified: READ_GAPS, on: "credit", description: null }),
  codes("letters", "Collection letters", "Codes, forms and retention", "CollectionLetterCourse", { on: "letters", section: "6.3", guessKey: "CollectionLetterCode" }), // UNVERIFIED: only the list name CollectionLetterCoursesCds was seen
  entityStep({
    id: "aging", label: "Ageing periods", group: SET, part: "Parameters", section: "6.3",
    entity: "AgingPeriodDefinition", set: "AgingPeriodDefinitions", keys: ["AgingPeriodDefinition", "LineNum"], scope: "co", verified: true,
    extra: [t("Description", "Description", { max: 60 }), n("Period", "Period"), t("Unit", "Unit"), n("Interval", "Interval")],
    prefill: AGING,
    signals: { names: ["ag(e)?ing"], headings: ["agingperioddefinition", "agingperiod", "numberofdays", "periodlength"] },
  }),
  entityStep({
    id: "par", label: "Accounts receivable parameters", group: SET, part: "Parameters", section: "6.1", after: ["ar:terms", "ar:pp", "ar:aging", "gl:seq"],
    entity: "CustomerParameters", set: "CustomerParameters", scope: "co", shape: "one", verified: true, keys: [],
    prefill: [{ values: { CustomerAccountNumberSequence: "${number}" } }],
    // UNVERIFIED: every field below; the write is UNVERIFIED (U3).
    extra: [t("AgingPeriodDefinition", "Ageing period definition"), t("CustomerAccountNumberSequence", "Customer account number sequence"), t("DefaultPaymentJournalName", "Payment journal name"), t("DefaultInvoiceJournalName", "Invoice journal name"), b("UpdateCustomerBalances", "Update customer balances"), b("CheckCreditLimit", "Check credit limit"), t("CreditLimitType", "Credit limit type"), b("AllowCrossCompanySettlement", "Settle across companies")],
  }),
  entityStep({
    id: "ccpar", label: "Credit and collections parameters", group: SET, part: "Parameters",
    entity: "CreditManagementParameter", set: "CreditManagementParameters", scope: "co", shape: "one", verified: true, keys: [],
    // UNVERIFIED: every field below; the write is UNVERIFIED (U3).
    extra: [t("InterestCode", "Default interest code"), t("CollectionLetterSequence", "Collection letter sequence"), b("ActivateCreditManagement", "Credit management on")],
    signals: { names: ["credit.?(and)?.?collections?.?parameters?"], headings: ["collectionsparameters", "creditparameters"] },
  }),
  codes("rkterm", "Rank payment terms", "Credit management", "CreditManagementPaymentTermRank", { set: "CreditManagementPaymentTermRanks", keys: ["PaymentTerms"], verified: true, on: "credit", after: ["ar:terms"], refs: [{ field: "PaymentTerms", item: "ar:terms" }], description: null, extra: [n("PaymentTermsRanking", "Rank")] }),
  codes("cmr", "Credit management reasons", "Credit management", "CreditManagementReasonTable", { set: "CreditManagementReasonTables", keys: ["ReasonId"], verified: true, on: "credit" }),
  codes("cmg", "Credit management groups", "Credit management", "CreditManagementGroup", { set: "CreditManagementGroups", keys: ["GroupId"], verified: true, on: "credit", description: "Name" }),
  codes("acst", "Account statuses", "Credit management", "CreditManagementAccountStatus", { set: "CreditManagementAccountStatuses", keys: ["CustAccountStatusId"], verified: true, on: "credit", description: "CustAccountStatusDescription", extra: [t("CustBlocked", "Blocked")] }),
  codes("rkdisc", "Rank settlement discounts", "Credit management", "CreditManagementCashDiscountRank", { set: "CreditManagementCashDiscountRanks", keys: ["CashDiscCode"], verified: true, on: "cashdisc", after: ["ar:cdisc"], refs: [{ field: "CashDiscCode", item: "ar:cdisc", match: "CashDiscountCode" }], description: null, extra: [n("CashDiscRanking", "Rank")] }),
  codes("autolim", "Automatic credit limits", "Credit management", "CreditLimitRule", { set: "CreditLimitRules", keys: ["RiskGroupId", "CurrencyCode"], verified: true, on: "credit", description: null }),
  {
    id: "cust", kind: "object", object: "customers", copyAs: asEntity({ entity: "CustomerV3", set: "CustomersV3", keys: ["CustomerAccount"], scope: "co", verified: true, splits: true, required: ["SalesCurrencyCode", "CustomerGroupId"], refs: [{ field: "CustomerGroupId", item: "ar:grp" }, { field: "PaymentTerms", item: "ar:terms" }, { field: "PaymentMethod", item: "ar:mop" }, { field: "SalesTaxGroup", item: "gl:taxg" }], extra: [t("OrganizationName", "Name"), t("PaymentTerms", "Terms of payment"), t("PaymentMethod", "Method of payment"), t("SalesTaxGroup", "Sales tax group")] }), label: "Customers", group: MASTERS, section: "6.1", needs: [], after: ["ar:grp", "ar:terms", "ar:mop", "gl:taxg"],
    signals: { names: ["customer.?(master|list|accounts?|data)", "^customers?$"], headings: ["customeraccount", "customergroup", "invoiceaccount", "creditlimit", "salestaxgroup", "taxexemptnumber", "customername", "currency"] },
  },
  entityStep({
    id: "addr", label: "Addresses and contacts", group: MASTERS, section: "6.1", after: ["ar:cust"],
    entity: "CustomerPostalAddressV2", set: "CustomerPostalAddressesV2", keys: ["CustomerAccount", "AddressLocationId"], scope: "co", verified: true, shared: true, follows: { field: "CustomerAccount", item: "ar:cust" },
    extra: [t("AddressStreet", "Street", { max: 250 }), t("AddressCity", "City", { max: 60 }), t("AddressZipCode", "Postcode", { max: 20 }), t("AddressCountryRegionId", "Country"), t("ContactName", "Contact name", { max: 100 }), t("ContactPhone", "Phone", { max: 30 }), t("ContactEmail", "E-mail", { max: 80 })],
    signals: { names: ["address", "contacts?"], headings: ["addressstreet", "addresscity", "contactpersonid", "contactperson", "partyaddress"] },
  }),
  entityStep({
    id: "bank", label: "Customer bank accounts", group: MASTERS, after: ["ar:cust"],
    entity: "CustomerBankAccount", set: "CustomerBankAccounts", keys: ["CustomerAccountNumber", "BankAccountId"], scope: "co", verified: true, follows: { field: "CustomerAccountNumber", item: "ar:cust" },
    extra: [t("Name", "Name", { max: 60 }), t("BankAccountNumber", "Account number", { max: 40 }), t("IBAN", "IBAN", { max: 40 }), t("SWIFTNo", "SWIFT"), t("CurrencyCode", "Currency")],
    signals: { names: ["customer.?bank", "bank.?accounts?"], headings: ["bankaccountid", "iban", "swiftcode", "bankgroupid"] },
  }),
  {
    id: "open", kind: "object", object: "customer_invoices", label: "Open invoices and advances", group: OPENING, section: "6.2", cutover: true, after: ["ar:cust", "ar:pp", "gl:jn"],
    signals: { names: ["open.?(invoices?|items?|transactions?)", "customer.?(invoices?|balances?)", "outstanding"], headings: ["invoice", "duedate", "openamount", "amountcur", "invoicedate"] },
  },
  // Journal lines have no natural key: a second send would post twice, so the cockpit never sends them record by record (decision D5).
  entityStep({
    id: "reth", label: "Retentions held", group: OPENING, section: "6.8", on: "retention", cutover: true, after: ["ar:open"],
    entity: "Customer payment journal lines (retention)", journal: true, scope: "co",
    keys: ["JournalBatchNumber", "LineNumber"], required: ["TransactionDate", "CustomerAccount", "CurrencyCode", "CreditAmount"], extra: [t("Invoice", "Invoice"), t("OffsetAccount", "Offset account")],
    signals: { names: ["retentions?.?(held|balances?)", "retention.?open"], headings: ["retentionamount", "retentionheld"] },
  }),
  manualStep("wf", "Approval workflows", SET, undefined, [
    { id: "customer", label: "Customer creation and updates", detail: "Customer workflow", d365: "Accounts receivable > Setup > Accounts receivable workflows", assist: WORKFLOW },
    { id: "credit", label: "Credit limit changes", detail: "Credit limit workflow", d365: "Credit and collections > Setup > Credit management workflows", assist: WORKFLOW },
    { id: "invoice", label: "Invoice approvals", detail: "Free text invoice workflow", d365: "Accounts receivable > Setup > Accounts receivable workflows", assist: WORKFLOW },
    { id: "signature", label: "Digital signature on approved documents", detail: "Electronic signature", d365: "System administration > Setup > Electronic signature" },
  ], { on: "workflow" }),
  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // The facts file found no list for these in D365: they are set by hand.
    { id: "fsetup", label: "Form setup", detail: "Which print form each document uses", d365: "Accounts receivable > Setup > Forms > Form setup" },
    { id: "fsort", label: "Form sorting", detail: "How documents are sorted on the printed forms", d365: "Accounts receivable > Setup > Forms > Form sorting" },
    { id: "fnotes", label: "Form notes", detail: "Texts printed on the forms", d365: "Accounts receivable > Setup > Forms > Form notes" },
    { id: "nag", label: "Netting agreements", detail: "Which customer and vendor balances are netted", d365: "Accounts receivable > Payments > Netting > Netting agreements", on: "netting" },
    { id: "nrul", label: "Netting rules", detail: "How a netting is worked out", d365: "Accounts receivable > Payments > Netting > Netting rules", on: "netting" },
    { id: "pool", label: "Customer pools", detail: "Groups of customers a collections agent follows", d365: "Credit and collections > Setup > Customer pools", on: "collections" },
    { id: "cagent", label: "Collections agents", detail: "People who follow overdue customers", d365: "Credit and collections > Setup > Collections agents", on: "collections" },
    { id: "block", label: "Other blocking rules", detail: "Blocking rules that are not exclusion rules", d365: "Credit and collections > Setup > Credit management setup > Blocking rules", on: "credit" },
  ] as ManualItem[]),
  { id: "rec", kind: "reconcile", label: "AR ageing = GL receivables", group: "Sign-off", after: ["ar:open", "gl:tb"] },
];

const AR_SETUP = "Accounts receivable > Setup";
const FORMS = "Accounts receivable > Setup > Forms";
const ADV = "Accounts receivable > Setup > Advanced notes";
const CHARGES = "Accounts receivable > Setup > Charges setup";
const PAY = "Accounts receivable > Setup > Payments setup";
const NET = "Accounts receivable > Payments > Netting";
const CC = "Credit and collections > Setup";
const CM = "Credit and collections > Setup > Credit management setup";
const RISK = "Credit and collections > Setup > Risk";
const INS = "Credit and collections > Setup > Insurance and guarantees";
const NOT_USED = (what: string): string => `${what} is not part of this migration; it can be set up in D365 when the client asks for it.`;
const L = cov;

// The read of a live D365 on 2026-12-20 gave this list. Every item of it is here once, with what we do about it (no gap, nothing silently left out).
const coverage: CoverageItem[] = [
  L("par", "Accounts receivable parameters", AR_SETUP, { state: "load", step: "par" }),
  L("arwf", "Accounts receivable workflows", AR_SETUP, { state: "assist", step: "wf", tick: "customer" }),
  L("grp", "Customer groups", AR_SETUP, { state: "load", step: "grp" }),
  L("pp", "Customer posting profiles", AR_SETUP, { state: "load", step: "pp" }),
  L("ppl", "Customer posting profile lines", AR_SETUP, { state: "sameAs", item: "pp" }),
  L("reason", "Customer reason codes", AR_SETUP, { state: "load", step: "reason" }),
  L("wo", "Customer write-off reason codes", AR_SETUP, { state: "load", step: "wo" }),
  L("edoc", "Electronic document property types", AR_SETUP, { state: "ifYes", step: "edoc", question: "zatca" }),
  L("tradej", "Trade agreement journals", AR_SETUP, { state: "otherModule", module: "Sales and marketing" }),
  L("sacls", "Sales agreement classifications", AR_SETUP, { state: "otherModule", module: "Sales and marketing" }),
  L("origin", "Invoice origin codes", AR_SETUP, { state: "load", step: "origin" }),
  L("bcls", "Billing classifications", AR_SETUP, { state: "ifYes", step: "bcls", question: "billing" }),
  L("bcode", "Billing codes", AR_SETUP, { state: "ifYes", step: "bcode", question: "billing" }),
  L("bcver", "Billing code versions", AR_SETUP, { state: "sameAs", item: "bcode" }),
  L("bfld", "Billing code custom fields", AR_SETUP, { state: "ifYes", step: "bfld", question: "billing" }),
  L("duedate", "Set up calculation for invoice issue due date", AR_SETUP, { state: "notUsed", reason: NOT_USED("The invoice issue due date calculation") }),

  L("fnotes", "Form notes", FORMS, { state: "manual", step: "hand", tick: "fnotes" }),
  L("fsetup", "Form setup", FORMS, { state: "manual", step: "hand", tick: "fsetup" }),
  L("fsort", "Form sorting", FORMS, { state: "manual", step: "hand", tick: "fsort" }),

  L("angr", "Advanced notes groups", ADV, { state: "notUsed", reason: NOT_USED("Advanced notes") }),
  L("ansetup", "Advanced notes setup", ADV, { state: "notUsed", reason: NOT_USED("Advanced notes") }),

  L("achg", "Auto charges", CHARGES, { state: "ifYes", step: "achg", question: "charges" }),
  L("chg", "Charges code", CHARGES, { state: "ifYes", step: "chg", question: "charges" }),
  L("cchg", "Customer charge groups", CHARGES, { state: "ifYes", step: "cchg", question: "charges" }),
  L("dchg", "Delivery charges groups", CHARGES, { state: "ifYes", step: "dchg", question: "charges" }),
  L("ichg", "Item charge groups", CHARGES, { state: "ifYes", step: "ichg", question: "charges" }),
  L("pchg", "Period charge rule", CHARGES, { state: "notUsed", reason: NOT_USED("Period charge rules") }),

  L("mop", "Methods of payment", PAY, { state: "load", step: "mop" }),
  L("payd", "Payment days", PAY, { state: "load", step: "payd" }),
  L("terms", "Terms of payment", PAY, { state: "load", step: "terms" }),
  L("psch", "Payment schedules", PAY, { state: "ifYes", step: "psch", question: "instalments" }),
  L("cdisc", "Cash discounts", PAY, { state: "ifYes", step: "cdisc", question: "cashdisc" }),
  L("pfee", "Payment fee", PAY, { state: "notUsed", reason: NOT_USED("Payment fees") }),
  L("psvc", "Payment services", PAY, { state: "notUsed", reason: NOT_USED("Payment services") }),
  L("pid", "Payment ID", PAY, { state: "notUsed", reason: NOT_USED("Payment ID") }),
  L("pfmt", "Payment format code sets", PAY, { state: "notUsed", reason: NOT_USED("Payment format code sets") }),
  L("pcal", "Payment calendar", PAY, { state: "load", step: "pcal" }),
  L("pcalx", "Payment calendar exceptions", PAY, { state: "load", step: "pcalx" }),
  L("pcalc", "Payment calendar configuration", PAY, { state: "load", step: "pcalc" }),

  L("nag", "Netting agreements", NET, { state: "manual", step: "hand", tick: "nag" }),
  L("nrul", "Netting rules", NET, { state: "manual", step: "hand", tick: "nrul" }),

  L("ccpar", "Credit and collections parameters", CC, { state: "load", step: "ccpar" }),
  L("cmwf", "Credit management workflows", CC, { state: "assist", step: "wf", tick: "credit" }),
  L("ccreason", "Reason codes", CC, { state: "sameAs", item: "reason" }),
  L("ccgrp", "Customer groups", CC, { state: "sameAs", item: "grp" }),
  L("ccpp", "Customer posting profiles", CC, { state: "sameAs", item: "pp" }),
  L("ccforms", "Forms", CC, { state: "sameAs", item: "fnotes" }),
  L("int", "Interest codes", CC, { state: "ifYes", step: "int", question: "interest" }),
  L("letters", "Collection letter sequence", CC, { state: "ifYes", step: "letters", question: "letters" }),
  L("pool", "Customer pools", CC, { state: "manual", step: "hand", tick: "pool" }),
  L("cagent", "Collections agents", CC, { state: "manual", step: "hand", tick: "cagent" }),
  L("aging", "Aging period definitions", CC, { state: "ifYes", step: "aging", question: "aging" }),

  L("cred", "Blocking rules", CM, { state: "ifYes", step: "block", question: "credit" }),
  L("credx", "Other blocking rules", CM, { state: "manual", step: "hand", tick: "block" }),
  L("rkterm", "Rank payment terms", CM, { state: "ifYes", step: "rkterm", question: "credit" }),
  L("cmr", "Credit management reasons", CM, { state: "ifYes", step: "cmr", question: "credit" }),
  L("cmg", "Credit management groups", CM, { state: "ifYes", step: "cmg", question: "credit" }),
  L("acst", "Account statuses", CM, { state: "ifYes", step: "acst", question: "credit" }),
  L("rkdisc", "Rank settlement discounts", CM, { state: "ifYes", step: "rkdisc", question: "cashdisc" }),

  L("score", "Scoring groups", RISK, { state: "notUsed", reason: NOT_USED("Credit risk scoring") }),
  L("risk", "Risk classification", RISK, { state: "notUsed", reason: NOT_USED("Credit risk classification") }),
  L("autolim", "Automatic credit limits", RISK, { state: "ifYes", step: "autolim", question: "credit" }),
  L("instype", "Insurance types", INS, { state: "notUsed", reason: NOT_USED("Credit insurance") }),
  L("covtype", "Coverage types", INS, { state: "notUsed", reason: NOT_USED("Credit insurance") }),
  L("proc", "Process automations", "Credit and collections > Setup > Collections process setup", { state: "notUsed", reason: NOT_USED("Collections process automation") }),

  L("ret", "Retention terms", "Project management and accounting", { state: "ifYes", step: "ret", question: "retention" }),
  L("rets", "Retention release schedules", "Project management and accounting", { state: "ifYes", step: "rets", question: "retention" }),

  L("cust", "Customers", "Accounts receivable > Customers", { state: "load", step: "cust" }),
  L("addr", "Addresses and contacts", "Accounts receivable > Customers", { state: "load", step: "addr" }),
  L("bank", "Customer bank accounts", "Accounts receivable > Customers", { state: "load", step: "bank" }),

  L("open", "Open invoices and advances", "Opening balances", { state: "load", step: "open" }),
  L("reth", "Retentions held", "Opening balances", { state: "ifYes", step: "reth", question: "retention" }),
  L("rec", "AR ageing = GL receivables", "Sign-off", { state: "load", step: "rec" }),

  L("daily", "Orders, invoices, payment journals, periodic tasks and inquiries", "Accounts receivable > Orders, Invoices, Payments, Periodic tasks, Inquiries", { state: "dailyWork" }),
];

const questions: Question[] = [
  {
    key: "multi", group: "Customers", label: "Customers in more than one currency?", options: YN, find: "whether customers are invoiced or pay in more than one currency",
    data: [{ step: "cust", headings: ["currency", "currencycode", "curr"], kind: "distinct", answer: { many: "Yes", one: "No" }, noun: "currencies" }],
    infer: { item: "ar:cust", kind: "distinct", field: "SalesCurrencyCode", one: "No", many: "Yes" }, // UNVERIFIED: the field name
  },
  {
    key: "credit", group: "Credit and collections", label: "Check credit limits on sales orders?", options: ["Block and ask approval", "Warn only", "No"], find: "credit limit checks on orders and what happens when a customer is over the limit",
    data: [{ step: "cust", headings: ["creditlimit", "creditmax", "creditlimitamount"], kind: "filled", answer: { none: "No" }, noun: "credit limits" }],
    infer: { item: "ar:rkterm", kind: "any", yes: "Block and ask approval", no: "No" }, standard: "No",
  },
  { key: "advance", group: "Invoicing", label: "Customer advances (prepayments)?", options: YN, find: "customer prepayments or advances and their settlement", standard: "No" },
  { key: "retention", group: "Invoicing", label: "Retention withheld from invoices?", options: YN, find: "retention withheld from customer invoices and its release", infer: { item: "ar:ret", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "letters", group: "Credit and collections", label: "Collection letters?", options: YN, find: "collection letters or dunning for overdue invoices", infer: { item: "ar:letters", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "charges", group: "Invoicing", label: "Charges on invoices (freight, customs, insurance)?", options: YN, find: "charges added to customer invoices", infer: { item: "ar:cchg", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "workflow", group: "Customers", label: "Approval for new customers and credit limit changes?", options: YN, find: "approval workflows for customers, credit limits and invoices", standard: "No" },
  {
    key: "pp", group: "Customers", label: "Receivables account: one for all, or one per customer group?", title: "One receivables account for every customer, or one per customer group?",
    sub: "A requirements document often asks for posting profiles without saying how many.", options: ["One for all", "Per customer group"], find: "customer posting profiles and the receivables account, one for all or per customer group",
    ask: "always", subs: { "One for all": "Your reports keep working as they are", "Per customer group": "Simpler, but less detail in the ledger" },
    infer: { item: "ar:pp", kind: "distinct", field: "SummaryMainAccountIdDisplayValue", one: "One for all", many: "Per customer group" }, standard: "One for all",
  },
  {
    key: "openonly", group: "Opening balances", label: "Bring only the invoices that are still open?", options: ["Only open ones", "Paid ones too"], find: "whether only open customer invoices or also paid ones move",
    ask: "always", standard: "Only open ones",
  },
  { key: "interest", group: "Invoicing", label: "Interest on overdue invoices?", options: YN, find: "interest charged on overdue customer invoices", infer: { item: "ar:int", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "aging", group: "Credit and collections", label: "Ageing buckets", sub: "Often only 'configurable'.", options: ["30 / 60 / 90 / 180 / 180+", "30 / 60 / 90 / 90+"], find: "ageing periods or buckets of the customer ageing", standard: "30 / 60 / 90 / 180 / 180+" },
  { key: "zatca", group: "Invoicing", label: "ZATCA e-invoicing from D365?", options: YN, find: "ZATCA or electronic invoicing (e-invoice) sent from the system to the tax authority", infer: { item: "ar:edoc", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "billing", group: "Invoicing", label: "Free text invoices with billing codes?", options: YN, find: "free text invoices and billing codes or billing classifications", infer: { item: "ar:bcls", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "instalments", group: "Payments", label: "Payment in instalments?", options: YN, find: "customers paying an invoice in instalments or on a payment schedule", infer: { item: "ar:psch", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "cashdisc", group: "Payments", label: "Cash discounts for early payment?", options: YN, find: "cash discounts for early payment of customer invoices", infer: { item: "ar:cdisc", kind: "any", yes: "Yes", no: "No" }, standard: "No" },
  { key: "netting", group: "Payments", label: "Net customer against vendor balances?", options: YN, find: "netting a customer's balance against the same party as a vendor", standard: "No" },
  { key: "collections", group: "Credit and collections", label: "Collections team works in D365?", options: YN, find: "a collections team that follows overdue customers in the system (customer pools, collections agents)", standard: "No" },
  {
    key: "number", group: "Customers", label: "Customer numbers", sub: "Keep the old numbers or start a new sequence.", options: ["Keep old numbers", "New sequence"], find: "customer account numbering and number sequences",
    infer: { item: "ar:par", kind: "filled", field: "CustomerAccountNumberSequence", some: "New sequence", none: "Keep old numbers" }, standard: "Keep old numbers", // UNVERIFIED: the field name
  },
];

export const AR_MODULE: ModuleDef = {
  id: "ar", label: "Accounts receivable", frd: "6", find: "accounts receivable, customers, credit and collections, customer invoices, retention", available: true, targets: ["fo"],
  sequences: ["Customer account", "Customer invoice", "Customer payment voucher"],
  coverage,
  prereqs: [
    { id: "cur", kind: "confirm", label: "Currencies and rates", sub: "GL module", section: "3.5" },
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module", section: "3.1" },
    { id: "dim", kind: "object", object: "dimension_values", label: "Financial dimensions", sub: "GL module", section: "3.2" },
    { id: "tax", kind: "confirm", label: "VAT codes and groups", sub: "GL module", section: "3.9" },
    { id: "jrn", kind: "confirm", label: "Journal names", sub: "Receipts and opening balance journals", section: "3.6" },
  ],
  questions,
  steps,
};
