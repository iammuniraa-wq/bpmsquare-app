import type { Canonical, FieldRule, LoadRecord, ObjectId } from "../../contract";
import type { RsData, RsField, RsRow, RsTable, RsValue } from "./rapidstart";
import { COMMENT, OPT, T, withFields } from "./tables";
import { BATCH_NAME_MAX } from "./api";
import { roundMoney } from "../../engine/decimal";

// What each object of the common model becomes in Business Central, and by which of the two ways it gets there.
//
// API v2.0 with $batch, where the API can create the record (the answer names the failed record at once):
//   payment_terms, units, warehouses, customers, vendors, items, bank_accounts.
//   What the API has no property for (posting group, payment terms by code, default dimensions, net weight, SWIFT) follows in a small
//   configuration package for the records that were accepted.
// Configuration package, where the API cannot write:
//   main_accounts (accounts is read-only), dimension_values (read-only), customer/vendor/item groups (posting groups: no API or read-only),
//   orders and their lines (the API does not let us give the order number), every opening journal (the API journal line has no due date,
//   no currency and no document type) and stock (no API for item journals).

export const SETTINGS = ["OffsetAccount"];
/** The account every opening line is balanced against, unless the user fixed another one (added field "OffsetAccount"). */
export const OPENING_ACCOUNT = "OPENING";
export const OPENING_DOCUMENT = "OPENING";
export const ITEM_TEMPLATE = "ITEM";
/** Starts the comment of every journal line we wrote: DM|<kind>|<amount in company currency, only for a line in another currency>. */
export const MARK = "DM";

export type Verify = "journal" | "accounts" | "sales_orders" | "purchase_orders" | "sales_lines" | "purchase_lines" | null;
/** How poll finds a record again: a journal line number, an account or order number, or [order, line]. */
export type Ref = string | number | [string, number];
export type Ctx = {
  tag: string; cutover: string; extra: FieldRule[];
  /** Company currency; a record in it carries no currency code in Business Central. Null: not known. */
  lcy: string | null;
  /** Line numbers of this call start here. */
  lineBase: number;
  offset: string;
  /** General journal template of the batch. */
  template: string;
  /** Dimension codes that exist, upper case. */
  dimensions: ReadonlySet<string>;
  /** false: the opening account is created with the lines. */
  offsetExists: boolean;
};
export type Plan = { data: RsData[]; tables: number[]; verify: Verify; refs: Ref[]; dims: (string | null)[]; journal: "opening" | "history" | "item" | null };

