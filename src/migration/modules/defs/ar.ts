import type { CoverageItem, CoverageState, EntityField, ModuleDef, StepDef } from "../types";

// Accounts receivable on Finance & Operations. Questions, then the steps in the order D365 needs them (the order of `steps` IS the load order).
// Entity names are as Data management shows them. The field lists are what we know without asking D365; every name is UNVERIFIED against a
// live system until the field list of the entity is read from it (the step's "Read every field" action replaces them).

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const b = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "bool", ...o });
const d = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "date", ...o });

const YN = ["Yes", "No"];

// `public` is a name READ from a live D365 (PCBS UAT, 2026-12-21, /metadata/PublicEntities), with its real key fields. A step without it is still UNVERIFIED:
// UNVERIFIED, every step made by codes() below without `public`: the entity name (as Data management would show it) and its field names are best guesses from the D365 menu
// names, NOT read from a system. Each stays unverified until "Read every field" (entityFieldsByName) has read the entity from the project's D365 test
// system, which replaces the field list; an entity that does not exist there becomes a manual item. Do not treat these names as facts.
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const codes = (id: string, label: string, group: string, part: string | undefined, entity: string, key: string, keyLabel: string, o: { on?: string; extra?: EntityField[]; section?: string; public?: string; shared?: boolean; note?: string | null } = {}): StepDef => ({
  id, kind: "entity", label, group, part, on: o.on, section: o.section,
  signals: { names: [words(label)], headings: [key.toLowerCase()] },
  entity: { name: entity, public: o.public, shared: o.shared, fields: [t(key, keyLabel, { key: true, required: true, max: 20 }), ...(o.note === null ? [] : [t(o.note ?? "Description", "Description", { max: 60 })]), ...(o.extra ?? [])] },
});
const SET = "AR set-up";
const MASTERS = "AR masters";
const OPENING = "Opening balances";

