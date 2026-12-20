import type { Canonical, FieldRule, LoadRecord, ObjectId, Scalar } from "../../contract";
import { defaultDisplay, ledgerDisplay, parseDims, RecordError, type DimFormat } from "./dims";
import { crc32 } from "./zip";
import { roundMoney, roundTo } from "../../engine/decimal";
import type { EntityFile } from "./files";

// What each of the 22 objects becomes in Finance & Operations: the Data management entity, its staging columns, and the value of each.
// A staging column is the entity field name in upper case. Checked on 2026-12-16 against Microsoft's published entity definitions
// (github.com/microsoft/CDM, operationsCommon/Entities) and the dual-write mapping reference on Microsoft Learn, unless marked UNVERIFIED.
// Enum values (Organization, Item, Cust, ...) are the names the entity exports. UNVERIFIED as a group: no live system was at hand.

export type Need = "ledger" | "formats" | "sites" | "journal" | "stockJournal";

export type Ctx = {
  company: string; tag: string; cutover: string; extra: FieldRule[];
  /** Chart of accounts and currency of the company's ledger. */
  chart: string | null; currency: string | null;
  ledgerFormat: DimFormat | null; defaultFormat: DimFormat | null;
  /** Warehouse -> site, and the sites there are, as the new system has them now. */
  warehouseSite: Map<string, string>; sites: Set<string>;
  journalName: string | null; offsetAccount: string | null;
  stockJournalName: string | null; stockOffsetAccount: string | null;
  /** A fresh journal number, 10 characters, for the nth journal of this load. */
  /** The journal number for a label: the same label in the same run gives the same journal, so a second load lands in it. */
  journalNo(label: string): string;
};

/** One data file plus, for each row, the record it carries: its index in the load, or "all" when every record depends on the row. */
export type BuiltFile = EntityFile & { key: string[]; owner: (number | number[] | "all")[] };
export type Built = { files: BuiltFile[]; skipped: { index: number; message: string }[] };

type Val = (d: Canonical, ctx: Ctx) => Scalar;
type Col = { name: string; field: string | null; val: Val };
type Spec = {
  needs: Need[];
  /** Field of the common model -> field name in the new system; null = the new system does not take it. */
  fields: Record<string, string | null>;
  /** New-system names an added field may carry that steer the load instead of becoming a column. */
  settings?: string[];
  build(records: LoadRecord[], ctx: Ctx): Built;
};

const up = (s: string): string => s.toUpperCase();
const f = (name: string, field: string, map?: (v: Scalar, d: Canonical, ctx: Ctx) => Scalar): Col => ({ name, field, val: (d, ctx) => (map ? map(d[field] ?? null, d, ctx) : d[field] ?? null) });
const k = (name: string, value: Scalar | Val): Col => ({ name, field: null, val: typeof value === "function" ? value : () => value });
const num = (v: Scalar): number => (typeof v === "number" ? v : Number(v) || 0);
const text = (v: Scalar): string => (v === null || v === undefined ? "" : String(v));
const dimsDefault = (name: string): Col => f(name, "dimensions", (v, _d, ctx) => defaultDisplay(ctx.defaultFormat, parseDims(v)));
const hold = (v: Scalar): Scalar => (v === true ? "All" : v === false ? "No" : null);

const SETTINGS = ["JournalName", "OffsetAccount"];
/** Added fields ("x:<name>") become columns of the main file under the name the user gave. */
function extraCols(ctx: Ctx, settings: string[] = []): Col[] {
  const skip = new Set(settings.map((s) => s.toLowerCase()));
  return ctx.extra.filter((r) => r.field.startsWith("x:") && r.target && !skip.has(r.target.toLowerCase()) && r.rule !== "empty")
    .map((r) => ({ name: r.target as string, field: r.field, val: (d: Canonical) => d[r.field] ?? null }));
}
/** A steering value: an added field with a fixed value and one of the names in SETTINGS. */
export function setting(extra: FieldRule[], name: string): string | null {
  const r = extra.find((x) => x.field.startsWith("x:") && x.target?.toLowerCase() === name.toLowerCase());
  return r?.fixed?.trim() || null;
}