const str = (d: Canonical, f: string): string => { const v = d[f]; return v === null || v === undefined ? "" : String(v).trim(); };
const num = (d: Canonical, f: string): number | null => { const v = d[f]; if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const yes = (d: Canonical, f: string): boolean => d[f] === true || d[f] === 1 || d[f] === "1" || d[f] === "true";

export function setting(extra: FieldRule[], name: string): string | null {
  const r = extra.find((x) => x.field.startsWith("x:") && x.target?.trim().toLowerCase() === name.toLowerCase());
  return r?.fixed?.trim() || null;
}
/** Fields the user added: `target` is the property name (API objects) or the field name of the table (package objects). */
export function added(extra: FieldRule[]): { name: string; field: string }[] {
  return extra.filter((r) => r.field.startsWith("x:") && !!r.target?.trim() && !SETTINGS.some((s) => s.toLowerCase() === r.target?.trim().toLowerCase()))
    .map((r) => ({ name: (r.target as string).trim(), field: r.field }));
}
const addedFields = (extra: FieldRule[]): RsField[] => added(extra).map((a) => ({ name: a.name, type: "text" as const }));
const withAdded = (row: RsRow, d: Canonical, extra: FieldRule[]): RsRow => { for (const a of added(extra)) row[a.name] = d[a.field] as RsValue; return row; };

export const parseDims = (text: string | null | undefined): [string, string][] =>
  String(text ?? "").split(";").map((p) => p.split("=")).filter((p) => p.length === 2 && p[0].trim() && p[1].trim()).map((p) => [p[0].trim(), p[1].trim()] as [string, string]);
const currencyOf = (d: Canonical, ctx: Ctx): string => { const c = str(d, "currency").toUpperCase(); return c && c !== (ctx.lcy ?? "").toUpperCase() ? c : ""; };

function hash(s: string, length: number): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36).toUpperCase().padStart(7, "0").slice(-length);
}
/** The journal batch of a run, from its tag. Opening entries and monthly history are kept apart, so the totals read only the first. */
export function batchName(tag: string, history = false): string {
  const max = BATCH_NAME_MAX - (history ? 2 : 0);
  const clean = tag.toUpperCase().replace(/[^A-Z0-9]/g, "") || MARK;
  const base = clean.length <= max ? clean : clean.slice(0, max - 5) + hash(clean, 5);
  return history ? `${base}-H` : base;
}
/** Line numbers are whole numbers up to 2,147,483,647. One call takes a block of 100 named after the second it starts in. */
export const lineBase = (now: Date): number => (Math.floor(now.getTime() / 1000) % 20000000) * 100;
const monthEnd = (period: string): string => {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

// ---- API objects -----------------------------------------------------------------------------------------------------------------------

export type ApiSpec = {
  set: string; key: "number" | "code"; field: string;
  body(d: Canonical, ctx: Ctx, update: boolean): Record<string, unknown>;
  /** The rest, for the records the API accepted. Record n of every table in `tables` belongs to record n of `records`. */
  patch?(records: LoadRecord[], ctx: Ctx): { data: RsData[]; tables: number[] };
};

const address = (d: Canonical): Record<string, unknown> => {
  const a = str(d, "address");
  return { addressLine1: a.slice(0, 100), addressLine2: a.slice(100), city: str(d, "city"), postalCode: str(d, "postcode"), country: str(d, "country"), phoneNumber: str(d, "phone"), email: str(d, "email") };
};
// UNVERIFIED: the blank value of the enum "blocked" on a PATCH. The API gives enum values as XML-encoded names, so blank should be "_x0020_".
const blocked = (d: Canonical, update: boolean): string => (yes(d, "blocked") ? "All" : update ? "_x0020_" : "");
const partyPatch = (table: RsTable, group: string) => (records: LoadRecord[]): { data: RsData[]; tables: number[] } => ({
  tables: [table.id],
  data: [
    { table, rows: records.map((r) => ({ "No.": str(r.data, "number"), [group]: str(r.data, "group"), "VAT Bus. Posting Group": str(r.data, "tax_group"), "Payment Terms Code": str(r.data, "payment_terms") })) },
    { table: T.defaultDimension, rows: records.flatMap((r) => parseDims(str(r.data, "dimensions")).map(([code, value]) => ({ "Table ID": table.id, "No.": str(r.data, "number"), "Dimension Code": code, "Dimension Value Code": value }))) },
  ],
});
// UNVERIFIED: that the API takes a date formula in this plain form (30D, 1M, CM+30D); it is how Format(.., 0, 9) writes one.
const dueFormula = (d: Canonical): string => {
  const days = num(d, "days") ?? 0, months = num(d, "months") ?? 0;
  const parts = [yes(d, "end_of_month") ? "CM" : "", months ? `${months}M` : "", days || !months ? `${days}D` : ""].filter(Boolean);
  return parts.join("+");
};

export const API_SPECS: Partial<Record<ObjectId, ApiSpec>> = {
  payment_terms: { set: "paymentTerms", key: "code", field: "code", body: (d) => ({ code: str(d, "code"), displayName: str(d, "name"), dueDateCalculation: dueFormula(d) }) },
  units: { set: "unitsOfMeasure", key: "code", field: "code", body: (d) => ({ code: str(d, "code"), displayName: str(d, "name") }) },
  warehouses: { set: "locations", key: "code", field: "code", body: (d) => ({ code: str(d, "code"), displayName: str(d, "name") }) },
  customers: {
    set: "customers", key: "number", field: "number",
    body: (d, ctx, update) => ({
      number: str(d, "number"), displayName: str(d, "name"), ...address(d), taxRegistrationNumber: str(d, "tax_number"), currencyCode: currencyOf(d, ctx),
      creditLimit: num(d, "credit_limit"), blocked: blocked(d, update),
    }),
    patch: partyPatch(T.customer, "Customer Posting Group"),
  },
  vendors: {
    set: "vendors", key: "number", field: "number",
    body: (d, ctx, update) => ({ number: str(d, "number"), displayName: str(d, "name"), ...address(d), taxRegistrationNumber: str(d, "tax_number"), currencyCode: currencyOf(d, ctx), blocked: blocked(d, update) }),
    patch: partyPatch(T.vendor, "Vendor Posting Group"),
  },
  items: {
    set: "items", key: "number", field: "number",
    body: (d) => {
      const service = str(d, "type").toLowerCase() === "service";
      return {
        number: str(d, "number"), displayName: str(d, "name"), type: service ? "Service" : "Inventory", itemCategoryCode: str(d, "group"),
        // A service has no inventory posting group; Business Central refuses one.
        inventoryPostingGroupCode: service ? "" : str(d, "group"), baseUnitOfMeasureCode: str(d, "unit"), unitPrice: num(d, "sales_price"), unitCost: num(d, "cost_price"),
        taxGroupCode: str(d, "tax_group"), gtin: str(d, "barcode"), blocked: yes(d, "blocked"),
      };
    },
    patch: (records) => ({ tables: [T.item.id], data: [{ table: T.item, rows: records.map((r) => ({ "No.": str(r.data, "number"), "Net Weight": num(r.data, "net_weight") })) }] }),
  },
  bank_accounts: {
    set: "bankAccounts", key: "number", field: "code",
    body: (d, ctx) => ({ number: str(d, "code"), displayName: str(d, "name"), bankAccountNumber: str(d, "bank_number"), iban: str(d, "iban"), currencyCode: currencyOf(d, ctx) }),
    // The ledger account of a bank account comes from its posting group; one group per ledger account, named after it.
    patch: (records) => ({
      tables: [T.bankAccount.id],
      data: [
        { table: T.bankAccountPostingGroup, rows: [...new Set(records.map((r) => str(r.data, "account")).filter(Boolean))].map((a) => ({ Code: a, "G/L Account No.": a })) },
        { table: T.bankAccount, rows: records.map((r) => ({ "No.": str(r.data, "code"), "Bank Acc. Posting Group": str(r.data, "account"), "SWIFT Code": str(r.data, "swift") })) },
      ],
    }),
  },
};

/** POST: what is empty is left to the defaults of Business Central. PATCH: an empty text empties the field. */
export function tidy(body: Record<string, unknown>, update: boolean): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== undefined && (update || v !== "")));
}
/** Is anything in the follow-up package besides the keys? */
export const hasValues = (data: RsData[]): boolean => data.some((d) => d.rows.some((r) => d.table.fields.some((f) => !f.pk && r[f.name] !== null && r[f.name] !== undefined && r[f.name] !== "")));

