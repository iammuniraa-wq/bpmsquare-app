import type { BridgePack, Metric, ObjectId, ReadContext } from "../contract";
import { type Db, type NameStyle, type Tbl, dayAfter, dimText, ident, openDb, schemaSql } from "./navSql";

// NAV 2009 to 2018 and Business Central on-premises share one data model: the packs differ in the table name style they try first and in the
// company list. Every statement is one SELECT for SQL Server 2005 and later (derived tables, ROW_NUMBER, FOR XML PATH), without a semicolon.
// NOT IN THIS VERSION: fields that extensions added ($ext companion tables). The schema reaches us upper-cased, and a case-sensitive database needs the real spelling.
// NOT EXECUTED: no NAV or Business Central database was at hand. The statements are checked for their shape only (nav.test.ts).

const TABLES = [
  "G/L Account", "G/L Entry", "General Ledger Setup", "Dimension Value", "Dimension Set Entry", "Default Dimension", "Ledger Entry Dimension", "Document Dimension",
  "Payment Terms", "Customer Posting Group", "Vendor Posting Group", "Inventory Posting Group", "Unit of Measure", "Location",
  "Customer", "Vendor", "Item", "Item Cross Reference", "Item Reference", "Bank Account", "Bank Account Posting Group",
  "Sales Header", "Sales Line", "Purchase Header", "Purchase Line",
  "Cust. Ledger Entry", "Detailed Cust. Ledg. Entry", "Vendor Ledger Entry", "Detailed Vendor Ledg. Entry",
  "Item Ledger Entry", "Value Entry", "Bank Account Ledger Entry",
];

const D = "Dimensions";
const party = (group: string, customer: boolean): Record<string, string | null> => ({
  number: "No.", name: "Name", group, currency: "Currency Code", payment_terms: "Payment Terms Code", tax_group: "VAT Bus. Posting Group",
  tax_number: "VAT Registration No.", address: "Address", city: "City", postcode: "Post Code", country: "Country/Region Code", phone: "Phone No.", email: "E-Mail",
  ...(customer ? { credit_limit: "Credit Limit (LCY)" } : {}), blocked: "Blocked", dimensions: D,
});
const head = (who: string, delivery: string, reference: string): Record<string, string | null> => ({
  number: "No.", party: who, order_date: "Order Date", delivery_date: delivery, reference, currency: "Currency Code", payment_terms: "Payment Terms Code",
  warehouse: "Location Code", dimensions: D,
});
const line = (price: string): Record<string, string | null> => ({
  order: "Document No.", line: "Line No.", item: "No.", description: "Description", quantity: "Outstanding Quantity", unit: "Unit of Measure Code", price,
  discount_pct: "Line Discount %", warehouse: "Location Code", tax_group: "VAT Prod. Posting Group", dimensions: D,
});
const open = (who: string): Record<string, string | null> => ({
  number: "Document No.", party: who, date: "Posting Date", due_date: "Due Date", description: "Description", currency: "Currency Code",
  amount: "Remaining Amount", amount_lcy: "Remaining Amt. (LCY)", dimensions: D,
});
const code = { code: "Code", name: "Description" };

/** Output column per field of the common model: the NAV field name, or a plain word for a value the statement works out (Type, Days, Dimensions, ...). */
const COLUMNS: Record<ObjectId, Record<string, string | null>> = {
  main_accounts: { number: "No.", name: "Name", type: "Type", blocked: "Blocked" },
  dimension_values: { dimension: "Dimension Code", value: "Code", name: "Name" },
  payment_terms: { code: "Code", name: "Description", days: "Days", months: "Months", end_of_month: "From End of Month" },
  customer_groups: code,
  vendor_groups: code,
  // Inventory Posting Group decides the ledger accounts, like the item group of F&O. Item Category Code comes along with the items as an extra column.
  item_groups: code,
  units: code,
  warehouses: { code: "Code", name: "Name", site: null },
  customers: party("Customer Posting Group", true),
  vendors: party("Vendor Posting Group", false),
  items: {
    number: "No.", name: "Description", group: "Inventory Posting Group", type: "Type", unit: "Base Unit of Measure", sales_price: "Unit Price", cost_price: "Unit Cost",
    tax_group: "VAT Prod. Posting Group", net_weight: "Net Weight", barcode: "Bar Code", blocked: "Blocked",
  },
  bank_accounts: { code: "No.", name: "Name", bank_number: "Bank Account No.", iban: "IBAN", swift: "SWIFT Code", currency: "Currency Code", account: "G/L Bank Account No." },
  sales_orders: head("Sell-to Customer No.", "Shipment Date", "External Document No."),
  sales_order_lines: line("Unit Price"),
  purchase_orders: head("Buy-from Vendor No.", "Expected Receipt Date", "Vendor Order No."),
  purchase_order_lines: line("Direct Unit Cost"),
  customer_invoices: open("Customer No."),
  vendor_invoices: open("Vendor No."),
  ledger_balances: { account: "G/L Account No.", dimensions: D, debit: "Debit Amount", credit: "Credit Amount" },
  // NAV keeps bins in Warehouse Entry, not in Item Ledger Entry: stock is read per location and lot, the bin stays empty.
  stock_on_hand: { item: "Item No.", warehouse: "Location Code", location: null, batch: "Lot No.", quantity: "Quantity", value: "Cost Amount" },
  bank_balances: { bank: "Bank Account No.", currency: "Currency Code", amount: "Amount", amount_lcy: "Amount (LCY)" },
  ledger_history: { period: "Period", account: "G/L Account No.", dimensions: D, debit: "Debit Amount", credit: "Credit Amount" },
};