type Entity = { entity: string; target: string; key: string[]; cols: Col[] };

function rows(e: Entity, records: LoadRecord[], ctx: Ctx, extra: Col[], skipped: Built["skipped"], dead: Set<number>): BuiltFile {
  // An added field never repeats a column the entity already writes: ours wins, so the file carries each column once.
  const own = new Set(e.cols.map((c) => c.name.toLowerCase()));
  const cols = [...e.cols, ...extra.filter((c) => !own.has(c.name.toLowerCase()))];
  const file: BuiltFile = { entity: e.entity, target: e.target, key: e.key.map(up), columns: cols.map((c) => up(c.name)), rows: [], owner: [] };
  records.forEach((r, i) => {
    if (dead.has(i)) return;
    try {
      file.rows.push(cols.map((c) => c.val(r.data, ctx)));
      file.owner.push(i);
    } catch (e2) {
      if (!(e2 instanceof RecordError)) throw e2;
      dead.add(i);
      skipped.push({ index: i, message: e2.message });
    }
  });
  return file;
}

const fieldsOf = (entities: Entity[], none: string[]): Record<string, string | null> => {
  const out: Record<string, string | null> = Object.fromEntries(none.map((n) => [n, null]));
  for (const e of entities) for (const c of e.cols) if (c.field && !(c.field in out && out[c.field])) out[c.field] = c.name;
  return out;
};

/** One or more entities fed row for row from the records, in the order they must load. Added fields go to the last one. */
function simple(entities: Entity[], o: { needs?: Need[]; none?: string[]; names?: Record<string, string> } = {}): Spec {
  return {
    needs: o.needs ?? [],
    fields: { ...fieldsOf(entities, o.none ?? []), ...o.names },
    build(records, ctx) {
      const skipped: Built["skipped"] = [];
      const dead = new Set<number>();
      // The last entity first: a record it cannot build must not leave a half in an earlier file.
      const last = rows(entities[entities.length - 1], records, ctx, extraCols(ctx), skipped, dead);
      const files = [...entities.slice(0, -1).map((e) => rows(e, records, ctx, [], skipped, dead)), last];
      return { files: files.filter((x) => x.rows.length), skipped };
    },
  };
}

// ---- set-up and master data --------------------------------------------------------------------------------------------------------------

const party = (who: "customer" | "vendor"): Spec => {
  const c = who === "customer";
  return simple([{
    entity: c ? "Customers V3" : "Vendors V2", target: c ? "CUSTCUSTOMERV3ENTITY" : "VENDVENDORV2ENTITY", key: [c ? "CustomerAccount" : "VendorAccountNumber"],
    cols: [
      f(c ? "CustomerAccount" : "VendorAccountNumber", "number"),
      k(c ? "PartyType" : "VendorPartyType", "Organization"),
      f(c ? "OrganizationName" : "VendorOrganizationName", "name"),
      f(c ? "CustomerGroupId" : "VendorGroupId", "group"),
      // Finance & Operations wants a currency on every customer and vendor; the company's own is the fallback.
      f(c ? "SalesCurrencyCode" : "CurrencyCode", "currency", (v, _d, ctx) => v ?? ctx.currency),
      f(c ? "PaymentTerms" : "DefaultPaymentTermsName", "payment_terms"),
      f(c ? "SalesTaxGroup" : "SalesTaxGroupCode", "tax_group"),
      f("TaxExemptNumber", "tax_number"),
      f("AddressStreet", "address"), f("AddressCity", "city"), f("AddressZipCode", "postcode"), f("AddressCountryRegionId", "country"),
      f(c ? "PrimaryContactPhone" : "PrimaryPhoneNumber", "phone"),
      f(c ? "PrimaryContactEmail" : "PrimaryEmailAddress", "email"),
      ...(c ? [f("CreditLimit", "credit_limit")] : []),
      f("OnHoldStatus", "blocked", hold),
      dimsDefault(c ? "DefaultDimensionDisplayValue" : "DefaultLedgerDimensionDisplayValue"),
    ],
  }], { needs: ["ledger", "formats"] });
};

