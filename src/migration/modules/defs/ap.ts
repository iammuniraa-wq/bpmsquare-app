import { ACCOUNT_MAP_ITEM } from "../accountMap";
import type { CoverageItem, EntityField, EntityRule, ManualItem, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, WORKFLOW, type EntitySpec } from "./kit";

// Accounts payable on Finance & Operations (docs/design/migration-ap-module.md). A copy inside one D365: the vendor keeps its party, so its name,
// addresses and contacts come with it and are never sent again. Lists and keys marked `verified` were read on a live system; every key written with
// `guess` is UNVERIFIED and is replaced by D365's own key when the reading takes the field list. The menu paths are UNVERIFIED.

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const d = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "date", ...o });
/** UNVERIFIED: a key field whose name is only a guess. */
const guess = (name: string, label: string, max = 20): EntityField => t(name, label, { key: true, required: true, max });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const SET = "AP set-up";
const MASTERS = "AP masters";
const OPENING = "Opening balances";

const BRING = "Bring them", LEAVE = "Leave out";
const ONLY_NAMED = "Only the ones its records name", ALL = "All vendors";
const KEEP_NUMBERS = "Keep old numbers", NEW_SEQUENCE = "New sequence";
const TAX_EMPTY = "Leave empty for now", TAX_KEEP = "Keep the old group";
const HOLD = "Hold", COPY_MAPPED = "Copy with the account map";
const NO_BANK = "Do not copy", COPY_BANK = "Copy them";
const YN = ["Yes", "No"];

// The client holds its tax and posting decisions: until they answer, these fields stay out (open question included), and a tick says what is left.
const heldTax = (fields: string[]): EntityRule => ({ question: "tax", is: [TAX_EMPTY], unanswered: true, notCopied: fields });
const heldPosting = (fields: string[]): EntityRule => ({ question: "posting", is: [HOLD], unanswered: true, notCopied: fields });

/** An item of this floor: per company, recognised in a file by its name. */
const item = (group: string, o: Omit<EntitySpec, "group">): StepDef =>
  entityStep({ group, scope: "co", ...o, signals: o.signals ?? { names: [words(o.label)], headings: o.keys?.[0] ? [o.keys[0].toLowerCase()] : [] } });