// ---- package objects -------------------------------------------------------------------------------------------------------------------

const ACCOUNT_TYPE: Record<string, [number, number | null]> = {
  balance_sheet: [OPT.glAccountType.posting, OPT.incomeBalance.balance], revenue: [OPT.glAccountType.posting, OPT.incomeBalance.income],
  expense: [OPT.glAccountType.posting, OPT.incomeBalance.income], heading: [OPT.glAccountType.heading, null], total: [OPT.glAccountType.total, null],
};
const openingAccount = (ctx: Ctx): RsData[] => (ctx.offsetExists ? [] : [{
  table: T.glAccount,
  rows: [{ "No.": ctx.offset, Name: "Opening balances", "Account Type": OPT.glAccountType.posting, "Income/Balance": OPT.incomeBalance.balance, "Direct Posting": true }],
}]);

type Line = { type: number; account: string; date: string; doc: string; docType?: number; ext?: string; text: string; currency?: string; amount: number; lcy?: number | null; due?: string; kind: string };
function journal(records: LoadRecord[], ctx: Ctx, history: boolean, line: (d: Canonical) => Line): Plan {
  const table = withFields(T.genJournalLine, addedFields(ctx.extra), [COMMENT]);
  const rows = records.map((r, i) => {
    const made = line(r.data);
    // A control account: its open items post it, so this balance goes against the offset account itself and nets to nothing.
    const l = r.control ? { ...made, account: ctx.offset, text: "Opening balance (control account)" } : made;
    const lcy = l.currency && l.lcy !== null && l.lcy !== undefined ? roundMoney(l.lcy, ctx.lcy) : null;
    const row = withAdded({
      "Journal Template Name": ctx.template, "Journal Batch Name": batchName(ctx.tag, history), "Line No.": ctx.lineBase + i, "Account Type": l.type, "Account No.": l.account,
      "Posting Date": l.date, "Document Type": l.docType ?? OPT.documentType.none, "Document No.": l.doc.slice(0, 20), "External Document No.": (l.ext ?? "").slice(0, 35),
      Description: l.text.slice(0, 100), "Currency Code": l.currency ?? "", Amount: roundMoney(l.amount, l.currency || ctx.lcy), "Amount (LCY)": lcy,
      "Bal. Account Type": OPT.accountType.gl, "Bal. Account No.": ctx.offset, "Due Date": l.due ?? "",
    }, r.data, ctx.extra);
    row[COMMENT.name] = `${MARK}|${l.kind}|${lcy ?? ""}`;
    return row;
  });
  return {
    data: [...openingAccount(ctx), { table, rows }], tables: [table.id], verify: "journal", refs: records.map((_, i) => ctx.lineBase + i),
    dims: records.map((r) => (r.control ? null : str(r.data, "dimensions") || null)), journal: history ? "history" : "opening",
  };
}
const ledgerLine = (ctx: Ctx, history: boolean) => (d: Canonical): Line => {
  const period = str(d, "period").slice(0, 7);
  return {
    type: OPT.accountType.gl, account: str(d, "account"), date: history ? monthEnd(period) : ctx.cutover, doc: history ? `H${period}` : OPENING_DOCUMENT,
    text: history ? `History ${period}` : "Opening balance", amount: (num(d, "debit") ?? 0) - (num(d, "credit") ?? 0), kind: history ? "H" : "L",
  };
};
/** Positive = the normal direction in the common model: a customer owes us (debit), we owe a vendor (credit). */
const invoiceLine = (who: "customer" | "vendor", ctx: Ctx) => (d: Canonical): Line => {
  const sign = who === "customer" ? 1 : -1;
  const currency = currencyOf(d, ctx);
  const lcy = num(d, "amount_lcy"), own = num(d, "amount");
  const amount = currency ? own ?? 0 : lcy ?? own ?? 0;
  return {
    type: who === "customer" ? OPT.accountType.customer : OPT.accountType.vendor, account: str(d, "party"), date: str(d, "date"), doc: str(d, "number"), ext: str(d, "number"),
    docType: amount < 0 ? OPT.documentType.creditMemo : OPT.documentType.invoice, text: str(d, "description") || `Opening ${str(d, "number")}`, currency,
    amount: sign * amount, lcy: lcy === null ? null : sign * lcy, due: str(d, "due_date"), kind: who === "customer" ? "C" : "V",
  };
};
const bankLine = (ctx: Ctx) => (d: Canonical): Line => {
  const currency = currencyOf(d, ctx);
  const lcy = num(d, "amount_lcy"), own = num(d, "amount");
  return { type: OPT.accountType.bank, account: str(d, "bank"), date: ctx.cutover, doc: OPENING_DOCUMENT, text: "Opening balance", currency, amount: currency ? own ?? 0 : lcy ?? own ?? 0, lcy, kind: "B" };
};