const ITEM_TYPE = (v: Scalar): Scalar => (text(v).toLowerCase() === "service" ? "Service" : "Item");

const orderHead = (who: "customer" | "vendor"): Spec => {
  const c = who === "customer";
  return simple([{
    entity: c ? "Sales order headers V2" : "Purchase order headers V2", target: c ? "SALESORDERHEADERV2ENTITY" : "PURCHPURCHASEORDERHEADERV2ENTITY",
    key: [c ? "SalesOrderNumber" : "PurchaseOrderNumber"],
    cols: [
      f(c ? "SalesOrderNumber" : "PurchaseOrderNumber", "number"),
      f(c ? "OrderingCustomerAccountNumber" : "OrderVendorAccountNumber", "party"),
      ...(c ? [] : [f("AccountingDate", "order_date")]),
      f(c ? "RequestedShippingDate" : "RequestedDeliveryDate", "delivery_date"),
      f(c ? "CustomersOrderReference" : "VendorOrderReference", "reference"),
      f("CurrencyCode", "currency", (v, _d, ctx) => v ?? ctx.currency),
      f("PaymentTermsName", "payment_terms"),
      f(c ? "DefaultShippingWarehouseId" : "DefaultReceivingWarehouseId", "warehouse"),
      dimsDefault("DefaultLedgerDimensionDisplayValue"),
    ],
    // A sales order header has no field for the day the order was taken: the new system stamps the day it is created.
  }], { needs: ["ledger", "formats"], none: c ? ["order_date"] : [] });
};

const orderLine = (who: "customer" | "vendor"): Spec => {
  const c = who === "customer";
  // Sales order lines V2 has no LineNumber; LineCreationSequenceNumber is its place in the order.
  const line = c ? "LineCreationSequenceNumber" : "LineNumber";
  return simple([{
    entity: c ? "Sales order lines V2" : "Purchase order lines V2", target: c ? "SALESORDERLINEV2ENTITY" : "PURCHPURCHASEORDERLINEV2ENTITY",
    key: [c ? "SalesOrderNumber" : "PurchaseOrderNumber", line],
    cols: [
      f(c ? "SalesOrderNumber" : "PurchaseOrderNumber", "order"),
      f(line, "line"),
      f("ItemNumber", "item"),
      f("LineDescription", "description"),
      f(c ? "OrderedSalesQuantity" : "OrderedPurchaseQuantity", "quantity"),
      f(c ? "SalesUnitSymbol" : "PurchaseUnitSymbol", "unit"),
      f(c ? "SalesPrice" : "PurchasePrice", "price"),
      f("LineDiscountPercentage", "discount_pct"),
      f(c ? "ShippingWarehouseId" : "ReceivingWarehouseId", "warehouse"),
      f("SalesTaxItemGroupCode", "tax_group"),
      dimsDefault("DefaultLedgerDimensionDisplayValue"),
    ],
  }], { needs: ["formats"] });
};

/** A warehouse needs a site in Finance & Operations; a warehouse that comes without one goes to this site. */
export const DEFAULT_SITE = "MAIN";