const BANK_FIELDS = [
  guess("VendorAccountNumber", "Vendor account"), guess("VendorBankAccountId", "Bank account"),
  t("BankName", "Bank name", { max: 60 }), t("BankAccountNumber", "Account number", { max: 40 }), t("IBAN", "IBAN", { max: 40 }), t("SWIFTCode", "SWIFT"),
  t("RoutingNumber", "Routing number"), t("RoutingNumberType", "Routing number type"), t("CurrencyCode", "Currency"), d("ActiveDate", "Active from"), d("ExpirationDate", "Expires"),
];

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "AP questions", group: SET },

  // The same list as the receivables floor's: a load is per floor, and the vendors need the terms without loading the customers. The second load finds them the same.
  item(SET, { id: "terms", label: "Terms of payment", part: "Payments setup", entity: "PaymentTerm", set: "PaymentTerms", keys: ["Name"], verified: true, extra: [t("Description", "Description", { max: 60 })] }),
  item(SET, {
    id: "mop", label: "Methods of payment", part: "Payments setup", entity: "VendorPaymentMethod", set: "VendorPaymentMethods", after: ["gl:ma"],
    extra: [guess("Name", "Method of payment", 10), t("Description", "Description", { max: 60 }), t("PaymentType", "Payment type"), t("AccountType", "Account type"), t("PaymentAccount", "Payment account")],
    rules: [heldPosting(["^PaymentAccount", "^AccountType$", "^Bridging"])],
    signals: { names: ["(methods?|modes?).?of.?payment", "payment.?(methods?|modes?)"], headings: ["methodofpayment", "paymmode", "paymenttype"] },
  }),
  item(SET, {
    id: "cdisc", label: "Cash discounts", part: "Payments setup", entity: "CashDiscount", set: "CashDiscounts", keys: ["CashDiscountCode"], verified: true, on: "cashdisc", after: ["gl:ma"],
    extra: [t("Description", "Description", { max: 60 }), n("Percent", "Percent"), n("NumberOfDays", "Days")], rules: [heldPosting(["Account"])],
  }),
  item(SET, { id: "dlvt", label: "Terms of delivery", part: "Delivery", entity: "DeliveryTerm", set: "DeliveryTerms", extra: [guess("TermsCode", "Terms of delivery", 10), t("Description", "Description", { max: 60 })] }),
  // UNVERIFIED: every name. ModesOfDelivery answered 404; the reading tries each entity name and takes the list D365 names. By hand until one answers.
  item(SET, { id: "dlvm", label: "Modes of delivery", part: "Delivery", entity: "DeliveryModeV2", alt: ["DeliveryMode", "ModeOfDelivery"] }),
  item(SET, {
    id: "grp", label: "Vendor groups", part: "Groups and profiles", entity: "VendorGroup", set: "VendorGroups", after: ["ap:terms", "gl:taxg"],
    extra: [guess("VendorGroupId", "Vendor group", 10), t("Description", "Description", { max: 60 }), t("DefaultPaymentTermName", "Terms of payment")],
    refs: [{ field: "DefaultPaymentTermName", item: "ap:terms", match: "Name" }], rules: [heldTax(["TaxGroup"])],
  }),
  // UNVERIFIED: the entity names (VendorPostingProfiles answered 404). Its account fields are not known until the field list is read, so the account map
  // cannot translate them yet: copying would send the old company's accounts. Off while the client holds posting, by hand when they say copy.
  item(SET, {
    id: "pp", label: "Vendor posting profiles", part: "Groups and profiles", entity: "VendorPostingProfile", alt: ["VendorPostingProfileHeader", "VendVendorPostingProfile"], on: "posting",
    after: ["ap:grp", "gl:mach", ACCOUNT_MAP_ITEM], rules: [{ question: "posting", is: [COPY_MAPPED], hand: true }],
  }),
  // A company keeps its own parameters: they name its own sequences and journals. Read and shown, never written. UNVERIFIED: the names.
  item(SET, { id: "par", label: "Accounts payable parameters", part: "Parameters", entity: "VendorParameters", alt: ["VendParameters"], keys: [], shape: "one", write: "never", signals: { names: ["(accounts.?payable|vendor).?parameters?"], headings: [] } }),

  item(MASTERS, {
    id: "vend", label: "Vendors", entity: "VendorV3", set: "VendorsV3", on: "vendors", splits: true,
    after: ["ap:grp", "ap:terms", "ap:mop", "ap:dlvt", "ap:dlvm", "gl:taxg"],
    extra: [
      guess("VendorAccountNumber", "Vendor account"), t("VendorOrganizationName", "Name", { max: 100 }), t("VendorGroupId", "Vendor group"), t("CurrencyCode", "Currency"),
      t("DefaultPaymentTermsName", "Terms of payment"), t("DefaultVendorPaymentMethodName", "Method of payment"), t("DefaultDeliveryTermsCode", "Terms of delivery"),
      t("SalesTaxGroupCode", "Sales tax group"), t("InvoiceVendorAccountNumber", "Invoice account"), t("VendorPartyNumber", "Party"),
    ],
    // UNVERIFIED: every field name below.
    refs: [
      { field: "VendorGroupId", item: "ap:grp" }, { field: "DefaultPaymentTermsName", item: "ap:terms", match: "Name" }, { field: "DefaultVendorPaymentMethodName", item: "ap:mop", match: "Name" },
      { field: "DefaultDeliveryTermsCode", item: "ap:dlvt" }, { field: "SalesTaxGroupCode", item: "gl:taxg", match: "TaxGroupCode" }, { field: "InvoiceVendorAccountNumber", item: "ap:vend" },
    ],
    // The default bank account is set by its own item after the bank accounts. The party already has its address and contacts: sent again they add a second.
    notCopied: ["^BankAccountId$", "^Address", "^PrimaryContact", "^FormattedPrimaryAddress"],
    rules: [
      heldTax(["^SalesTaxGroupCode$", "^WithholdingTax"]), heldPosting(["^DefaultOffset"]),
      // UNVERIFIED: InsuranceVendor is the one vendor field of a fixed asset read so far (34 vendors on 187 assets).
      { question: "which", is: [ONLY_NAMED], unanswered: true, onlyNamedBy: [{ item: "fa:asset", field: "InsuranceVendor" }] },
      // A number drawn from the new company's sequence cannot be taken from outside that company.
      { question: "number", is: [NEW_SEQUENCE], hand: true },
    ],
    numbered: { sequence: "VendAccount", label: "Vendor account" },
    signals: { names: ["vendor.?(master|list|accounts?|data)", "^vendors?$", "suppliers?"], headings: ["vendoraccount", "vendoraccountnumber", "vendorgroup", "vendorgroupid", "vendorname"] },
  }),
  // Personal and banking data: only these fields exist for the cockpit. Not even read before a person answers "Copy them".
  item(MASTERS, {
    id: "bank", label: "Vendor bank accounts", entity: "VendorBankAccount", set: "VendorBankAccounts", on: "bank", after: ["ap:vend"],
    extra: BANK_FIELDS, refs: [{ field: "VendorAccountNumber", item: "ap:vend" }], follows: { field: "VendorAccountNumber", item: "ap:vend" },
    personal: true, readWhenOn: true, masked: ["^BankAccountNumber$", "^IBAN$", "^RoutingNumber$", "^SWIFTCode$"],
    signals: { names: ["vendor.?bank"], headings: ["vendorbankaccountid", "iban", "swiftcode"] },
  }),
  item(MASTERS, {
    id: "vbank", label: "Default bank account of each vendor", entity: "VendorV3", set: "VendorsV3", on: "bank", after: ["ap:bank"],
    extra: [guess("VendorAccountNumber", "Vendor account"), t("BankAccountId", "Default bank account")],
    refs: [{ field: "BankAccountId", item: "ap:bank", match: "VendorBankAccountId" }], follows: { field: "VendorAccountNumber", item: "ap:vend" },
    updateOnly: true, personal: true, readWhenOn: true, signals: { names: ["vendor.?default.?bank"], headings: [] },
  }),

  // One journal, never sent record by record: a second send would post twice.
  entityStep({
    id: "open", label: "Open vendor invoices and advances", group: OPENING, part: OPENING, on: "openbal", cutover: true, journal: true, scope: "co",
    // Not an entity name on purpose: it is never read and never sent.
    entity: "Vendor invoice journal lines (opening)",
    keys: ["JournalBatchNumber", "LineNumber"], required: ["TransactionDate", "VendorAccount", "CurrencyCode"], extra: [n("Amount", "Amount"), t("Invoice", "Invoice"), d("DueDate", "Due date")],
    refs: [{ field: "VendorAccount", item: "ap:vend" }], after: ["ap:vend", "ap:pp", "gl:jn"],
    signals: { names: ["open.?(vendor|payables?|invoices?)", "vendor.?(invoices?|balances?)", "payables?.?ageing"], headings: ["invoice", "duedate", "openamount", "vendoraccount"] },
  }),

  manualStep("wf", "Approval workflows", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "vendor", label: "Vendor changes", detail: "Proposed vendor changes workflow", d365: "Accounts payable > Setup > Accounts payable workflows", assist: WORKFLOW },
    { id: "invoice", label: "Vendor invoices", detail: "Vendor invoice workflow", d365: "Accounts payable > Setup > Accounts payable workflows", assist: WORKFLOW },
    { id: "bank", label: "Vendor bank account approval", detail: "New bank accounts wait for approval; the default bank account is then refused until approved.", d365: "Accounts payable > Setup > Accounts payable workflows", assist: WORKFLOW },
    { id: "payment", label: "Payment journals", detail: "Vendor payment journal workflow", d365: "Accounts payable > Setup > Accounts payable workflows", assist: WORKFLOW },
  ], { on: "workflow" }),
  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "seq", label: "Number sequence for vendor accounts", detail: "The new company's own, taking typed numbers while old numbers are kept.", d365: "Accounts payable > Setup > Accounts payable parameters > Number sequences",
      assist: { read: { set: "NumberSequencesV2References", scope: { companyField: "ScopeValue" }, fields: ["DataTypeName", "NumberSequenceCode"] }, check: { kind: "rows" }, why: "whySeqCodes" } },
    { id: "taxlater", label: "Sales tax group on vendors and vendor groups", detail: "While the tax answer is 'Leave empty for now': set it once the client decides.", d365: "Accounts payable > Vendors > All vendors" },
    { id: "pplater", label: "Vendor posting profiles and payment accounts", detail: "Once the client decides the accounts. The account map translates them.", d365: "Accounts payable > Setup > Vendor posting profiles" },
    { id: "bankgrp", label: "Bank groups the bank accounts name", detail: "Cash and bank is not part of this copy.", d365: "Cash and bank management > Setup > Bank groups", on: "bank" },
    { id: "missacc", label: "Accounts the new chart lacks", detail: "Create them on the Ledger floor (Main accounts), never here.", d365: "General ledger > Chart of accounts > Accounts > Main accounts" },
    { id: "forms", label: "Form setup", detail: "Which print form each purchase document uses", d365: "Accounts payable > Setup > Forms > Form setup" },
    { id: "chg", label: "Vendor charge groups", detail: "Charges on vendor invoices", d365: "Accounts payable > Setup > Charges setup > Vendor charge groups" },
    { id: "buyer", label: "Buyer groups", detail: "Who buys for which vendors", d365: "Accounts payable > Setup > Buyer groups" },
  ] as ManualItem[]),
];