const defined: StepDef[] = [
  { id: "q", kind: "questions", label: "AR questions", group: SET },
  {
    id: "par", part: "Parameters", kind: "entity", label: "AR parameters and number sequences", group: SET, section: "6.1",
    entity: {
      name: "Accounts receivable parameters",
      fields: [
        t("ParametersKey", "Key", { key: true, required: true }), t("AgingPeriodDefinition", "Ageing period definition"), t("CustomerAccountNumberSequence", "Customer account number sequence"),
        t("DefaultPaymentJournalName", "Payment journal name"), t("DefaultInvoiceJournalName", "Invoice journal name"), b("UpdateCustomerBalances", "Update customer balances"),
        b("CheckCreditLimit", "Check credit limit"), t("CreditLimitType", "Credit limit type"), b("AllowCrossCompanySettlement", "Settle across companies"),
      ],
      prefill: [{ values: { ParametersKey: "0", CustomerAccountNumberSequence: "${number}" } }],
    },
  },
  {
    id: "terms", part: "Payments setup", kind: "object", object: "payment_terms", label: "Terms of payment", group: SET, section: "6.1", needs: [],
    signals: { names: ["terms?.?of.?payment", "payment.?terms?"], headings: ["paymenttermid", "paymtermid", "termsofpayment", "numberofdays", "numofdays", "paymentmethod"] },
  },
  {
    id: "mop", part: "Payments setup", kind: "entity", label: "Methods of payment", group: SET, section: "6.1",
    signals: { names: ["(methods?|modes?).?of.?payment", "payment.?(methods?|modes?)"], headings: ["methodofpayment", "paymmode", "paymenttype", "paymentstatus"] },
    entity: {
      name: "Customer methods of payment",
      fields: [
        t("MethodOfPayment", "Method of payment", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), t("PaymentType", "Payment type"), t("PaymentStatus", "Payment status"),
        t("AccountType", "Account type"), t("PaymentAccount", "Payment account"), b("BridgingPosting", "Bridging posting"), b("CloseOnPostedInvoice", "Close on posted invoice"),
      ],
    },
  },
  {
    id: "pp", part: "Groups and profiles", kind: "entity", label: "Customer posting profiles", group: SET, section: "6.1", needs: ["pp"], propose: "posting_profiles",
    signals: { names: ["posting.?profiles?"], headings: ["postingprofile", "summaryaccount", "accountrelation"] },
    entity: {
      name: "Customer posting profiles",
      public: "CustomerPostingProfileLine",
      fields: [
        t("PostingProfile", "Posting profile", { key: true, required: true, max: 10 }), t("AccountCode", "Account code", { key: true, required: true }), t("AccountOrGroupNumber", "Customer group", { key: true }),
        t("SummaryMainAccountIdDisplayValue", "Receivables account", { required: true }), t("Description", "Description", { max: 60 }),
      ],
    },
  },
  {
    id: "grp", part: "Groups and profiles", kind: "object", object: "customer_groups", label: "Customer groups", group: SET, section: "6.1", needs: [],
    signals: { names: ["customer.?groups?"], headings: ["customergroup", "customergroupid", "clearingperiod", "termsofpayment", "taxgroup"] },
  },
  {
    id: "chg", part: "Codes, forms and retention", kind: "entity", label: "Charge codes", group: SET, section: "6.4", on: "charges",
    signals: { names: ["charges?.?codes?", "^charges?$"], headings: ["chargescode", "chargecode", "chargescategory", "chargetype"] },
    entity: {
      name: "Charges codes",
      fields: [
        t("ChargesCode", "Charge code", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), t("ChargesCategory", "Charge category"), t("ChargeType", "Charge type"),
        n("Value", "Value"), t("LedgerAccount", "Ledger account", { required: true }), t("SalesTaxGroup", "Sales tax group"), t("ItemSalesTaxGroup", "Item sales tax group"),
      ],
    },
  },
  {
    id: "cred", part: "Credit management", kind: "entity", label: "Credit management", group: SET, section: "6.5", on: "credit",
    signals: { names: ["credit"], headings: ["creditlimittype", "blockingrule", "creditratingcode"] },
    entity: {
      name: "Credit management parameters, blocking rules",
      fields: [
        t("BlockingRule", "Blocking rule", { key: true, required: true, max: 20 }), t("Description", "Description", { max: 60 }), t("CreditLimitType", "Credit limit type"), t("Action", "Action when over the limit"),
        t("ApprovalWorkflow", "Approval workflow"), n("CreditLimit", "Default credit limit"),
      ],
    },
  },
  {
    id: "aging", part: "Parameters", kind: "entity", label: "Ageing periods", group: SET, section: "6.3",
    signals: { names: ["ag(e)?ing"], headings: ["agingperioddefinition", "agingperiod", "numberofdays", "periodlength"] },
    entity: {
      name: "Aging period definitions",
      fields: [t("AgingPeriodDefinition", "Ageing period definition", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), n("Period", "Period", { key: true, required: true }), n("NumberOfDays", "Number of days")],
      prefill: [
        { when: { key: "aging", is: "30 / 60 / 90 / 180 / 180+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "1", NumberOfDays: "30" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 180 / 180+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "2", NumberOfDays: "60" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 180 / 180+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "3", NumberOfDays: "90" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 180 / 180+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "4", NumberOfDays: "180" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 90+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "1", NumberOfDays: "30" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 90+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "2", NumberOfDays: "60" } },
        { when: { key: "aging", is: "30 / 60 / 90 / 90+" }, values: { AgingPeriodDefinition: "AGE", Description: "Ageing", Period: "3", NumberOfDays: "90" } },
      ],
    },
  },
  {
    id: "letters", part: "Codes, forms and retention", kind: "entity", label: "Collection letters", group: SET, section: "6.3", on: "letters",
    signals: { names: ["collection"], headings: ["collectionletter", "collectionlettercode", "daysbeforesending"] },
    entity: {
      name: "Collection letter codes",
      fields: [t("CollectionLetterCode", "Collection letter code", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), n("DaysOverdue", "Days overdue"), t("Template", "Letter template"), b("ChargeInterest", "Charge interest")],
    },
  },
  {
    id: "int", part: "Codes, forms and retention", kind: "entity", label: "Interest codes", group: SET, on: "interest",
    signals: { names: ["interest"], headings: ["interestcode", "interestrate", "interestpercent"] },
    entity: {
      name: "Interest codes",
      fields: [t("InterestCode", "Interest code", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), t("InterestType", "Interest type"), n("Percent", "Percent"), t("LedgerAccount", "Ledger account")],
    },
  },
  {
    id: "ret", part: "Codes, forms and retention", kind: "entity", label: "Retention terms", group: SET, section: "6.8", on: "retention",
    signals: { names: ["retention"], headings: ["retentionterms", "retentionpercent", "retentionterm"] },
    entity: {
      name: "Retention terms",
      fields: [t("RetentionTerms", "Retention terms", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), n("Percent", "Percent"), n("ReleaseDays", "Release after days"), t("ReceivableAccount", "Retention receivable account")],
    },
  },
  {
    id: "wf", kind: "manual", label: "Approval workflows", group: SET, section: "6.9", on: "workflow",
    items: [
      { id: "customer", label: "Customer creation and updates", detail: "Customer workflow", d365: "Accounts receivable > Setup > Accounts receivable workflows" },
      { id: "credit", label: "Credit limit changes", detail: "Credit limit workflow", d365: "Credit and collections > Setup > Credit management workflows" },
      { id: "invoice", label: "Invoice approvals", detail: "Free text invoice workflow", d365: "Accounts receivable > Setup > Accounts receivable workflows" },
      { id: "signature", label: "Digital signature on approved documents", detail: "Electronic signature", d365: "System administration > Setup > Electronic signature" },
    ],
  },
  {
    id: "cust", kind: "object", object: "customers", label: "Customers", group: MASTERS, section: "6.1", needs: [],
    signals: { names: ["customer.?(master|list|accounts?|data)", "^customers?$"], headings: ["customeraccount", "customergroup", "invoiceaccount", "creditlimit", "salestaxgroup", "taxexemptnumber", "customername", "currency"] },
  },
  {
    id: "addr", kind: "entity", label: "Addresses and contacts", group: MASTERS, section: "6.1",
    signals: { names: ["address", "contacts?"], headings: ["addressstreet", "addresscity", "contactpersonid", "contactperson", "partyaddress"] },
    entity: {
      name: "Customer postal addresses, contacts",
      shared: true,
      fields: [
        t("CustomerAccount", "Customer account", { key: true, required: true, max: 20 }), t("AddressDescription", "Address name", { key: true }), t("AddressStreet", "Street", { max: 250 }), t("AddressCity", "City", { max: 60 }),
        t("AddressZipCode", "Postcode", { max: 20 }), t("AddressCountryRegionId", "Country"), t("ContactName", "Contact name", { max: 100 }), t("ContactPhone", "Phone", { max: 30 }), t("ContactEmail", "E-mail", { max: 80 }),
      ],
    },
  },
  {
    id: "bank", kind: "entity", label: "Customer bank accounts", group: MASTERS,
    signals: { names: ["customer.?bank", "bank.?accounts?"], headings: ["bankaccountid", "iban", "swiftcode", "bankgroupid"] },
    entity: {
      name: "Customer bank accounts",
      fields: [
        t("CustomerAccount", "Customer account", { key: true, required: true, max: 20 }), t("BankAccountId", "Bank account", { key: true, required: true, max: 20 }), t("Name", "Name", { max: 60 }),
        t("BankAccountNumber", "Account number", { max: 40 }), t("IBAN", "IBAN", { max: 40 }), t("SWIFTNo", "SWIFT"), t("CurrencyCode", "Currency"),
      ],
    },
  },
  {
    id: "open", kind: "object", object: "customer_invoices", label: "Open invoices and advances", group: OPENING, section: "6.2", cutover: true,
    signals: { names: ["open.?(invoices?|items?|transactions?)", "customer.?(invoices?|balances?)", "outstanding"], headings: ["invoice", "duedate", "openamount", "amountcur", "invoicedate"] },
  },
  {
    id: "reth", kind: "entity", label: "Retentions held", group: OPENING, section: "6.8", on: "retention", cutover: true,
    signals: { names: ["retentions?.?(held|balances?)", "retention.?open"], headings: ["retentionamount", "retentionheld"] },
    entity: {
      name: "Customer payment journal lines (retention)",
      fields: [
        t("JournalBatchNumber", "Journal", { key: true, required: true }), n("LineNumber", "Line", { key: true, required: true }), d("TransactionDate", "Date", { required: true }), t("CustomerAccount", "Customer account", { required: true }),
        t("Invoice", "Invoice"), t("CurrencyCode", "Currency", { required: true }), n("CreditAmount", "Retention amount", { required: true }), t("OffsetAccount", "Offset account"),
      ],
    },
  },
  // ---- new steps, one for each item of D365 that the cockpit loads (docs/design/migration-lean.md, "D365 coverage") -------------------------------------
  codes("payd", "Payment days", SET, "Payments setup", "Payment days", "Name", "Payment day", { public: "PaymentDay" }),
  codes("psch", "Payment schedules", SET, "Payments setup", "Payment schedules", "Name", "Payment schedule", { on: "instalments", public: "PaymentSchedule" }),
  codes("cdisc", "Cash discounts", SET, "Payments setup", "Cash discounts", "CashDiscountCode", "Cash discount", { on: "cashdisc", public: "CashDiscount", extra: [n("Percent", "Percent"), n("NumberOfDays", "Days")] }),
  codes("nag", "Netting agreements", SET, "Payments setup", "Netting agreements", "NettingAgreement", "Netting agreement", { on: "netting" }),
  codes("nrul", "Netting rules", SET, "Payments setup", "Netting rules", "NettingRule", "Netting rule", { on: "netting" }),
  codes("reason", "Customer reason codes", SET, "Codes, forms and retention", "Customer reason codes", "ReasonCodeId", "Reason code", { public: "ReasonCode", shared: true }),
  codes("wo", "Customer write-off reason codes", SET, "Codes, forms and retention", "Customer write-off reason codes", "WriteOffReason", "Write-off reason code", { public: "WriteOffFinancialReasonsSetup", note: "WriteOffDescription" }),
  codes("origin", "Invoice origin codes", SET, "Codes, forms and retention", "Invoice origin codes", "InvoiceOriginCode", "Invoice origin code"),
  codes("fnotes", "Form notes", SET, "Codes, forms and retention", "Form notes", "FormNoteCode", "Form note", { extra: [t("Note", "Note text", { max: 250 })] }),
  codes("edoc", "Electronic document property types", SET, "Codes, forms and retention", "Electronic document property types", "PropertyType", "Property type", { on: "zatca" }),
  codes("bcls", "Billing classifications", SET, "Codes, forms and retention", "Billing classifications", "BillingClassification", "Billing classification", { on: "billing", public: "BillingClassification" }),
  codes("bcode", "Billing codes", SET, "Codes, forms and retention", "Billing codes", "BillingCode", "Billing code", { on: "billing", public: "BillingCodeVersion", note: "BillingCodeDescription" }),
  codes("bfld", "Billing code custom fields", SET, "Codes, forms and retention", "Billing code custom fields", "CustomField", "Custom field", { on: "billing", public: "BillingCodeCustomField", note: null }),
  codes("achg", "Auto charges", SET, "Codes, forms and retention", "Auto charges", "AutoChargeCode", "Auto charge", { on: "charges" }),
  codes("cchg", "Customer charge groups", SET, "Codes, forms and retention", "Customer charge groups", "CustomerChargeGroup", "Customer charge group", { on: "charges" }),
  codes("dchg", "Delivery charges groups", SET, "Codes, forms and retention", "Delivery charges groups", "DeliveryChargeGroup", "Delivery charge group", { on: "charges" }),
  codes("ichg", "Item charge groups", SET, "Codes, forms and retention", "Item charge groups", "ItemChargeGroup", "Item charge group", { on: "charges" }),
  codes("pool", "Customer pools", SET, "Codes, forms and retention", "Customer pools", "CustomerPool", "Customer pool", { on: "collections" }),
  codes("cagent", "Collections agents", SET, "Codes, forms and retention", "Collections agents", "CollectionsAgent", "Collections agent", { on: "collections" }),
  {
    id: "ccpar", part: "Parameters", kind: "entity", label: "Credit and collections parameters", group: SET,
    signals: { names: ["credit.?(and)?.?collections?.?parameters?"], headings: ["collectionsparameters", "creditparameters"] },
    // UNVERIFIED: the entity name and every field below.
    entity: { name: "Credit and collections parameters", fields: [t("ParametersKey", "Key", { key: true, required: true }), t("InterestCode", "Default interest code"), t("CollectionLetterSequence", "Collection letter sequence"), b("ActivateCreditManagement", "Credit management on")] },
  },
  codes("rkterm", "Rank payment terms", SET, "Credit management", "Rank payment terms", "PaymentTerms", "Payment terms", { on: "credit", public: "CreditManagementPaymentTermRank", note: null, extra: [n("PaymentTermsRanking", "Rank")] }),
  codes("cmr", "Credit management reasons", SET, "Credit management", "Credit management reasons", "ReasonId", "Reason", { on: "credit", public: "CreditManagementReasonTable" }),
  codes("cmg", "Credit management groups", SET, "Credit management", "Credit management groups", "GroupId", "Credit management group", { on: "credit", public: "CreditManagementGroup", note: "Name" }),
  codes("acst", "Account statuses", SET, "Credit management", "Account statuses", "CustAccountStatusId", "Account status", { on: "credit", public: "CreditManagementAccountStatus", note: "CustAccountStatusDescription", extra: [t("CustBlocked", "Blocked")] }),
  codes("rkdisc", "Rank settlement discounts", SET, "Credit management", "Rank settlement discounts", "CashDiscCode", "Cash discount", { on: "cashdisc", public: "CreditManagementCashDiscountRank", note: null, extra: [n("CashDiscRanking", "Rank")] }),
  {
    id: "hand", kind: "manual", label: "Set by hand in D365", group: SET,
    items: [
      { id: "fsetup", label: "Form setup", detail: "Which print form each document uses", d365: "Accounts receivable > Setup > Forms > Form setup" },
      { id: "fsort", label: "Form sorting", detail: "How documents are sorted on the printed forms", d365: "Accounts receivable > Setup > Forms > Form sorting" },
      { id: "pcal", label: "Payment calendar", detail: "Days on which a payment may fall due", d365: "Accounts receivable > Setup > Payments setup > Payment calendar" },
      { id: "pcalc", label: "Payment calendar configuration", detail: "Which calendar a terms-of-payment code uses", d365: "Accounts receivable > Setup > Payments setup > Payment calendar configuration" },
    ],
  },
  { id: "rec", kind: "reconcile", label: "AR ageing = GL receivables", group: "Sign-off" },
];

// The order of `steps` IS the order D365 needs the records in: A set-up (payments setup, groups and profiles, codes forms and retention, parameters,
// credit management), B masters, C opening balances, D sign-off. Questions and the manual checklists come first and are never pushed.
const ORDER = [
  "q", "wf", "hand",
  "terms", "mop", "payd", "psch", "cdisc", "nag", "nrul",
  "grp", "pp",
  "reason", "wo", "origin", "fnotes", "edoc", "bcls", "bcode", "bfld", "chg", "achg", "cchg", "dchg", "ichg", "int", "ret", "letters", "pool", "cagent",
  "par", "ccpar", "aging",
  "cred", "rkterm", "cmr", "cmg", "acst", "rkdisc",
  "cust", "addr", "bank",
  "open", "reth",
  "rec",
];
const byId = new Map(defined.map((x) => [x.id, x]));
const steps: StepDef[] = ORDER.map((id) => {
  const x = byId.get(id);
  if (!x) throw new Error(`AR step ${id} is not defined`);
  return x;
});
if (steps.length !== defined.length) throw new Error("AR: a step is defined but not in the load order");

const L = (id: string, label: string, path: string, how: CoverageState): CoverageItem => ({ id, label, path, ...how });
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

// The read of PCBS UAT on 2026-12-20 gave this list. Every item of it is here once, with what we do about it (no gap, nothing silently left out).
const coverage: CoverageItem[] = [
  L("par", "Accounts receivable parameters", AR_SETUP, { state: "load", step: "par" }),
  L("arwf", "Accounts receivable workflows", AR_SETUP, { state: "manual", step: "wf", tick: "customer" }),
  L("grp", "Customer groups", AR_SETUP, { state: "load", step: "grp" }),
  L("pp", "Customer posting profiles", AR_SETUP, { state: "load", step: "pp" }),
  L("reason", "Customer reason codes", AR_SETUP, { state: "load", step: "reason" }),
  L("wo", "Customer write-off reason codes", AR_SETUP, { state: "load", step: "wo" }),
  L("edoc", "Electronic document property types", AR_SETUP, { state: "ifYes", step: "edoc", question: "zatca" }),
  L("tradej", "Trade agreement journals", AR_SETUP, { state: "otherModule", module: "Sales and marketing" }),
  L("sacls", "Sales agreement classifications", AR_SETUP, { state: "otherModule", module: "Sales and marketing" }),
  L("origin", "Invoice origin codes", AR_SETUP, { state: "load", step: "origin" }),
  L("bcls", "Billing classifications", AR_SETUP, { state: "ifYes", step: "bcls", question: "billing" }),
  L("bcode", "Billing codes", AR_SETUP, { state: "ifYes", step: "bcode", question: "billing" }),
  L("bfld", "Billing code custom fields", AR_SETUP, { state: "ifYes", step: "bfld", question: "billing" }),
  L("duedate", "Set up calculation for invoice issue due date", AR_SETUP, { state: "notUsed", reason: NOT_USED("The invoice issue due date calculation") }),

  L("fnotes", "Form notes", FORMS, { state: "load", step: "fnotes" }),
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
  L("pcal", "Payment calendar", PAY, { state: "manual", step: "hand", tick: "pcal" }),
  L("pcalc", "Payment calendar configuration", PAY, { state: "manual", step: "hand", tick: "pcalc" }),

  L("nag", "Netting agreements", NET, { state: "ifYes", step: "nag", question: "netting" }),
  L("nrul", "Netting rules", NET, { state: "ifYes", step: "nrul", question: "netting" }),

  L("ccpar", "Credit and collections parameters", CC, { state: "load", step: "ccpar" }),
  L("cmwf", "Credit management workflows", CC, { state: "manual", step: "wf", tick: "credit" }),
  L("ccreason", "Reason codes", CC, { state: "sameAs", item: "reason" }),
  L("ccgrp", "Customer groups", CC, { state: "sameAs", item: "grp" }),
  L("ccpp", "Customer posting profiles", CC, { state: "sameAs", item: "pp" }),
  L("ccforms", "Forms", CC, { state: "sameAs", item: "fnotes" }),
  L("int", "Interest codes", CC, { state: "ifYes", step: "int", question: "interest" }),
  L("letters", "Collection letter sequence", CC, { state: "ifYes", step: "letters", question: "letters" }),
  L("pool", "Customer pools", CC, { state: "ifYes", step: "pool", question: "collections" }),
  L("cagent", "Collections agents", CC, { state: "ifYes", step: "cagent", question: "collections" }),
  L("aging", "Aging period definitions", CC, { state: "ifYes", step: "aging", question: "aging" }),

  L("cred", "Blocking rules", CM, { state: "ifYes", step: "cred", question: "credit" }),
  L("rkterm", "Rank payment terms", CM, { state: "ifYes", step: "rkterm", question: "credit" }),
  L("cmr", "Credit management reasons", CM, { state: "ifYes", step: "cmr", question: "credit" }),
  L("cmg", "Credit management groups", CM, { state: "ifYes", step: "cmg", question: "credit" }),
  L("acst", "Account statuses", CM, { state: "ifYes", step: "acst", question: "credit" }),
  L("rkdisc", "Rank settlement discounts", CM, { state: "ifYes", step: "rkdisc", question: "cashdisc" }),

  L("score", "Scoring groups", RISK, { state: "notUsed", reason: NOT_USED("Credit risk scoring") }),
  L("risk", "Risk classification", RISK, { state: "notUsed", reason: NOT_USED("Credit risk classification") }),
  L("autolim", "Automatic credit limits", RISK, { state: "notUsed", reason: NOT_USED("Automatic credit limits") }),
  L("instype", "Insurance types", INS, { state: "notUsed", reason: NOT_USED("Credit insurance") }),
  L("covtype", "Coverage types", INS, { state: "notUsed", reason: NOT_USED("Credit insurance") }),
  L("proc", "Process automations", "Credit and collections > Setup > Collections process setup", { state: "notUsed", reason: NOT_USED("Collections process automation") }),

  L("ret", "Retention terms", "Project management and accounting", { state: "ifYes", step: "ret", question: "retention" }),

  L("cust", "Customers", "Accounts receivable > Customers", { state: "load", step: "cust" }),
  L("addr", "Addresses and contacts", "Accounts receivable > Customers", { state: "load", step: "addr" }),
  L("bank", "Customer bank accounts", "Accounts receivable > Customers", { state: "load", step: "bank" }),

  L("open", "Open invoices and advances", "Opening balances", { state: "load", step: "open" }),
  L("reth", "Retentions held", "Opening balances", { state: "ifYes", step: "reth", question: "retention" }),
  L("rec", "AR ageing = GL receivables", "Sign-off", { state: "load", step: "rec" }),

  L("daily", "Orders, invoices, payment journals, periodic tasks and inquiries", "Accounts receivable > Orders, Invoices, Payments, Periodic tasks, Inquiries", { state: "dailyWork" }),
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
  questions: [
    {
      key: "multi", group: "Customers", label: "Customers in more than one currency?", options: YN, find: "whether customers are invoiced or pay in more than one currency",
      data: [{ step: "cust", headings: ["currency", "currencycode", "curr"], kind: "distinct", answer: { many: "Yes", one: "No" }, noun: "currencies" }],
    },
    {
      key: "credit", group: "Credit and collections", label: "Check credit limits on sales orders?", options: ["Block and ask approval", "Warn only", "No"], find: "credit limit checks on orders and what happens when a customer is over the limit",
      data: [{ step: "cust", headings: ["creditlimit", "creditmax", "creditlimitamount"], kind: "filled", answer: { none: "No" }, noun: "credit limits" }],
    },
    { key: "advance", group: "Invoicing", label: "Customer advances (prepayments)?", options: YN, find: "customer prepayments or advances and their settlement" },
    { key: "retention", group: "Invoicing", label: "Retention withheld from invoices?", options: YN, find: "retention withheld from customer invoices and its release" },
    { key: "letters", group: "Credit and collections", label: "Collection letters?", options: YN, find: "collection letters or dunning for overdue invoices" },
    { key: "charges", group: "Invoicing", label: "Charges on invoices (freight, customs, insurance)?", options: YN, find: "charges added to customer invoices" },
    { key: "workflow", group: "Customers", label: "Approval for new customers and credit limit changes?", options: YN, find: "approval workflows for customers, credit limits and invoices" },
    { key: "pp", group: "Customers", label: "Receivables account: one for all, or one per customer group?", sub: "A requirements document often asks for posting profiles without saying how many.", options: ["One for all", "Per customer group"], find: "customer posting profiles and the receivables account, one for all or per customer group" },
    { key: "interest", group: "Invoicing", label: "Interest on overdue invoices?", options: YN, find: "interest charged on overdue customer invoices" },
    { key: "aging", group: "Credit and collections", label: "Ageing buckets", sub: "Often only 'configurable'.", options: ["30 / 60 / 90 / 180 / 180+", "30 / 60 / 90 / 90+"], find: "ageing periods or buckets of the customer ageing" },
    { key: "zatca", group: "Invoicing", label: "ZATCA e-invoicing from D365?", options: YN, find: "ZATCA or electronic invoicing (e-invoice) sent from the system to the tax authority" },
    { key: "billing", group: "Invoicing", label: "Free text invoices with billing codes?", options: YN, find: "free text invoices and billing codes or billing classifications" },
    { key: "instalments", group: "Payments", label: "Payment in instalments?", options: YN, find: "customers paying an invoice in instalments or on a payment schedule" },
    { key: "cashdisc", group: "Payments", label: "Cash discounts for early payment?", options: YN, find: "cash discounts for early payment of customer invoices" },
    { key: "netting", group: "Payments", label: "Net customer against vendor balances?", options: YN, find: "netting a customer's balance against the same party as a vendor" },
    { key: "collections", group: "Credit and collections", label: "Collections team works in D365?", options: YN, find: "a collections team that follows overdue customers in the system (customer pools, collections agents)" },
    { key: "number", group: "Customers", label: "Customer numbers", sub: "Keep the old numbers or start a new sequence.", options: ["Keep old numbers", "New sequence"], find: "customer account numbering and number sequences" },
  ],
  steps,
};