const warehouses: Spec = {
  needs: ["sites"],
  fields: { code: "WarehouseId", name: "WarehouseName", site: "OperationalSiteId" },
  build(records, ctx) {
    const site = (d: Canonical): string => text(d.site) || DEFAULT_SITE;
    const bySite = new Map<string, number[]>();
    records.forEach((r, i) => bySite.set(site(r.data), [...(bySite.get(site(r.data)) ?? []), i]));
    // Only sites the new system does not have: sending an existing one would put our name over theirs.
    const fresh = [...bySite.keys()].filter((s) => !ctx.sites.has(s));
    const sites: BuiltFile = {
      entity: "Sites", target: "INVENTOPERATIONALSITEENTITY", key: ["SITEID"], columns: ["SITEID", "SITENAME"],
      rows: fresh.map((s) => [s, s]), owner: fresh.map((s) => bySite.get(s) ?? []),
    };
    const skipped: Built["skipped"] = [];
    const main = rows({
      entity: "Warehouses", target: "INVENTWAREHOUSEENTITY", key: ["WarehouseId"],
      cols: [f("WarehouseId", "code"), f("WarehouseName", "name"), f("OperationalSiteId", "site", (_v, d) => site(d)), k("WarehouseType", "Standard")],
    }, records, ctx, extraCols(ctx), skipped, new Set());
    return { files: [sites, main].filter((x) => x.rows.length), skipped };
  },
};

// ---- journals ----------------------------------------------------------------------------------------------------------------------------

/** "header_lines": the journal header entity and the journal line entity. "flat": the one General journal entity, which carries both. */
const bytes = new TextEncoder();
// UNVERIFIED: that importing a line with the journal and line number of an unposted line replaces it (the entity key is journal number + line number).
/** A line number made from the record key, so loading the same record again replaces its line instead of adding one. Up to 2^49: exact as a number. */
export function lineNo(key: string): number {
  return (crc32(bytes.encode(key + "\u0001")) & 0x1ffff) * 4294967296 + crc32(bytes.encode(key)) + 1;
}

export const CONTROL_TEXT = "Opening balance (control account)";

export const JOURNAL_SHAPE: "header_lines" | "flat" = "header_lines";

type JournalLine = {
  journal: number; date: Scalar; type: "Ledger" | "Cust" | "Vend" | "Bank"; account: string; dims: string | null;
  debit: number; credit: number; currency: string | null; rate: number | null; text: string; invoice?: Scalar; documentDate?: Scalar; due?: Scalar;
};

const describe = (ctx: Ctx, object: ObjectId, more = ""): string => `${ctx.tag} ${object}${more ? " " + more : ""}`.slice(0, 60);

function need<T>(v: T | null, message: string): T {
  if (v === null || v === undefined || v === "") throw new Error(message);
  return v;
}
const noJournal = (c: string): string => `Company ${c} has no general journal name to use. Make one of the type Daily, or add a field with the new-system name JournalName and a fixed value`;
const noOffset = (c: string): string => `No account for the opening offset in company ${c}. Give the journal name a fixed offset account, or add a field with the new-system name OffsetAccount and a fixed value`;
const noLedger = (c: string): string => `Company ${c} has no ledger yet. Set up its ledger (chart of accounts, currency, fiscal calendar) in the new system first`;