type Q = { db: Db; cut: string | null };

const where = (...conds: (string | null | false)[]): string => {
  const list = conds.filter((c): c is string => !!c);
  return list.length ? ` WHERE ${list.join(" AND ")}` : "";
};
const before = (expr: string | null, cut: string | null): string | null => (expr && cut ? `${expr} < ${cut}` : null);
/** An Option field is an integer in SQL: its caption in English. */
const opt = (expr: string, names: string[]): string => (expr === "NULL" ? "NULL" : `CASE ${expr} ${names.map((n, i) => `WHEN ${i} THEN N'${n}'`).join(" ")} END`);
const flag = (expr: string): string => (expr === "NULL" ? "NULL" : `CASE WHEN ${expr} <> 0 THEN 1 ELSE 0 END`);
const as = (expr: string, name: string): string => `${expr} AS ${ident(name)}`;

/** Company currency: General Ledger Setup, LCY Code. An empty Currency Code in NAV means this one. */
function lcy(db: Db): string | null {
  const s = db.table("General Ledger Setup");
  const c = s?.col("LCY Code");
  return s && c ? `(SELECT TOP 1 s.${c} FROM ${s.sql} s)` : null;
}
function currency(db: Db, t: Tbl, alias: string): string {
  const c = t.col("Currency Code");
  const own = lcy(db);
  if (!c) return own ?? "NULL";
  return own ? `COALESCE(NULLIF(${alias}.${c}, N''), ${own})` : `${alias}.${c}`;
}

/** Dimensions of a master record: Default Dimension (Table ID 18 customer, 23 vendor). */
function defaultDims(db: Db, tableId: number, no: string): string {
  const t = db.table("Default Dimension");
  const n = t?.col("No.");
  const id = t?.col("Table ID");
  return (t && n && id && dimText(t, `d.${id} = ${tableId} AND d.${n} = ${no}`)) || "NULL";
}
/** NAV 2013 and later: Dimension Set Entry by the Dimension Set ID of the record. */
function setDims(db: Db, setId: string): string | null {
  const t = db.table("Dimension Set Entry");
  const id = t?.col("Dimension Set ID");
  return t && id ? dimText(t, `d.${id} = ${setId}`) : null;
}
/** NAV 2009 and earlier: Ledger Entry Dimension (Table ID 17 G/L Entry, 21 Cust. Ledger Entry, 25 Vendor Ledger Entry). */
function entryDims(db: Db, tableId: number, entryNo: string): string | null {
  const t = db.table("Ledger Entry Dimension");
  const id = t?.col("Table ID");
  const no = t?.col("Entry No.");
  return t && id && no ? dimText(t, `d.${id} = ${tableId} AND d.${no} = ${entryNo}`) : null;
}
/** NAV 2009 and earlier: Document Dimension (Table ID 36 to 39; Document Type 1 = Order; Line No. 0 = the header). */
function documentDims(db: Db, tableId: number, documentNo: string, lineNo: string): string | null {
  const t = db.table("Document Dimension");
  const id = t?.col("Table ID");
  const type = t?.col("Document Type");
  const doc = t?.col("Document No.");
  const ln = t?.col("Line No.");
  return t && id && type && doc && ln ? dimText(t, `d.${id} = ${tableId} AND d.${type} = 1 AND d.${doc} = ${documentNo} AND d.${ln} = ${lineNo}`) : null;
}
function recordDims(db: Db, t: Tbl, alias: string, old: () => string | null): string {
  const set = t.col("Dimension Set ID");
  return (set && setDims(db, `${alias}.${set}`)) || old() || "NULL";
}

function list(db: Db, table: string, fields: string[]): string | null {
  const t = db.table(table);
  return t ? `SELECT ${fields.map((f) => t.out("a", f)).join(", ")} FROM ${t.sql} a` : null;
}