const AP = "Accounts payable > Setup";
const PAY = `${AP} > Payments setup`;
const L = cov;
const NOT = (what: string): string => `${what} is not part of this copy; it can be set up in D365 when the client asks for it.`;

const coverage: CoverageItem[] = [
  L("terms", "Terms of payment", PAY, { state: "load", step: "terms" }),
  L("mop", "Methods of payment", PAY, { state: "load", step: "mop" }),
  L("cdisc", "Cash discounts", PAY, { state: "ifYes", step: "cdisc", question: "cashdisc" }),
  L("dlvt", "Terms of delivery", "Procurement and sourcing > Setup > Distribution", { state: "load", step: "dlvt" }),
  L("dlvm", "Modes of delivery", "Procurement and sourcing > Setup > Distribution", { state: "load", step: "dlvm" }),
  L("grp", "Vendor groups", AP, { state: "load", step: "grp" }),
  L("pp", "Vendor posting profiles", AP, { state: "ifYes", step: "pp", question: "posting" }),
  L("par", "Accounts payable parameters", AP, { state: "load", step: "par" }),
  L("vend", "Vendors", "Accounts payable > Vendors", { state: "ifYes", step: "vend", question: "vendors" }),
  L("addr", "Addresses and contacts", "Accounts payable > Vendors", { state: "sameAs", item: "vend" }),
  L("bank", "Vendor bank accounts", "Accounts payable > Vendors", { state: "ifYes", step: "bank", question: "bank" }),
  L("vbank", "Default bank account of each vendor", "Accounts payable > Vendors", { state: "ifYes", step: "vbank", question: "bank" }),
  L("open", "Open vendor invoices and advances", "Opening balances", { state: "ifYes", step: "open", question: "openbal" }),
  L("apwf", "Accounts payable workflows", AP, { state: "assist", step: "wf", tick: "vendor" }),
  L("invwf", "Vendor invoice workflow", AP, { state: "assist", step: "wf", tick: "invoice" }),
  L("bankwf", "Vendor bank account approval", AP, { state: "assist", step: "wf", tick: "bank" }),
  L("paywf", "Payment journal workflow", AP, { state: "assist", step: "wf", tick: "payment" }),
  L("hand-seq", "Number sequence for vendor accounts", `${AP} > Accounts payable parameters`, { state: "assist", step: "hand", tick: "seq" }),
  L("taxlater", "Sales tax group on vendors", "Accounts payable > Vendors", { state: "manual", step: "hand", tick: "taxlater" }),
  L("pplater", "Posting profiles and payment accounts", AP, { state: "manual", step: "hand", tick: "pplater" }),
  L("bankgrp", "Bank groups", "Cash and bank management > Setup", { state: "manual", step: "hand", tick: "bankgrp" }),
  L("missacc", "Accounts the new chart lacks", "General ledger > Chart of accounts", { state: "manual", step: "hand", tick: "missacc" }),
  L("forms", "Form setup", `${AP} > Forms`, { state: "manual", step: "hand", tick: "forms" }),
  L("chg", "Vendor charge groups", `${AP} > Charges setup`, { state: "manual", step: "hand", tick: "chg" }),
  L("buyer", "Buyer groups", AP, { state: "manual", step: "hand", tick: "buyer" }),

  L("taxg", "Sales tax groups", "Tax > Indirect taxes > Sales tax", { state: "otherModule", module: "General ledger" }),
  L("wht", "Withholding tax", "Tax > Withholding tax", { state: "otherModule", module: "General ledger" }),
  L("seqgl", "Number sequences", "Organization administration > Number sequences", { state: "otherModule", module: "General ledger" }),
  L("jngl", "Journal names", "General ledger > Journal setup", { state: "otherModule", module: "General ledger" }),
  L("po", "Purchase orders and agreements", "Procurement and sourcing", { state: "otherModule", module: "Procurement" }),
  L("cat", "Vendor catalogs", "Procurement and sourcing > Catalogs", { state: "otherModule", module: "Procurement" }),
  L("price", "Price and discount groups", "Procurement and sourcing > Prices and discounts", { state: "otherModule", module: "Procurement" }),
  L("collab", "Vendor collaboration", "Procurement and sourcing > Vendor collaboration", { state: "notUsed", reason: NOT("Vendor collaboration") }),
  L("capture", "Invoice capture", "Accounts payable > Invoice capture", { state: "notUsed", reason: NOT("Invoice capture") }),
  L("prepay", "Prepayment set-up", `${AP} > Prepayment`, { state: "notUsed", reason: NOT("Vendor prepayment set-up") }),
  L("1099", "1099 reporting", `${AP} > 1099`, { state: "notUsed", reason: NOT("1099 reporting (United States only)") }),
  L("recon", "AP ageing = GL payables", "Sign-off", { state: "notUsed", reason: "The sign-off comparison reads receivables only; no payables balance is moved by the cockpit, so there is nothing to compare." }),
  L("daily", "Invoices, payments and settlements", "Accounts payable > Invoices, Payments, Periodic tasks", { state: "dailyWork" }),
];