const simple = (table: RsTable, records: LoadRecord[], ctx: Ctx, row: (d: Canonical) => RsRow, verify: Verify = null, ref: (d: Canonical) => Ref = () => ""): Plan => ({
  data: [{ table: withFields(table, addedFields(ctx.extra)), rows: records.map((r) => withAdded(row(r.data), r.data, ctx.extra)) }],
  tables: [table.id], verify, refs: records.map((r) => ref(r.data)), dims: records.map(() => null), journal: null,
});
const group = (d: Canonical): RsRow => ({ Code: str(d, "code"), Description: str(d, "name") });
const lineNo = (d: Canonical): number => { const n = num(d, "line") ?? 0; return Number.isInteger(n) ? n : Math.round(n * 10000); };

function orderHead(who: "customer" | "vendor", records: LoadRecord[], ctx: Ctx): Plan {
  const sales = who === "customer";
  const p = simple(sales ? T.salesHeader : T.purchaseHeader, records, ctx, (d) => ({
    "Document Type": OPT.orderDocument, "No.": str(d, "number"), [sales ? "Sell-to Customer No." : "Buy-from Vendor No."]: str(d, "party"), "Order Date": str(d, "order_date"),
    "Currency Code": currencyOf(d, ctx), "Payment Terms Code": str(d, "payment_terms"), "Location Code": str(d, "warehouse"),
    [sales ? "External Document No." : "Vendor Order No."]: str(d, "reference"), [sales ? "Requested Delivery Date" : "Expected Receipt Date"]: str(d, "delivery_date"),
  }), sales ? "sales_orders" : "purchase_orders", (d) => str(d, "number"));
  return { ...p, dims: records.map((r) => str(r.data, "dimensions") || null) };
}
function orderLines(who: "customer" | "vendor", records: LoadRecord[], ctx: Ctx): Plan {
  const sales = who === "customer";
  const p = simple(sales ? T.salesLine : T.purchaseLine, records, ctx, (d) => {
    const item = str(d, "item");
    const head: RsRow = { "Document Type": OPT.orderDocument, "Document No.": str(d, "order"), "Line No.": lineNo(d), Type: item ? OPT.lineType.item : OPT.lineType.text, "No.": item, Description: str(d, "description") };
    // A line without an item is a text line; Business Central refuses a quantity or a price on it.
    return item ? {
      ...head, "Location Code": str(d, "warehouse"), "Unit of Measure Code": str(d, "unit"), Quantity: num(d, "quantity"), [sales ? "Unit Price" : "Direct Unit Cost"]: num(d, "price"),
      "Line Discount %": num(d, "discount_pct"), "VAT Prod. Posting Group": str(d, "tax_group"),
    } : head;
  }, sales ? "sales_lines" : "purchase_lines", (d) => [str(d, "order"), lineNo(d)]);
  return { ...p, dims: records.map((r) => str(r.data, "dimensions") || null) };
}