/** Every line carries the opening offset account as its other side, so each line balances by itself and the journal nets to zero whatever arrives. */
function journal(object: ObjectId, records: LoadRecord[], ctx: Ctx, lineOf: (d: Canonical, journalOf: (label: string) => number) => JournalLine): Built {
  const name = need(ctx.journalName, noJournal(ctx.company));
  const offset = ledgerDisplay(ctx.ledgerFormat, need(ctx.offsetAccount, noOffset(ctx.company)), []);
  need(ctx.currency, noLedger(ctx.company));
  const flat = JOURNAL_SHAPE === "flat";
  const journals: string[] = [];
  const journalOf = (label: string): number => (journals.includes(label) ? journals.indexOf(label) : journals.push(label) - 1);
  const extra = extraCols(ctx, SETTINGS);
  const lines: BuiltFile = {
    entity: flat ? "General journal" : "Journal lines", target: flat ? "LEDGERJOURNALENTITY" : "LEDGERJOURNALLINEENTITY", key: ["JOURNALBATCHNUMBER", "LINENUMBER"],
    columns: [
      "JOURNALBATCHNUMBER", ...(flat ? ["JOURNALNAME", "DESCRIPTION"] : []), "LINENUMBER", "TRANSDATE", "ACCOUNTTYPE", "ACCOUNTDISPLAYVALUE", "DEFAULTDIMENSIONDISPLAYVALUE",
      "DEBITAMOUNT", "CREDITAMOUNT", "CURRENCYCODE", flat ? "EXCHANGERATE" : "EXCHRATE", "TEXT", "INVOICE", "DOCUMENTDATE", "DUEDATE", "OFFSETACCOUNTTYPE", "OFFSETACCOUNTDISPLAYVALUE",
      ...extra.map((c) => up(c.name)),
    ],
    rows: [], owner: [],
  };
  const skipped: Built["skipped"] = [];
  const used = new Map<number, number[]>();
  records.forEach((r, i) => {
    try {
      const made = lineOf(r.data, journalOf);
      // A control account: its open items post it, so this balance goes against the offset account itself and nets to nothing.
      const l = r.control ? { ...made, account: ctx.offsetAccount as string, dims: null, text: CONTROL_TEXT } : made;
      const account = l.type === "Ledger" ? ledgerDisplay(ctx.ledgerFormat, l.account, parseDims(l.dims)) : l.account;
      const dims = l.type === "Ledger" ? null : defaultDisplay(ctx.defaultFormat, parseDims(l.dims));
      const no = ctx.journalNo(`${object} ${journals[l.journal] ?? ""}`);
      lines.rows.push([
        no, ...(flat ? [name, describe(ctx, object, journals[l.journal])] : []), lineNo(r.key), l.date, l.type, account, dims,
        roundMoney(l.debit, l.currency ?? ctx.currency) || null, roundMoney(l.credit, l.currency ?? ctx.currency) || null, l.currency ?? ctx.currency, l.rate, l.text.slice(0, 60), l.invoice ?? null, l.documentDate ?? null, l.due ?? null, "Ledger", offset,
        ...extra.map((c) => c.val(r.data, ctx)),
      ]);
      lines.owner.push(i);
      used.set(l.journal, [...(used.get(l.journal) ?? []), i]);
    } catch (e) {
      if (!(e instanceof RecordError)) throw e;
      skipped.push({ index: i, message: e.message });
    }
  });
  if (flat) return { files: lines.rows.length ? [lines] : [], skipped };
  const order = [...used.keys()].sort((a, b) => a - b);
  // UNVERIFIED: the label of the journal header entity; the definition names it "Ledger journal table".
  const headers: BuiltFile = {
    entity: "Journal header", target: "LEDGERJOURNALHEADERENTITY", key: ["JOURNALBATCHNUMBER"], columns: ["JOURNALBATCHNUMBER", "JOURNALNAME", "DESCRIPTION"],
    rows: order.map((j) => [ctx.journalNo(`${object} ${journals[j] ?? ""}`), name, describe(ctx, object, journals[j])]), owner: order.map((j) => used.get(j) ?? []),
  };
  return { files: lines.rows.length ? [headers, lines] : [], skipped };
}

const LEDGER_FIELDS = { account: "AccountDisplayValue", dimensions: "AccountDisplayValue", debit: "DebitAmount", credit: "CreditAmount" };

const ledgerLine = (d: Canonical, journalNo: number, date: Scalar, label: string): JournalLine => ({
  journal: journalNo, date, type: "Ledger", account: text(d.account), dims: text(d.dimensions) || null, debit: num(d.debit), credit: num(d.credit), currency: null, rate: null, text: label,
});

const lastDay = (period: Scalar): string => {
  const m = /^(\d{4})-(\d{2})/.exec(text(period));
  if (!m) throw new RecordError(`"${text(period)}" is not a month`);
  return `${m[1]}-${m[2]}-${String(new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()).padStart(2, "0")}`;
};

/** amount is in the document's currency, amount_lcy in the company's. Finance & Operations takes the rate as company currency per 100. */
function money(d: Canonical, ctx: Ctx): { amount: number; currency: string | null; rate: number | null } {
  const cur = text(d.currency) || null;
  const lcy = roundMoney(num(d.amount_lcy), ctx.currency);
  const amount = roundMoney(num(d.amount), cur ?? ctx.currency);
  if (!cur || cur === ctx.currency || amount === 0) return { amount: lcy, currency: ctx.currency, rate: null };
  return { amount, currency: cur, rate: roundTo((lcy / amount) * 100, 6) };
}