const questions: Question[] = [
  {
    key: "vendors", group: "Vendors", label: "Vendors", title: "Bring the vendors?", ask: "always", options: [BRING, LEAVE], offWhen: [LEAVE], standard: BRING,
    find: "vendors, suppliers, the vendor master list",
  },
  {
    key: "which", group: "Vendors", label: "Which vendors", title: "Which vendors go to the new company?", ask: "always", when: { key: "vendors", is: BRING },
    options: [ONLY_NAMED, ALL], standard: ONLY_NAMED, tip: "apWhich", subs: { [ONLY_NAMED]: "Those its fixed assets name, for now" },
    find: "which vendors move to the new company: all of them, or only those its own records need",
  },
  {
    key: "number", group: "Vendors", label: "Vendor numbers", title: "Keep the old vendor numbers?", ask: "always", when: { key: "vendors", is: BRING },
    options: [KEEP_NUMBERS, NEW_SEQUENCE], standard: KEEP_NUMBERS, subs: { [NEW_SEQUENCE]: "Set by hand in D365" },
    find: "vendor account numbering and number sequences",
  },
  {
    key: "tax", group: "Vendors", label: "Sales tax group on vendors", title: "Sales tax group on vendors and vendor groups?", ask: "always",
    options: [TAX_EMPTY, TAX_KEEP], standard: TAX_EMPTY, tip: "apTax", subs: { [TAX_EMPTY]: "Set later, listed under Set by hand" },
    find: "sales tax groups and withholding tax on vendors",
  },
  {
    key: "posting", group: "Vendors", label: "Vendor posting profiles and payment accounts", title: "Copy the vendor posting profiles and payment accounts?", ask: "always",
    options: [HOLD, COPY_MAPPED], offWhen: [HOLD], standard: HOLD, tip: "apPosting", subs: { [HOLD]: "Set later, listed under Set by hand" },
    find: "vendor posting profiles, payables accounts, payment accounts of methods of payment",
  },
  {
    key: "bank", group: "Vendors", label: "Vendor bank accounts", title: "Copy the vendors' bank accounts?", ask: "always", when: { key: "vendors", is: BRING },
    options: [NO_BANK, COPY_BANK], offWhen: [NO_BANK], standard: NO_BANK, tip: "apBank", subs: { [NO_BANK]: "Not read, not copied", [COPY_BANK]: "Only once the client confirmed it" },
    find: "vendor bank accounts, IBAN, payment bank details",
  },
  { key: "cashdisc", group: "Payments", label: "Cash discounts from vendors?", options: YN, standard: "No", find: "cash discounts vendors give for early payment", infer: { item: "ap:cdisc", kind: "any", yes: "Yes", no: "No" } },
  { key: "openbal", group: "Opening balances", label: "Open vendor invoices", title: "Bring the open vendor invoices?", options: [LEAVE, BRING], offWhen: [LEAVE], standard: LEAVE, find: "open vendor invoices, advances and payables at cut-over" },
  { key: "workflow", group: "Vendors", label: "Approval for vendor changes and invoices?", options: YN, standard: "No", find: "approval workflows for vendors, vendor bank accounts, vendor invoices and payments" },
];

export const AP_MODULE: ModuleDef = {
  id: "ap", label: "Accounts payable", frd: "5", available: true, targets: ["fo"],
  // A copy inside one D365: the party, its addresses and contacts are kept. A move into another D365 needs the addresses sent, which this module does not do.
  find: "accounts payable, vendors, suppliers, vendor groups, vendor bank accounts, vendor invoices, payments",
  sequences: ["Vendor account"],
  coverage,
  prereqs: [
    { id: "cur", kind: "confirm", label: "Currencies and rates", sub: "GL module" },
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module" },
    { id: "dim", kind: "object", object: "dimension_values", label: "Financial dimensions", sub: "GL module" },
    { id: "tax", kind: "confirm", label: "VAT codes and groups", sub: "GL module" },
    { id: "jrn", kind: "confirm", label: "Journal names", sub: "Payment and opening balance journals" },
  ],
  questions,
  steps,
};
