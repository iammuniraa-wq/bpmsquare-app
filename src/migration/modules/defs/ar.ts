import type { EntityField, ModuleDef, StepDef } from "../types";

// Accounts receivable on Finance & Operations. Questions, then the steps in the order D365 needs them (the order of `steps` IS the load order).
// Entity names are as Data management shows them. The field lists are what we know without asking D365; every name is UNVERIFIED against a
// live system until the field list of the entity is read from it (the step's "Read every field" action replaces them).

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const b = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "bool", ...o });
const d = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "date", ...o });

const YN = ["Yes", "No"];
const SET = "AR set-up";
const MASTERS = "AR masters";
const OPENING = "Opening balances";

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "AR questions", group: SET },
  {
    id: "par", kind: "entity", label: "AR parameters and number sequences", group: SET, section: "6.1",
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
    id: "terms", kind: "object", object: "payment_terms", label: "Terms of payment", group: SET, section: "6.1", needs: [],
    signals: { names: ["terms?.?of.?payment", "payment.?terms?"], headings: ["paymenttermid", "paymtermid", "termsofpayment", "numberofdays", "numofdays", "paymentmethod"] },
  },
  {
    id: "mop", kind: "entity", label: "Methods of payment", group: SET, section: "6.1",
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
    id: "pp", kind: "entity", label: "Customer posting profiles", group: SET, section: "6.1", needs: ["pp"], propose: "posting_profiles",
    signals: { names: ["posting.?profiles?"], headings: ["postingprofile", "summaryaccount", "accountrelation"] },
    entity: {
      name: "Customer posting profiles",
      fields: [
        t("PostingProfile", "Posting profile", { key: true, required: true, max: 10 }), t("AccountCode", "Account code", { key: true, required: true }), t("AccountRelation", "Customer group"),
        t("SummaryAccount", "Receivables account", { required: true }), t("Description", "Description", { max: 60 }),
      ],
    },
  },
  {
    id: "grp", kind: "object", object: "customer_groups", label: "Customer groups", group: SET, section: "6.1", needs: [],
    signals: { names: ["customer.?groups?"], headings: ["customergroup", "customergroupid", "clearingperiod", "termsofpayment", "taxgroup"] },
  },
  {
    id: "chg", kind: "entity", label: "Charge codes", group: SET, section: "6.4", on: "charges",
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
    id: "cred", kind: "entity", label: "Credit management", group: SET, section: "6.5", on: "credit",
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
    id: "aging", kind: "entity", label: "Ageing periods", group: SET, section: "6.3",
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
    id: "letters", kind: "entity", label: "Collection letters", group: SET, section: "6.3", on: "letters",
    signals: { names: ["collection"], headings: ["collectionletter", "collectionlettercode", "daysbeforesending"] },
    entity: {
      name: "Collection letter codes",
      fields: [t("CollectionLetterCode", "Collection letter code", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), n("DaysOverdue", "Days overdue"), t("Template", "Letter template"), b("ChargeInterest", "Charge interest")],
    },
  },
  {
    id: "int", kind: "entity", label: "Interest codes", group: SET, on: "interest",
    signals: { names: ["interest"], headings: ["interestcode", "interestrate", "interestpercent"] },
    entity: {
      name: "Interest codes",
      fields: [t("InterestCode", "Interest code", { key: true, required: true, max: 10 }), t("Description", "Description", { max: 60 }), t("InterestType", "Interest type"), n("Percent", "Percent"), t("LedgerAccount", "Ledger account")],
    },
  },
  {
    id: "ret", kind: "entity", label: "Retention terms", group: SET, section: "6.8", on: "retention",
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
  { id: "rec", kind: "reconcile", label: "AR ageing = GL receivables", group: "Sign-off" },
];

export const AR_MODULE: ModuleDef = {
  id: "ar", label: "Accounts receivable", frd: "6", find: "accounts receivable, customers, credit and collections, customer invoices, retention", available: true, targets: ["fo"],
  prereqs: [
    { id: "cur", kind: "confirm", label: "Currencies and rates", sub: "GL module", section: "3.5" },
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module", section: "3.1" },
    { id: "dim", kind: "object", object: "dimension_values", label: "Financial dimensions", sub: "GL module", section: "3.2" },
    { id: "tax", kind: "confirm", label: "VAT codes and groups", sub: "GL module", section: "3.9" },
    { id: "jrn", kind: "confirm", label: "Journal names", sub: "Receipts and opening balance journals", section: "3.6" },
  ],
  questions: [
    {
      key: "multi", label: "Customers in more than one currency?", options: YN, find: "whether customers are invoiced or pay in more than one currency",
      data: [{ step: "cust", headings: ["currency", "currencycode", "curr"], kind: "distinct", answer: { many: "Yes", one: "No" }, noun: "currencies" }],
    },
    {
      key: "credit", label: "Check credit limits on sales orders?", options: ["Block and ask approval", "Warn only", "No"], find: "credit limit checks on orders and what happens when a customer is over the limit",
      data: [{ step: "cust", headings: ["creditlimit", "creditmax", "creditlimitamount"], kind: "filled", answer: { none: "No" }, noun: "credit limits" }],
    },
    { key: "advance", label: "Customer advances (prepayments)?", options: YN, find: "customer prepayments or advances and their settlement" },
    { key: "retention", label: "Retention withheld from invoices?", options: YN, find: "retention withheld from customer invoices and its release" },
    { key: "letters", label: "Collection letters?", options: YN, find: "collection letters or dunning for overdue invoices" },
    { key: "charges", label: "Charges on invoices (freight, customs, insurance)?", options: YN, find: "charges added to customer invoices" },
    { key: "workflow", label: "Approval for new customers and credit limit changes?", options: YN, find: "approval workflows for customers, credit limits and invoices" },
    { key: "pp", label: "Receivables account: one for all, or one per customer group?", sub: "A requirements document often asks for posting profiles without saying how many.", options: ["One for all", "Per customer group"], find: "customer posting profiles and the receivables account, one for all or per customer group" },
    { key: "interest", label: "Interest on overdue invoices?", options: YN, find: "interest charged on overdue customer invoices" },
    { key: "aging", label: "Ageing buckets", sub: "Often only 'configurable'.", options: ["30 / 60 / 90 / 180 / 180+", "30 / 60 / 90 / 90+"], find: "ageing periods or buckets of the customer ageing" },
    { key: "number", label: "Customer numbers", sub: "Keep the old numbers or start a new sequence.", options: ["Keep old numbers", "New sequence"], find: "customer account numbering and number sequences" },
  ],
  steps,
};