const invoices = (who: "customer" | "vendor"): Spec => {
  const c = who === "customer";
  const object: ObjectId = c ? "customer_invoices" : "vendor_invoices";
  return {
    needs: ["ledger", "formats", "journal"], settings: SETTINGS,
    fields: {
      number: "Invoice", party: "AccountDisplayValue", date: "DocumentDate", due_date: "DueDate", description: "Text", currency: "CurrencyCode",
      amount: c ? "DebitAmount" : "CreditAmount", amount_lcy: "ExchRate", dimensions: "DefaultDimensionDisplayValue",
    },
    build: (records, ctx) => journal(object, records, ctx, (d) => {
      const m = money(d, ctx);
      // Positive = the normal side: a customer owes us (debit), we owe a vendor (credit).
      const normal = m.amount >= 0;
      return {
        // Posted on the cutover day so no closed period is touched; the invoice keeps its own day as document date, and its due date.
        journal: 0, date: ctx.cutover, type: c ? "Cust" : "Vend", account: text(d.party), dims: text(d.dimensions) || null,
        debit: normal === c ? Math.abs(m.amount) : 0, credit: normal === c ? 0 : Math.abs(m.amount), currency: m.currency, rate: m.rate,
        text: text(d.description) || `Open invoice ${text(d.number)}`, invoice: d.number ?? null, documentDate: d.date ?? null, due: d.due_date ?? null,
      };
    }),
  };
};

const stock: Spec = {
  needs: ["ledger", "formats", "sites", "stockJournal"], settings: SETTINGS,
  fields: { item: "ItemNumber", warehouse: "InventoryWarehouseId", location: "WarehouseLocationId", batch: "ItemBatchNumber", quantity: "InventoryQuantity", value: "CostAmount" },
  build(records, ctx) {
    const name = need(ctx.stockJournalName, `Company ${ctx.company} has no inventory movement journal name. Make one, or add a field with the new-system name JournalName and a fixed value`);
    const offset = ledgerDisplay(ctx.ledgerFormat, need(ctx.stockOffsetAccount, noOffset(ctx.company)), []);
    const no = ctx.journalNo("stock_on_hand");
    const extra = extraCols(ctx, SETTINGS);
    const lines: BuiltFile = {
      entity: "Inventory movement journal headers and lines V3", target: "INVENTINVENTORYMOVEMENTJOURNALENTRYV3ENTITY", key: ["JOURNALNUMBER", "LINENUMBER"],
      columns: [
        "JOURNALNUMBER", "JOURNALNAMEID", "LINENUMBER", "TRANSACTIONDATE", "ITEMNUMBER", "INVENTORYSITEID", "INVENTORYWAREHOUSEID", "WAREHOUSELOCATIONID", "ITEMBATCHNUMBER",
        "INVENTORYQUANTITY", "UNITCOST", "COSTAMOUNT", "OFFSETMAINACCOUNTIDDISPLAYVALUE", ...extra.map((c) => up(c.name)),
      ],
      rows: [], owner: [],
    };
    const skipped: Built["skipped"] = [];
    records.forEach((r, i) => {
      const d = r.data;
      const wh = text(d.warehouse);
      const qty = num(d.quantity);
      const value = roundMoney(num(d.value), ctx.currency);
      const site = ctx.warehouseSite.get(wh);
      const problem = !wh ? "Stock needs a warehouse in the new system" : !site ? `Warehouse ${wh} does not exist in the new system`
        : qty === 0 && value !== 0 ? "A value without a quantity cannot be put in an inventory journal" : null;
      if (problem) { skipped.push({ index: i, message: problem }); return; }
      lines.rows.push([no, name, lineNo(r.key), ctx.cutover, d.item ?? null, site ?? null, wh, d.location ?? null, d.batch ?? null, qty, qty ? roundTo(value / qty, 6) : 0, value, offset, ...extra.map((c) => c.val(d, ctx))]);
      lines.owner.push(i);
    });
    // UNVERIFIED: that a journal number we choose is kept. The header goes first so the journal carries the tag in its description.
    const header: BuiltFile = {
      entity: "Inventory movement headers", target: "INVENTINVENTORYMOVEMENTJOURNALHEADERENTITY", key: ["JOURNALNUMBER"], columns: ["JOURNALNUMBER", "JOURNALNAMEID", "DESCRIPTION"],
      rows: [[no, name, describe(ctx, "stock_on_hand")]], owner: ["all"],
    };
    return { files: lines.rows.length ? [header, lines] : [], skipped };
  },
};