/** The file content for one call. Null: the object goes through the API (API_SPECS). */
export function plan(object: ObjectId, records: LoadRecord[], ctx: Ctx): Plan | null {
  switch (object) {
    case "main_accounts":
      return simple(T.glAccount, records, ctx, (d) => {
        const [type, side] = ACCOUNT_TYPE[str(d, "type").toLowerCase()] ?? ACCOUNT_TYPE.balance_sheet;
        return { "No.": str(d, "number"), Name: str(d, "name"), "Account Type": type, "Income/Balance": side, "Direct Posting": type === OPT.glAccountType.posting, Blocked: yes(d, "blocked") };
      }, "accounts", (d) => str(d, "number"));
    case "dimension_values": {
      const p = simple(T.dimensionValue, records, ctx, (d) => ({ "Dimension Code": str(d, "dimension"), Code: str(d, "value"), Name: str(d, "name") }));
      // A dimension that is there keeps its name.
      const fresh = [...new Map(records.map((r) => str(r.data, "dimension")).filter((c) => c && !ctx.dimensions.has(c.toUpperCase())).map((c) => [c.toUpperCase(), c])).values()];
      return { ...p, data: [{ table: T.dimension, rows: fresh.map((c) => ({ Code: c, Name: c.slice(0, 30) })) }, ...p.data] };
    }
    case "customer_groups": return simple(T.customerPostingGroup, records, ctx, group);
    case "vendor_groups": return simple(T.vendorPostingGroup, records, ctx, group);
    case "item_groups": {
      // An item group of the old system both sorts items and steers posting: it becomes an inventory posting group and an item category.
      const p = simple(T.inventoryPostingGroup, records, ctx, group);
      return { ...p, data: [...p.data, { table: T.itemCategory, rows: records.map((r) => group(r.data)) }], tables: [T.inventoryPostingGroup.id, T.itemCategory.id] };
    }
    case "sales_orders": return orderHead("customer", records, ctx);
    case "purchase_orders": return orderHead("vendor", records, ctx);
    case "sales_order_lines": return orderLines("customer", records, ctx);
    case "purchase_order_lines": return orderLines("vendor", records, ctx);
    case "customer_invoices": return journal(records, ctx, false, invoiceLine("customer", ctx));
    case "vendor_invoices": return journal(records, ctx, false, invoiceLine("vendor", ctx));
    case "ledger_balances": return journal(records, ctx, false, ledgerLine(ctx, false));
    case "bank_balances": return journal(records, ctx, false, bankLine(ctx));
    case "ledger_history": return journal(records, ctx, true, ledgerLine(ctx, true));
    case "stock_on_hand": {
      const name = batchName(ctx.tag);
      const p = simple(T.itemJournalLine, records, ctx, (d) => {
        const qty = num(d, "quantity") ?? 0;
        return {
          "Journal Template Name": ITEM_TEMPLATE, "Journal Batch Name": name, "Item No.": str(d, "item"), "Posting Date": ctx.cutover,
          "Entry Type": qty < 0 ? OPT.itemEntry.negative : OPT.itemEntry.positive, "Document No.": OPENING_DOCUMENT, "Location Code": str(d, "warehouse"), "Bin Code": str(d, "location"),
          // Quantity, then the amount: Business Central works out the unit cost from the two, so the value arrives to the cent.
          "Lot No.": str(d, "batch"), Quantity: Math.abs(qty), Amount: roundMoney(Math.abs(num(d, "value") ?? 0), ctx.lcy),
        };
      });
      p.data[0].rows.forEach((row, i) => { row["Line No."] = ctx.lineBase + i; });
      return {
        ...p, journal: "item",
        data: [
          { table: T.itemJournalTemplate, rows: [{ Name: ITEM_TEMPLATE, Type: OPT.itemJournalTemplate }] },
          { table: T.itemJournalBatch, rows: [{ "Journal Template Name": ITEM_TEMPLATE, Name: name, Description: `Migration ${ctx.tag}`.slice(0, 100) }] },
          ...p.data,
        ],
      };
    }
    default: return null;
  }
}