function mainAccounts({ db }: Q): string | null {
  const a = db.table("G/L Account");
  const no = a?.col("No.");
  if (!a || !no) return null;
  const at = a.v("a", "Account Type");
  const ib = a.v("a", "Income/Balance");
  const cat = a.v("a", "Account Category");
  const dc = a.v("a", "Debit/Credit");
  const e = db.table("G/L Entry");
  const eAcc = e?.col("G/L Account No.");
  const eAmt = e?.col("Amount");
  const when: string[] = [];
  if (at !== "NULL") when.push(`WHEN ${at} IN (1, 3) THEN N'heading'`, `WHEN ${at} IN (2, 4) THEN N'total'`);
  // Account Category exists from NAV 2017: 1 Assets, 2 Liabilities, 3 Equity, 4 Income, 5 Cost of Goods Sold, 6 Expense.
  if (cat !== "NULL") when.push(`WHEN ${cat} IN (1, 2, 3) THEN N'balance_sheet'`, `WHEN ${cat} = 4 THEN N'revenue'`, `WHEN ${cat} IN (5, 6) THEN N'expense'`);
  if (ib !== "NULL") when.push(`WHEN ${ib} = 1 THEN N'balance_sheet'`);
  // Older versions do not say whether an income statement account is revenue or expense. First the Debit/Credit field, then what was posted: a credit balance is revenue.
  // UNVERIFIED: Debit/Credit option values 0 Both, 1 Debit, 2 Credit.
  if (dc !== "NULL") when.push(`WHEN ${dc} = 2 THEN N'revenue'`, `WHEN ${dc} = 1 THEN N'expense'`);
  if (e && eAcc && eAmt) when.push(`WHEN (SELECT SUM(e.${eAmt}) FROM ${e.sql} e WHERE e.${eAcc} = a.${no}) < 0 THEN N'revenue'`);
  const cols = [
    as(`a.${no}`, "No."), a.out("a", "Name"), as(when.length ? `CASE ${when.join(" ")} ELSE N'expense' END` : "N'expense'", "Type"), as(flag(a.v("a", "Blocked")), "Blocked"),
    as(opt(at, ["Posting", "Heading", "Total", "Begin-Total", "End-Total"]), "Account Type"), as(opt(ib, ["Income Statement", "Balance Sheet"]), "Income/Balance"),
    as(opt(cat, ["", "Assets", "Liabilities", "Equity", "Income", "Cost of Goods Sold", "Expense"]), "Account Category"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${a.sql} a`;
}

/** A DateFormula is stored with control characters for the units: 1 C, 2 D, 3 WD, 4 W, 5 M, 6 Q, 7 Y. Readable text: "CM+30D". */
// UNVERIFIED: the control characters come from the NAV community (mibuso), not from Microsoft Learn. The binary collation is there because Windows
// collations ignore control characters, and REPLACE would then find nothing.
const readable = (expr: string): string =>
  ["C", "D", "WD", "W", "M", "Q", "Y"].reduce((sql, unit, i) => `REPLACE(${sql}, NCHAR(${i + 1}), N'${unit}')`, `UPPER(REPLACE(${expr} COLLATE Latin1_General_BIN, N' ', N''))`);

/** Days, months and end of month from the formulas that have a meaning in the common model: nD, nW, nM, nQ, nY, nM+nD, each with or without CM.
 *  Anything else (D15, WD, a minus) leaves Days and Months empty: the readable formula is in Due Date Calculation for the user to decide. */
function paymentTerms({ db }: Q): string | null {
  const t = db.table("Payment Terms");
  const c = t?.col("Code");
  const f = t?.col("Due Date Calculation");
  if (!t || !c) return null;
  const num = (x: string): string => `(${x} <> N'' AND ${x} NOT LIKE N'%[^0-9]%' AND LEN(${x}) <= 6)`;
  const n = (x: string): string => `CAST(${x} AS int)`;
  const base = `SELECT t.${c} AS c, ${t.v("t", "Description")} AS ds, ${f ? readable(`t.${f}`) : "CAST(NULL AS nvarchar(40))"} AS f FROM ${t.sql} t`;
  const step1 = `SELECT b.c, b.ds, b.f, CASE WHEN CHARINDEX(N'CM', b.f) > 0 THEN 1 ELSE 0 END AS eom, CASE WHEN b.f LIKE N'%+CM' AND b.f NOT LIKE N'CM%' THEN 1 ELSE 0 END AS tail, REPLACE(REPLACE(REPLACE(b.f, N'CM+', N''), N'+CM', N''), N'CM', N'') AS r FROM (${base}) b`;
  const step2 =
    `SELECT p.c, p.ds, p.f, p.eom, p.tail, p.r, RIGHT(p.r, 1) AS u, CASE WHEN LEN(p.r) > 1 THEN LEFT(p.r, LEN(p.r) - 1) ELSE N'' END AS h, ` +
    `CASE WHEN CHARINDEX(N'M+', p.r) > 1 THEN LEFT(p.r, CHARINDEX(N'M+', p.r) - 1) ELSE N'' END AS m1, ` +
    `CASE WHEN CHARINDEX(N'M+', p.r) > 1 AND LEN(p.r) > CHARINDEX(N'M+', p.r) + 2 THEN SUBSTRING(p.r, CHARINDEX(N'M+', p.r) + 2, LEN(p.r) - CHARINDEX(N'M+', p.r) - 2) ELSE N'' END AS d1 ` +
    `FROM (${step1}) p`;
  const two = `${num("q.m1")} AND ${num("q.d1")} AND q.u = N'D'`;
  // "1M+CM" is the end of next month and fits the model. "10D+CM" (end of the month the 10th day falls in) does not: left empty.
  const odd = `WHEN q.tail = 1 AND NOT (${num("q.h")} AND q.u IN (N'M', N'Q', N'Y')) THEN NULL`;
  const days =
    `CASE ${odd} WHEN q.r = N'' THEN 0 WHEN ${num("q.h")} AND q.u = N'D' THEN ${n("q.h")} WHEN ${num("q.h")} AND q.u = N'W' THEN 7 * ${n("q.h")} ` +
    `WHEN ${num("q.h")} AND q.u IN (N'M', N'Q', N'Y') THEN 0 WHEN ${two} THEN ${n("q.d1")} END`;
  const months =
    `CASE ${odd} WHEN q.r = N'' THEN 0 WHEN ${num("q.h")} AND q.u = N'M' THEN ${n("q.h")} WHEN ${num("q.h")} AND q.u = N'Q' THEN 3 * ${n("q.h")} ` +
    `WHEN ${num("q.h")} AND q.u = N'Y' THEN 12 * ${n("q.h")} WHEN ${num("q.h")} AND q.u IN (N'D', N'W') THEN 0 WHEN ${two} THEN ${n("q.m1")} END`;
  return `SELECT q.c AS [Code], q.ds AS [Description], ${days} AS [Days], ${months} AS [Months], q.eom AS [From End of Month], q.f AS [Due Date Calculation] FROM (${step2}) q`;
}

function parties(q: Q, customer: boolean): string | null {
  const t = q.db.table(customer ? "Customer" : "Vendor");
  const no = t?.col("No.");
  if (!t || !no) return null;
  const blocked = t.v("c", "Blocked");
  const cols = [
    as(`c.${no}`, "No."), t.out("c", "Name"), t.out("c", customer ? "Customer Posting Group" : "Vendor Posting Group"), as(currency(q.db, t, "c"), "Currency Code"),
    t.out("c", "Payment Terms Code"), t.out("c", "VAT Bus. Posting Group"), t.out("c", "VAT Registration No."), t.out("c", "Address"), t.out("c", "City"), t.out("c", "Post Code"),
    // NAV 4 and earlier call it Country Code.
    t.out("c", ["Country/Region Code", "Country Code"]), t.out("c", "Phone No."), t.out("c", "E-Mail"),
    ...(customer ? [t.out("c", "Credit Limit (LCY)")] : []),
    // Any block counts as blocked. What exactly is blocked is in Blocked For.
    as(flag(blocked), "Blocked"), as(defaultDims(q.db, customer ? 18 : 23, `c.${no}`), D),
    as(opt(blocked, customer ? ["", "Ship", "Invoice", "All"] : ["", "Payment", "All"]), "Blocked For"),
    t.out("c", "Name 2"), t.out("c", "Address 2"), t.out("c", "County"), t.out("c", "Contact"), t.out("c", "Tax Area Code"), t.out("c", "Gen. Bus. Posting Group"),
    t.out("c", "Payment Method Code"), t.out("c", "Language Code"), t.out("c", "Search Name"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${t.sql} c`;
}

function items({ db }: Q): string | null {
  const t = db.table("Item");
  const no = t?.col("No.");
  if (!t || !no) return null;
  // Type exists from NAV 2013: 0 Inventory, 1 Service, 2 Non-Inventory. Before that every item is a stock item.
  const type = t.col("Type") ? `CASE WHEN i.${t.col("Type")} IN (1, 2) THEN N'service' ELSE N'stock' END` : "N'stock'";
  // Bar code: the GTIN of the item, else the first bar code reference (Item Reference from Business Central 17, Item Cross Reference before). Type 3 = Bar Code.
  const codes: string[] = [];
  if (t.col("GTIN")) codes.push(`NULLIF(i.${t.col("GTIN")}, N'')`);
  for (const [table, kind, ref] of [["Item Reference", "Reference Type", "Reference No."], ["Item Cross Reference", "Cross-Reference Type", "Cross-Reference No."]]) {
    const r = db.table(table);
    const [item, k, n] = [r?.col("Item No."), r?.col(kind), r?.col(ref)];
    if (r && item && k && n) codes.push(`(SELECT TOP 1 r.${n} FROM ${r.sql} r WHERE r.${item} = i.${no} AND r.${k} = 3 ORDER BY r.${n})`);
  }
  const bar = codes.length > 1 ? `COALESCE(${codes.join(", ")})` : (codes[0] ?? "NULL");
  const cols = [
    as(`i.${no}`, "No."), t.out("i", "Description"), t.out("i", "Inventory Posting Group"), as(type, "Type"), t.out("i", "Base Unit of Measure"), t.out("i", "Unit Price"),
    t.out("i", "Unit Cost"), t.out("i", "VAT Prod. Posting Group"), t.out("i", "Net Weight"), as(bar, "Bar Code"), as(flag(t.v("i", "Blocked")), "Blocked"),
    t.out("i", "Description 2"), t.out("i", "Item Category Code"), t.out("i", "Gen. Prod. Posting Group"), as(opt(t.v("i", "Costing Method"), ["FIFO", "LIFO", "Specific", "Average", "Standard"]), "Costing Method"),
    t.out("i", "Standard Cost"), t.out("i", "Gross Weight"), t.out("i", "Vendor No."), t.out("i", "Item Tracking Code"), t.out("i", "Sales Unit of Measure"), t.out("i", "Purch. Unit of Measure"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${t.sql} i`;
}

function bankAccounts({ db }: Q): string | null {
  const t = db.table("Bank Account");
  const no = t?.col("No.");
  if (!t || !no) return null;
  const g = db.table("Bank Account Posting Group");
  const group = t.col("Bank Acc. Posting Group");
  // Business Central 20 moved G/L Bank Account No. to G/L Account No. The old column may still be there, empty, so the new one goes first.
  const acc = g?.col("G/L Account No.") ?? g?.col("G/L Bank Account No.");
  const account = g && group && acc && g.col("Code") ? `(SELECT TOP 1 g.${acc} FROM ${g.sql} g WHERE g.${g.col("Code")} = b.${group})` : "NULL";
  const cols = [
    as(`b.${no}`, "No."), t.out("b", "Name"), t.out("b", "Bank Account No."), t.out("b", "IBAN"), t.out("b", "SWIFT Code"), as(currency(db, t, "b"), "Currency Code"),
    as(account, "G/L Bank Account No."), t.out("b", "Bank Acc. Posting Group"), t.out("b", "Bank Branch No."), as(flag(t.v("b", "Blocked")), "Blocked"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${t.sql} b`;
}

const ORDER = 1;
type Side = { header: string; lines: string; party: string; delivery: string; reference: string; price: string; headerId: number; lineId: number; extra: string[] };
const SALES: Side = {
  header: "Sales Header", lines: "Sales Line", party: "Sell-to Customer No.", delivery: "Shipment Date", reference: "External Document No.", price: "Unit Price", headerId: 36, lineId: 37,
  extra: ["Bill-to Customer No.", "Requested Delivery Date", "Promised Delivery Date", "Your Reference", "Salesperson Code", "Ship-to Code"],
};
const PURCHASE: Side = {
  header: "Purchase Header", lines: "Purchase Line", party: "Buy-from Vendor No.", delivery: "Expected Receipt Date", reference: "Vendor Order No.", price: "Direct Unit Cost", headerId: 38, lineId: 39,
  extra: ["Pay-to Vendor No.", "Requested Receipt Date", "Promised Receipt Date", "Your Reference", "Purchaser Code", "Vendor Invoice No."],
};

/** Orders (Document Type 1) that still have something to deliver or receive. */
function orders({ db }: Q, s: Side): string | null {
  const h = db.table(s.header);
  const no = h?.col("No.");
  const type = h?.col("Document Type");
  if (!h || !no || !type) return null;
  const l = db.table(s.lines);
  const [lt, ld, lq] = [l?.col("Document Type"), l?.col("Document No."), l?.col("Outstanding Quantity")];
  const openLine = l && lt && ld && lq ? `EXISTS (SELECT 1 FROM ${l.sql} l WHERE l.${lt} = ${ORDER} AND l.${ld} = h.${no} AND l.${lq} <> 0)` : null;
  const cols = [
    as(`h.${no}`, "No."), h.out("h", s.party), h.out("h", "Order Date"), h.out("h", s.delivery), h.out("h", s.reference), as(currency(db, h, "h"), "Currency Code"),
    h.out("h", "Payment Terms Code"), h.out("h", "Location Code"), as(recordDims(db, h, "h", () => documentDims(db, s.headerId, `h.${no}`, "0")), D),
    ...s.extra.map((f) => h.out("h", f)), h.out("h", "Posting Date"), h.out("h", "Prices Including VAT"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${h.sql} h${where(`h.${type} = ${ORDER}`, openLine)}`;
}

/** The lines of those orders with an open quantity. Quantity = Outstanding Quantity: what is shipped but not invoiced is not an open order any more. */
function orderLines({ db }: Q, s: Side): string | null {
  const l = db.table(s.lines);
  const [type, doc, ln, qty] = [l?.col("Document Type"), l?.col("Document No."), l?.col("Line No."), l?.col("Outstanding Quantity")];
  if (!l || !type || !doc || !ln || !qty) return null;
  const kind = l.v("l", "Type");
  // Type: 0 text, 1 G/L Account, 2 Item, 3 Resource, 4 Fixed Asset, 5 Charge (Item). Only an item number points to an item.
  const item = kind === "NULL" ? l.v("l", "No.") : `CASE WHEN ${kind} = 2 THEN ${l.v("l", "No.")} END`;
  const cols = [
    as(`l.${doc}`, "Document No."), as(`l.${ln}`, "Line No."), as(item, "No."), l.out("l", "Description"), as(`l.${qty}`, "Outstanding Quantity"), l.out("l", "Unit of Measure Code"),
    l.out("l", s.price), l.out("l", "Line Discount %"), l.out("l", "Location Code"), l.out("l", "VAT Prod. Posting Group"),
    as(recordDims(db, l, "l", () => documentDims(db, s.lineId, `l.${doc}`, `l.${ln}`)), D),
    as(opt(kind, ["", "G/L Account", "Item", "Resource", "Fixed Asset", "Charge (Item)"]), "Type"), as(l.v("l", "No."), "No. (any type)"), l.out("l", "Quantity"),
    l.out("l", "Variant Code"), l.out("l", "Description 2"), l.out("l", "Qty. per Unit of Measure"),
  ];
  return `SELECT ${cols.join(", ")} FROM ${l.sql} l${where(`l.${type} = ${ORDER}`, `l.${qty} <> 0`)}`;
}

type Ledger = { entry: string; detail: string; link: string; party: string; sign: string; tableId: number };
const CUSTOMER: Ledger = { entry: "Cust. Ledger Entry", detail: "Detailed Cust. Ledg. Entry", link: "Cust. Ledger Entry No.", party: "Customer No.", sign: "", tableId: 21 };
// A vendor invoice is negative in NAV; the common model wants what we owe as a positive amount.
const VENDOR: Ledger = { entry: "Vendor Ledger Entry", detail: "Detailed Vendor Ledg. Entry", link: "Vendor Ledger Entry No.", party: "Vendor No.", sign: "-", tableId: 25 };

/** Open entries as of the cutover: the detailed entries up to that day, summed per ledger entry, as the Remaining Amount FlowField does. */
function openEntries({ db, cut }: Q, s: Ledger): string | null {
  const d = db.table(s.detail);
  const [link, amt, amtLcy] = [d?.col(s.link), d?.col("Amount"), d?.col("Amount (LCY)")];
  if (!d || !link || !amt || !amtLcy) return null;
  const l = db.table(s.entry);
  const entryNo = l?.col("Entry No.");
  const dParty = d.col(s.party) ? `MAX(e.${d.col(s.party)})` : "NULL";
  const sums = `SELECT e.${link} AS eno, ${dParty} AS party, SUM(e.${amt}) AS amt, SUM(e.${amtLcy}) AS lcy FROM ${d.sql} e${where(before(d.v("e", "Posting Date", ""), cut))} GROUP BY e.${link} HAVING SUM(e.${amt}) <> 0 OR SUM(e.${amtLcy}) <> 0`;
  const who = l && entryNo ? `COALESCE(${l.v("l", s.party)}, o.party)` : "o.party";
  const doc = l && entryNo ? `COALESCE(${l.v("l", "Document No.")}, CAST(o.eno AS nvarchar(20)))` : "CAST(o.eno AS nvarchar(20))";
  const f = (field: string): string => (l && entryNo ? l.v("l", field) : "NULL");
  const dims = l && entryNo ? recordDims(db, l, "l", () => entryDims(db, s.tableId, `l.${entryNo}`)) : "NULL";
  const inner =
    `SELECT ${who} AS party, ${doc} AS doc, ${f("Posting Date")} AS pd, ${f("Due Date")} AS dd, ${f("Description")} AS ds, ${l && entryNo ? currency(db, l, "l") : (lcy(db) ?? "NULL")} AS cur, ` +
    `${s.sign}o.amt AS amt, ${s.sign}o.lcy AS lcy, ${dims} AS dims, o.eno AS eno, ${opt(f("Document Type"), ["", "Payment", "Invoice", "Credit Memo", "Finance Charge Memo", "Reminder", "Refund"])} AS dt, ` +
    `${f("External Document No.")} AS ext, ${f("Document Date")} AS dd2, ROW_NUMBER() OVER (PARTITION BY ${who}, ${doc} ORDER BY o.eno) AS rn ` +
    `FROM (${sums}) o${l && entryNo ? ` LEFT JOIN ${l.sql} l ON l.${entryNo} = o.eno` : ""}`;
  // The key of an open invoice is party + document number. Two open entries of one party with the same number (rare) would overwrite each other, so the second gets "-2".
  const cols = [
    as("CASE WHEN x.rn = 1 THEN x.doc ELSE x.doc + N'-' + CAST(x.rn AS nvarchar(10)) END", "Document No."), as("x.party", s.party), as("x.pd", "Posting Date"), as("x.dd", "Due Date"),
    as("x.ds", "Description"), as("x.cur", "Currency Code"), as("x.amt", "Remaining Amount"), as("x.lcy", "Remaining Amt. (LCY)"), as("x.dims", D),
    as("x.eno", "Entry No."), as("x.dt", "Document Type"), as("x.ext", "External Document No."), as("x.dd2", "Document Date"),
  ];
  return `SELECT ${cols.join(", ")} FROM (${inner}) x`;
}

/** How one G/L entry is told apart by its dimensions: the set id (NAV 2013 and later), the text built from Ledger Entry Dimension (NAV 2009), or nothing. */
function ledgerGrain(db: Db, e: Tbl): { key: string; text: string } {
  const set = e.col("Dimension Set ID");
  const fromSet = set && setDims(db, "g.k");
  if (set && fromSet) return { key: `e.${set}`, text: fromSet };
  const no = e.col("Entry No.");
  const old = no && entryDims(db, 17, `e.${no}`);
  if (old) return { key: `CAST(${old} AS nvarchar(1000))`, text: "g.k" };
  return { key: "CAST(0 AS int)", text: "NULL" };
}

/** Ledger balances at the cutover, or the movement per month: one row per account and dimension combination, the net amount as debit or credit. */
function ledger({ db, cut }: Q, monthly: boolean): string | null {
  const e = db.table("G/L Entry");
  const [acc, amt, pd] = [e?.col("G/L Account No."), e?.col("Amount"), e?.col("Posting Date")];
  if (!e || !acc || !amt || (monthly && !pd)) return null;
  const grain = ledgerGrain(db, e);
  // A closing date is the day at 23:59:59. The year-end closing entries stay out of the monthly history, or December would show the whole year reversed.
  const noClosing = monthly ? `e.${pd} = DATEADD(day, DATEDIFF(day, 0, e.${pd}), 0)` : null;
  const period = monthly ? `, DATEADD(month, DATEDIFF(month, 0, e.${pd}), 0) AS p` : "";
  const rows = `SELECT e.${acc} AS acc, ${grain.key} AS k, e.${amt} AS amt${period} FROM ${e.sql} e${where(before(pd ? `e.${pd}` : null, cut), noClosing)}`;
  const p = monthly ? ", x.p" : "";
  const sums = `SELECT x.acc, x.k${p}, SUM(x.amt) AS net FROM (${rows}) x GROUP BY x.acc, x.k${p} HAVING SUM(x.amt) <> 0`;
  const cols = [
    ...(monthly ? [as("g.p", "Period")] : []), as("g.acc", "G/L Account No."), as(grain.text, D),
    as("CASE WHEN g.net > 0 THEN g.net ELSE 0 END", "Debit Amount"), as("CASE WHEN g.net < 0 THEN -g.net ELSE 0 END", "Credit Amount"),
  ];
  return `SELECT ${cols.join(", ")} FROM (${sums}) g`;
}

/** Quantity from Item Ledger Entry, value from Value Entry (actual plus expected cost, as the Inventory Valuation report), per item, location and lot. */
function stock({ db, cut }: Q): string | null {
  const i = db.table("Item Ledger Entry");
  const [item, qty, eno] = [i?.col("Item No."), i?.col("Quantity"), i?.col("Entry No.")];
  if (!i || !item || !qty || !eno) return null;
  const loc = i.v("i", "Location Code", "N''");
  const lot = i.v("i", "Lot No.", "N''");
  const parts = [`SELECT i.${item} AS item, ${loc} AS loc, ${lot} AS lot, i.${qty} AS qty, 0 AS val FROM ${i.sql} i${where(before(i.v("i", "Posting Date", ""), cut))}`];
  const v = db.table("Value Entry");
  const [vItem, vEno, actual] = [v?.col("Item No."), v?.col("Item Ledger Entry No."), v?.col("Cost Amount (Actual)")];
  if (v && vItem && vEno && actual) {
    const cost = `v.${actual}${v.col("Cost Amount (Expected)") ? ` + v.${v.col("Cost Amount (Expected)")}` : ""}`;
    // A value entry without an item ledger entry (rounding of the average cost) still belongs to the stock value. Capacity entries have no item.
    parts.push(
      `SELECT v.${vItem}, COALESCE(${loc}, ${v.v("v", "Location Code", "N''")}), COALESCE(${lot}, N''), 0, ${cost} FROM ${v.sql} v LEFT JOIN ${i.sql} i ON i.${eno} = v.${vEno}` +
        where(`v.${vItem} <> N''`, before(v.v("v", "Posting Date", ""), cut)),
    );
  }
  const value = parts.length > 1 ? "SUM(x.val)" : "CAST(NULL AS decimal(38, 20))";
  const having = parts.length > 1 ? "SUM(x.qty) <> 0 OR SUM(x.val) <> 0" : "SUM(x.qty) <> 0";
  return (
    `SELECT x.item AS [Item No.], x.loc AS [Location Code], x.lot AS [Lot No.], SUM(x.qty) AS [Quantity], ${value} AS [Cost Amount] ` +
    `FROM (${parts.join(" UNION ALL ")}) x GROUP BY x.item, x.loc, x.lot HAVING ${having}`
  );
}

function bankBalances({ db, cut }: Q): string | null {
  const e = db.table("Bank Account Ledger Entry");
  const [bank, amt, amtLcy] = [e?.col("Bank Account No."), e?.col("Amount"), e?.col("Amount (LCY)")];
  if (!e || !bank || !amt || !amtLcy) return null;
  const sums = `SELECT e.${bank} AS bank, SUM(e.${amt}) AS amt, SUM(e.${amtLcy}) AS lcy FROM ${e.sql} e${where(before(e.v("e", "Posting Date", ""), cut))} GROUP BY e.${bank} HAVING SUM(e.${amt}) <> 0 OR SUM(e.${amtLcy}) <> 0`;
  const b = db.table("Bank Account");
  const no = b?.col("No.");
  const cur = b && no ? currency(db, b, "b") : (lcy(db) ?? "NULL");
  return `SELECT o.bank AS [Bank Account No.], ${cur} AS [Currency Code], o.amt AS [Amount], o.lcy AS [Amount (LCY)] FROM (${sums}) o${b && no ? ` LEFT JOIN ${b.sql} b ON b.${no} = o.bank` : ""}`;
}

function build(object: ObjectId, q: Q): string | null {
  switch (object) {
    case "main_accounts": return mainAccounts(q);
    case "dimension_values": return list(q.db, "Dimension Value", ["Dimension Code", "Code", "Name", "Blocked"]);
    case "payment_terms": return paymentTerms(q);
    case "customer_groups": return list(q.db, "Customer Posting Group", ["Code", "Description", "Receivables Account"]);
    case "vendor_groups": return list(q.db, "Vendor Posting Group", ["Code", "Description", "Payables Account"]);
    case "item_groups": return list(q.db, "Inventory Posting Group", ["Code", "Description"]);
    case "units": return list(q.db, "Unit of Measure", ["Code", "Description", "International Standard Code"]);
    case "warehouses": return list(q.db, "Location", ["Code", "Name", "Address", "City", "Post Code", "Country/Region Code"]);
    case "customers": return parties(q, true);
    case "vendors": return parties(q, false);
    case "items": return items(q);
    case "bank_accounts": return bankAccounts(q);
    case "sales_orders": return orders(q, SALES);
    case "sales_order_lines": return orderLines(q, SALES);
    case "purchase_orders": return orders(q, PURCHASE);
    case "purchase_order_lines": return orderLines(q, PURCHASE);
    case "customer_invoices": return openEntries(q, CUSTOMER);
    case "vendor_invoices": return openEntries(q, VENDOR);
    case "ledger_balances": return ledger(q, false);
    case "stock_on_hand": return stock(q);
    case "bank_balances": return bankBalances(q);
    case "ledger_history": return ledger(q, true);
  }
}

// ---- control totals: each straight from the ledger table, with no join that could lose a row ---------------------------------------------

function sumOf(db: Db, cut: string | null, table: string, field: string, sign: string): string | null {
  const t = db.table(table);
  const c = t?.col(field);
  if (!t || !c) return null;
  return `SELECT COALESCE(${sign}SUM(t.${c}), 0) AS amount FROM ${t.sql} t${where(before(t.v("t", "Posting Date", ""), cut))}`;
}

/** Debit and credit of the trial balance, at the grain of the rows that are loaded: the net amount per account and dimension combination. */
function trialBalance(db: Db, cut: string | null, debit: boolean): string | null {
  const e = db.table("G/L Entry");
  const [acc, amt] = [e?.col("G/L Account No."), e?.col("Amount")];
  if (!e || !acc || !amt) return null;
  const rows = `SELECT e.${acc} AS a, ${ledgerGrain(db, e).key} AS k, e.${amt} AS m FROM ${e.sql} e${where(before(e.v("e", "Posting Date", ""), cut))}`;
  const side = debit ? "CASE WHEN s.net > 0 THEN s.net ELSE 0 END" : "CASE WHEN s.net < 0 THEN -s.net ELSE 0 END";
  return `SELECT COALESCE(SUM(${side}), 0) AS amount FROM (SELECT SUM(x.m) AS net FROM (${rows}) x GROUP BY x.a, x.k) s`;
}

function total(metric: Metric, db: Db, cut: string | null): string | null {
  switch (metric) {
    case "debit": return trialBalance(db, cut, true);
    case "credit": return trialBalance(db, cut, false);
    case "customers": return sumOf(db, cut, "Detailed Cust. Ledg. Entry", "Amount (LCY)", "");
    case "vendors": return sumOf(db, cut, "Detailed Vendor Ledg. Entry", "Amount (LCY)", "-");
    case "bank": return sumOf(db, cut, "Bank Account Ledger Entry", "Amount (LCY)", "");
    case "stock": {
      const v = db.table("Value Entry");
      const [item, actual, expected] = [v?.col("Item No."), v?.col("Cost Amount (Actual)"), v?.col("Cost Amount (Expected)")];
      if (!v || !item || !actual) return null;
      return `SELECT COALESCE(SUM(v.${actual}${expected ? ` + v.${expected}` : ""}), 0) AS amount FROM ${v.sql} v${where(`v.${item} <> N''`, before(v.v("v", "Posting Date", ""), cut))}`;
    }
  }
}

export function navPack(id: "nav" | "bc_onprem", styles: NameStyle[], companiesSql: string): BridgePack {
  return {
    id,
    companiesSql,
    // General Ledger Setup, LCY Code. Always one row, also when the set-up table is empty.
    currencySql: (ctx: ReadContext) => {
      const own = lcy(openDb(ctx, styles));
      return own ? `SELECT ${own} AS currency` : null;
    },
    schemaSql: schemaSql(TABLES),
    columns: (object) => ({ ...COLUMNS[object] }),
    sql: (object, ctx: ReadContext) => build(object, { db: openDb(ctx, styles), cut: dayAfter(ctx.cutover) }),
    totalSql: (metric, ctx: ReadContext) => total(metric, openDb(ctx, styles), dayAfter(ctx.cutover)),
  };
}