// ---- the table ---------------------------------------------------------------------------------------------------------------------------

export const SPECS: Record<ObjectId, Spec> = {
  main_accounts: simple([{
    entity: "Main account", target: "MAINACCOUNTENTITY", key: ["MainAccountId"],
    cols: [
      f("MainAccountId", "number"),
      // A main account belongs to a chart of accounts, not to a company: the chart of the company's ledger.
      k("ChartOfAccounts", (_d, ctx) => need(ctx.chart, noLedger(ctx.company))),
      f("Name", "name"),
      // UNVERIFIED: Reporting as the type of a heading account.
      f("MainAccountType", "type", (v) => ({ balance_sheet: "BalanceSheet", revenue: "Revenue", expense: "Expense", heading: "Reporting", total: "Total" })[text(v).toLowerCase()] ?? "ProfitAndLoss"),
      f("IsSuspended", "blocked"),
    ],
  }], { needs: ["ledger"] }),
  // Only for dimensions the client keeps as their own list. A dimension fed from a table of the new system (departments, cost centres as
  // operating units) takes its values from that table, and the new system refuses them here with its own message.
  dimension_values: simple([{
    entity: "Financial dimension values", target: "FINANCIALDIMENSIONVALUEENTITY", key: ["FinancialDimension", "DimensionValue"],
    cols: [f("FinancialDimension", "dimension"), f("DimensionValue", "value"), f("Description", "name")],
  }]),
  payment_terms: simple([{
    entity: "Terms of payment", target: "PAYMENTTERMENTITY", key: ["Name"],
    cols: [f("Name", "code"), f("Description", "name"), f("NumberOfDays", "days"), f("NumberOfMonths", "months"), f("PaymentMethodType", "end_of_month", (v) => (v === true ? "CurrentMonth" : "Net"))],
  }]),
  customer_groups: simple([{ entity: "Customer groups", target: "CUSTCUSTOMERGROUPENTITY", key: ["CustomerGroupId"], cols: [f("CustomerGroupId", "code"), f("Description", "name")] }]),
  vendor_groups: simple([{ entity: "Vendor groups", target: "VENDVENDORGROUPENTITY", key: ["VendorGroupId"], cols: [f("VendorGroupId", "code"), f("Description", "name")] }]),
  // UNVERIFIED: the label "Item groups" of InventProductGroupEntity.
  item_groups: simple([{ entity: "Item groups", target: "INVENTPRODUCTGROUPENTITY", key: ["GroupId"], cols: [f("GroupId", "code"), f("GroupName", "name")] }]),
  // UNVERIFIED: that a unit loads without a unit class, and that the description lands without a language.
  units: simple([{ entity: "Units", target: "UNITOFMEASUREENTITY", key: ["UnitSymbol"], cols: [f("UnitSymbol", "code"), f("UnitDescription", "name")] }]),
  warehouses,
  customers: party("customer"),
  vendors: party("vendor"),
  // A released product also needs an item model group and, when stocked, a storage and a tracking dimension group. The common model has
  // no field for them: add fields named ItemModelGroupId, StorageDimensionGroupName and TrackingDimensionGroupName with a fixed value.
  items: simple([
    // UNVERIFIED: the label "Products V2".
    {
      entity: "Products V2", target: "ECORESPRODUCTV2ENTITY", key: ["ProductNumber"],
      cols: [f("ProductNumber", "number"), f("ProductName", "name"), f("ProductType", "type", ITEM_TYPE), k("ProductSubType", "Product"), f("ProductSearchName", "name", (v) => text(v).slice(0, 20) || null)],
    },
    {
      entity: "Released products V2", target: "ECORESRELEASEDPRODUCTV2ENTITY", key: ["ItemNumber"],
      cols: [
        f("ItemNumber", "number"), f("ProductNumber", "number"), f("SearchName", "name", (v) => text(v).slice(0, 20) || null), f("ProductType", "type", ITEM_TYPE), k("ProductSubType", "Product"),
        f("ProductGroupId", "group"),
        f("InventoryUnitSymbol", "unit"), f("SalesUnitSymbol", "unit"), f("PurchaseUnitSymbol", "unit"), f("BOMUnitSymbol", "unit"),
        f("SalesPrice", "sales_price"), f("UnitCost", "cost_price"),
        f("SalesSalesTaxItemGroupCode", "tax_group"), f("PurchaseSalesTaxItemGroupCode", "tax_group"),
        f("NetProductWeight", "net_weight"),
      ],
    },
    // Barcodes are a list of their own in Finance & Operations, and stopping an item is done per order type: neither is one field.
  ], { none: ["barcode", "blocked"], names: { number: "ItemNumber" } }),
  bank_accounts: simple([{
    entity: "Bank accounts", target: "BANKACCOUNTENTITY", key: ["BankAccountId"],
    cols: [
      f("BankAccountId", "code"), f("Name", "name"), f("AccountNumber", "bank_number"), f("IBAN", "iban"), f("SWIFTCode", "swift"),
      f("CurrencyCode", "currency", (v, _d, ctx) => v ?? ctx.currency),
      f("BankMainAccountIdDisplayValue", "account", (v, _d, ctx) => (v ? ledgerDisplay(ctx.ledgerFormat, text(v), []) : null)),
    ],
  }], { needs: ["ledger", "formats"] }),
  sales_orders: orderHead("customer"),
  sales_order_lines: orderLine("customer"),
  purchase_orders: orderHead("vendor"),
  purchase_order_lines: orderLine("vendor"),
  customer_invoices: invoices("customer"),
  vendor_invoices: invoices("vendor"),
  ledger_balances: {
    needs: ["ledger", "formats", "journal"], settings: SETTINGS, fields: LEDGER_FIELDS,
    build: (records, ctx) => journal("ledger_balances", records, ctx, (d) => ledgerLine(d, 0, ctx.cutover, "Opening balance")),
  },
  stock_on_hand: stock,
  bank_balances: {
    needs: ["ledger", "formats", "journal"], settings: SETTINGS,
    fields: { bank: "AccountDisplayValue", currency: "CurrencyCode", amount: "DebitAmount", amount_lcy: "ExchRate" },
    build: (records, ctx) => journal("bank_balances", records, ctx, (d) => {
      const m = money(d, ctx);
      return {
        journal: 0, date: ctx.cutover, type: "Bank", account: text(d.bank), dims: null, debit: m.amount >= 0 ? m.amount : 0, credit: m.amount < 0 ? -m.amount : 0,
        currency: m.currency, rate: m.rate, text: "Opening balance",
      };
    }),
  },
  ledger_history: {
    needs: ["ledger", "formats", "journal"], settings: SETTINGS, fields: { period: "TransDate", ...LEDGER_FIELDS },
    // One journal per month, dated the last day of the month.
    build: (records, ctx) => journal("ledger_history", records, ctx, (d, journalOf) => {
      const day = lastDay(d.period ?? null);
      return ledgerLine(d, journalOf(day.slice(0, 7)), day, `Movement ${day.slice(0, 7)}`);
    }),
  },
};