// ---- names for the Fields tab ----------------------------------------------------------------------------------------------------------

const PARTY = (group: string): Record<string, string | null> => ({
  number: "number", name: "displayName", group, currency: "currencyCode", payment_terms: "Payment Terms Code", tax_group: "VAT Bus. Posting Group", tax_number: "taxRegistrationNumber",
  address: "addressLine1", city: "city", postcode: "postalCode", country: "country", phone: "phoneNumber", email: "email", credit_limit: "creditLimit", blocked: "blocked", dimensions: "Default Dimension",
});
const HEAD = (sales: boolean): Record<string, string | null> => ({
  number: "No.", party: sales ? "Sell-to Customer No." : "Buy-from Vendor No.", order_date: "Order Date", delivery_date: sales ? "Requested Delivery Date" : "Expected Receipt Date",
  reference: sales ? "External Document No." : "Vendor Order No.", currency: "Currency Code", payment_terms: "Payment Terms Code", warehouse: "Location Code", dimensions: "Dimension Set",
});
const LINE = (sales: boolean): Record<string, string | null> => ({
  order: "Document No.", line: "Line No.", item: "No.", description: "Description", quantity: "Quantity", unit: "Unit of Measure Code", price: sales ? "Unit Price" : "Direct Unit Cost",
  discount_pct: "Line Discount %", warehouse: "Location Code", tax_group: "VAT Prod. Posting Group", dimensions: "Dimension Set",
});
const INVOICE: Record<string, string | null> = {
  number: "Document No.", party: "Account No.", date: "Posting Date", due_date: "Due Date", description: "Description", currency: "Currency Code", amount: "Amount", amount_lcy: "Amount (LCY)", dimensions: "Dimension Set",
};
const LEDGER: Record<string, string | null> = { account: "Account No.", dimensions: "Dimension Set", debit: "Amount", credit: "Amount", period: "Posting Date" };
const CODE_NAME = (name: string): Record<string, string | null> => ({ code: "Code", name });

/** The name each field has in Business Central: an API property (lower case first) or a table field. Null: not taken. */
export const FIELD_NAMES: Record<ObjectId, Record<string, string | null>> = {
  main_accounts: { number: "No.", name: "Name", type: "Account Type", blocked: "Blocked" },
  dimension_values: { dimension: "Dimension Code", value: "Code", name: "Name" },
  payment_terms: { code: "code", name: "displayName", days: "dueDateCalculation", months: "dueDateCalculation", end_of_month: "dueDateCalculation" },
  customer_groups: CODE_NAME("Description"), vendor_groups: CODE_NAME("Description"), item_groups: CODE_NAME("Description"),
  units: { code: "code", name: "displayName" },
  // Business Central has no site above a location.
  warehouses: { code: "code", name: "displayName", site: null },
  customers: PARTY("Customer Posting Group"),
  vendors: { ...PARTY("Vendor Posting Group"), credit_limit: null },
  items: {
    number: "number", name: "displayName", group: "inventoryPostingGroupCode", type: "type", unit: "baseUnitOfMeasureCode", sales_price: "unitPrice", cost_price: "unitCost", tax_group: "taxGroupCode",
    net_weight: "Net Weight", barcode: "gtin", blocked: "blocked",
  },
  bank_accounts: { code: "number", name: "displayName", bank_number: "bankAccountNumber", iban: "iban", swift: "SWIFT Code", currency: "currencyCode", account: "Bank Acc. Posting Group" },
  sales_orders: HEAD(true), sales_order_lines: LINE(true), purchase_orders: HEAD(false), purchase_order_lines: LINE(false),
  customer_invoices: INVOICE, vendor_invoices: INVOICE,
  ledger_balances: LEDGER,
  stock_on_hand: { item: "Item No.", warehouse: "Location Code", location: "Bin Code", batch: "Lot No.", quantity: "Quantity", value: "Amount" },
  bank_balances: { bank: "Account No.", currency: "Currency Code", amount: "Amount", amount_lcy: "Amount (LCY)" },
  ledger_history: LEDGER,
};
