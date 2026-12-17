import type { ReadContext } from "../contract";

// What AX 2009 and AX 2012 have in common: safe literals, the schema-aware statement builder, and the tables both versions kept
// (payment terms, groups, warehouses, orders, open transactions, stock, bank). No statement here holds a semicolon: the list separator
// of dimensions is written NCHAR(59), so the bridge can refuse any text with one.

/** One alias per table across both packs, so a column reference can be checked against the schema of the old database. */
export const ALIASES: Readonly<Record<string, string>> = {
  DA0: "DATAAREA", VDL: "VIRTUALDATAAREALIST",
  LA: "LEDGERTABLE", LA2: "LEDGERTABLE", LT: "LEDGERTRANS", LT0: "LEDGERTRANS", LP: "LEDGERPERIOD", DM: "DIMENSIONS", UN: "UNIT",
  PT: "PAYMTERM", CG: "CUSTGROUP", VG: "VENDGROUP", IG: "INVENTITEMGROUP", WH: "INVENTLOCATION",
  C: "CUSTTABLE", V: "VENDTABLE", I: "INVENTTABLE", MI: "INVENTTABLEMODULE", MS: "INVENTTABLEMODULE", BC: "INVENTITEMBARCODE", ISS: "INVENTITEMSALESSETUP",
  BA: "BANKACCOUNTTABLE", BT: "BANKACCOUNTTRANS",
  SO: "SALESTABLE", SL: "SALESLINE", PO: "PURCHTABLE", PL: "PURCHLINE", ID: "INVENTDIM",
  CTO: "CUSTTRANSOPEN", CT: "CUSTTRANS", CT2: "CUSTTRANS", CS: "CUSTSETTLEMENT",
  VTO: "VENDTRANSOPEN", VT: "VENDTRANS", VT2: "VENDTRANS", VS: "VENDSETTLEMENT",
  ISU: "INVENTSUM", IT: "INVENTTRANS", IST: "INVENTSETTLEMENT",
  MA: "MAINACCOUNT", LG: "LEDGER", CI: "DIRPARTYTABLE", DP: "DIRPARTYTABLE",
  A1: "LOGISTICSPOSTALADDRESS", PA: "LOGISTICSPOSTALADDRESS", PH: "LOGISTICSELECTRONICADDRESS", EM: "LOGISTICSELECTRONICADDRESS",
  EP: "ECORESPRODUCT", T1: "ECORESPRODUCTTRANSLATION", TR: "ECORESPRODUCTTRANSLATION", IGI: "INVENTITEMGROUPITEM",
  UM: "UNITOFMEASURE", UT: "UNITOFMEASURETRANSLATION",
  GE: "GENERALJOURNALACCOUNTENTRY", GJ: "GENERALJOURNALENTRY", GJ0: "GENERALJOURNALENTRY", FY: "FISCALCALENDARYEAR", FP: "FISCALCALENDARPERIOD",
  VC: "DIMENSIONATTRIBUTEVALUECOMBINATION", LV: "DIMENSIONATTRIBUTELEVELVALUEVIEW", LVT: "DIMENSIONATTRIBUTELEVELVALUE",
  DA: "DIMENSIONATTRIBUTE", DV: "DIMENSIONATTRIBUTEVALUE", SI: "DIMENSIONATTRIBUTEVALUESETITEM",
  FT: "DIMENSIONFINANCIALTAG", DC: "DIMENSIONATTRIBUTEDIRCATEGORY",
};
/** Names of derived tables (CTEs and sub-selects); never a table of AX. */
const DERIVED = new Set(["X", "B", "N", "P", "G", "ST", "U", "W"]);

export const lit = (s: string): string => `N'${s.replace(/'/g, "''")}'`;

/** The company code as SQL literals: as given, lower and upper case, because AX stores DATAAREAID in either and the database may compare case-sensitively.
 *  A list of literals keeps the index on DATAAREAID usable, which UPPER(column) would not. */
export function companyList(code: string): string {
  const c = code.trim();
  if (!/^[A-Za-z0-9_]{1,4}$/.test(c)) throw new Error(`"${code}" cannot be a company code of AX (up to 4 letters or digits)`);
  return [...new Set([c, c.toLowerCase(), c.toUpperCase()])].map(lit).join(", ");
}

/** The cutover day as a datetime expression; null = today. Style 112 reads the same under every language setting of the server. */
export function asOf(cutover: string | null): string {
  if (!cutover) return "DATEADD(day, DATEDIFF(day, 0, GETDATE()), 0)";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutover) || Number.isNaN(Date.parse(`${cutover}T00:00:00Z`))) throw new Error(`"${cutover}" is not a date (YYYY-MM-DD)`);
  return `CONVERT(datetime, '${cutover.replace(/-/g, "")}', 112)`;
}
/** AX writes an empty date as 1900-01-01. */
export const NO_DATE = "CONVERT(datetime, '19000101', 112)";

/** Every ALIAS.COLUMN of a real table in a piece of SQL, as [table, column]. */
export function refsOf(sql: string): [string, string][] {
  const out: [string, string][] = [];
  for (const m of sql.matchAll(/\b([A-Z][A-Z0-9]{0,3})\.([A-Z_][A-Z0-9_]*)\b/g)) if (ALIASES[m[1]]) out.push([ALIASES[m[1]], m[2]]);
  return out;
}
/** Tables named after FROM or JOIN. */
export function tablesOf(sql: string): string[] {
  return [...sql.matchAll(/\b(?:FROM|JOIN)\s+([A-Z][A-Z0-9_]+)\b/g)].map((m) => m[1]).filter((t) => !DERIVED.has(t));
}

export const schemaSqlFor = (tables: readonly string[]): string =>
  `SELECT UPPER(C.TABLE_NAME) AS table_name, UPPER(C.COLUMN_NAME) AS column_name FROM INFORMATION_SCHEMA.COLUMNS C WHERE UPPER(C.TABLE_NAME) IN (${tables.map(lit).join(", ")})`;

/** Builds one statement for one company. An empty schema means "not read yet": the standard tables and columns are taken as present. */
export class Q {
  readonly codes: string;
  readonly day: string;
  readonly dated: boolean;
  private readonly known: boolean;
  private readonly gone = new Set<string>();

  constructor(private readonly ctx: ReadContext) {
    this.codes = companyList(ctx.company);
    this.day = asOf(ctx.cutover);
    this.dated = !!ctx.cutover;
    this.known = Object.keys(ctx.schema).length > 0;
  }

  table(t: string): boolean { return !this.known || t in this.ctx.schema; }
  has(t: string, c: string): boolean { return !this.known || (this.ctx.schema[t]?.includes(c) ?? false); }
  /** For a column no standard database has (an added dimension, PARTITION): only when the schema says so. */
  strict(t: string, c: string): boolean { return this.known && (this.ctx.schema[t]?.includes(c) ?? false); }

  /** True when the database has everything the expression names. */
  ok(expr: string): boolean {
    for (const m of expr.matchAll(/\b([A-Z][A-Z0-9]{0,3})\.([A-Z_][A-Z0-9_]*)\b/g)) {
      const t = ALIASES[m[1]];
      if (t && (this.gone.has(m[1]) || !this.has(t, m[2]))) return false;
    }
    return tablesOf(expr).every((t) => this.table(t));
  }
  /** The expression, or NULL when the database lacks part of it. */
  e(expr: string): string { return this.ok(expr) ? expr : "NULL"; }
  /** The first expression the database can give. */
  first(...exprs: string[]): string { return exprs.find((x) => this.ok(x)) ?? "NULL"; }
  col(name: string, expr: string): string { return `${this.e(expr)} AS ${name}`; }
  cols(list: [name: string, expr: string][]): string { return list.map(([n, x]) => this.col(n, x)).join(", "); }
  /** The expressions the database can give, for GROUP BY. */
  list(...exprs: string[]): string[] { return exprs.filter((x) => x !== "NULL" && this.ok(x)); }

  /** An optional join: left out, with every column that came from it, when the database lacks the table or a column of the condition. */
  join(alias: string, sql: string): string {
    if (this.ok(sql)) return sql;
    this.gone.add(alias);
    return "";
  }

  /** Lowest partition that holds the company (AX 2012 R2 and later). One partition is the rule; with several, the first one is read. */
  private partition(alias: string): string {
    const t = ALIASES[alias];
    if (!this.strict(t, "PARTITION") || !this.strict("DATAAREA", "PARTITION")) return "";
    return ` AND ${alias}.PARTITION = (SELECT MIN(DA0.PARTITION) FROM DATAAREA DA0 WHERE DA0.ID IN (${this.codes}))`;
  }
  /** Partition condition for a table that has no company, to start a WHERE or follow one. */
  part(alias: string): string { return this.partition(alias); }

  /** Rows of this company. A table shared through a virtual company is stored under the virtual company's code, so that code counts too;
   *  this is also why joins never compare DATAAREAID of two tables. */
  co(alias: string): string {
    const t = ALIASES[alias];
    if (!this.has(t, "DATAAREAID")) return `1 = 1${this.partition(alias)}`;
    const virtual = this.table("VIRTUALDATAAREALIST")
      ? ` OR ${alias}.DATAAREAID IN (SELECT VDL.VIRTUALDATAAREA FROM VIRTUALDATAAREALIST VDL WHERE VDL.ID IN (${this.codes}))` : "";
    return `(${alias}.DATAAREAID IN (${this.codes})${virtual})${this.partition(alias)}`;
  }

  /** The finished statement, or null when it still names something the database does not have (a required table or column). */
  done(parts: (string | null | false)[]): string | null {
    const sql = parts.filter((p): p is string => !!p).join("\n");
    if (sql.includes(";")) throw new Error("A statement of the AX pack holds a semicolon");
    for (const m of sql.matchAll(/\b(?:FROM|JOIN)\s+([A-Z][A-Z0-9_]+)\s+([A-Z][A-Z0-9]*)\b/g)) {
      if (!DERIVED.has(m[1]) && ALIASES[m[2]] !== m[1]) throw new Error(`Alias ${m[2]} is not declared for ${m[1]}`);
    }
    if (!tablesOf(sql).every((t) => this.table(t))) return null;
    if (!refsOf(sql).every(([t, c]) => c === "PARTITION" || this.has(t, c))) return null;
    return sql;
  }
}

/** How a version writes dimensions. */
export type Flavor = {
  /** "Name=Value;Name=Value" of one row of `alias`. */
  dims(q: Q, alias: string): string;
  /** Inside a grouped select: what to carry for the group. Outside: the text made from it. */
  dimsIn(q: Q, alias: string): string;
  dimsOut(q: Q, ref: string): string;
  /** Output name of the dimensions column. */
  dimCol: string;
  /** Output name of the line number of a purchase order line. */
  purchLine: string;
};

const debit = (net: string): string => `CASE WHEN ${net} > 0 THEN ${net} ELSE 0 END`;
const credit = (net: string): string => `CASE WHEN ${net} < 0 THEN -(${net}) ELSE 0 END`;
export const debitCredit = { debit, credit };

// ---- set-up both versions kept -------------------------------------------------------------------------------------------------------------

export function paymentTerms(q: Q): string | null {
  // PaymMethod (NetCurrent): 0 net, 1 current month, 2 current quarter, 3 current year, 4 current week, 5 cash on delivery.
  return q.done([
    `SELECT ${q.cols([["PaymTermId", "PT.PAYMTERMID"], ["Description", "PT.DESCRIPTION"], ["NumOfDays", "PT.NUMOFDAYS"], ["NumOfMonths", "PT.NUMOFMONTHS"],
      ["PaymMethod", "CASE WHEN PT.PAYMMETHOD = 1 THEN 1 ELSE 0 END"]])}`,
    `FROM PAYMTERM PT WHERE ${q.co("PT")}`,
  ]);
}
export function codeAndName(q: Q, alias: string, code: string, codeName: string, more: [string, string][] = []): string | null {
  return q.done([
    `SELECT ${q.cols([[codeName, `${alias}.${code}`], ["Name", `${alias}.NAME`], ...more])}`,
    `FROM ${ALIASES[alias]} ${alias} WHERE ${q.co(alias)}`,
  ]);
}

// ---- open orders ---------------------------------------------------------------------------------------------------------------------------
// Open = a sales or purchase order (type 3; not a journal, quotation, subscription, return or blanket order) with status 1 "Open order",
// and only the lines that still have something to deliver or receive. What is delivered but not invoiced is not an open order line.

const ORDER = {
  sales: { h: "SO", l: "SL", table: "SALESTABLE", id: "SALESID", idName: "SalesId", party: "CUSTACCOUNT", partyName: "CustAccount", ref: "CUSTOMERREF", refName: "CustomerRef",
    type: "SALESTYPE", status: "SALESSTATUS", remain: "REMAINSALESPHYSICAL", remainName: "RemainSalesPhysical", unit: "SALESUNIT", unitName: "SalesUnit", price: "SALESPRICE", priceName: "SalesPrice" },
  purch: { h: "PO", l: "PL", table: "PURCHTABLE", id: "PURCHID", idName: "PurchId", party: "ORDERACCOUNT", partyName: "OrderAccount", ref: "VENDORREF", refName: "VendorRef",
    type: "PURCHASETYPE", status: "PURCHSTATUS", remain: "REMAINPURCHPHYSICAL", remainName: "RemainPurchPhysical", unit: "PURCHUNIT", unitName: "PurchUnit", price: "PURCHPRICE", priceName: "PurchPrice" },
} as const;
export type OrderKind = keyof typeof ORDER;

const openHead = (o: (typeof ORDER)[OrderKind]): string => `${o.h}.${o.type} = 3 AND ${o.h}.${o.status} = 1`;

export function orders(q: Q, f: Flavor, kind: OrderKind): string | null {
  const o = ORDER[kind], h = o.h, l = o.l;
  return q.done([
    `SELECT ${q.cols([
      [o.idName, `${h}.${o.id}`], [o.partyName, `${h}.${o.party}`],
      // AX has no order date; the day the order was entered is the nearest. A database without it gives the delivery date.
      ["CreatedDateTime", q.first(`${h}.CREATEDDATETIME`, `${h}.DELIVERYDATE`)],
      ["DeliveryDate", `${h}.DELIVERYDATE`], [o.refName, `${h}.${o.ref}`], ["CurrencyCode", `${h}.CURRENCYCODE`], ["Payment", `${h}.PAYMENT`],
      ["InventLocationId", `${h}.INVENTLOCATIONID`], [f.dimCol, f.dims(q, h)],
      ...(kind === "sales" ? [["PurchOrderFormNum", "SO.PURCHORDERFORMNUM"] as [string, string]] : []),
    ])}`,
    `FROM ${o.table} ${h}`,
    `WHERE ${q.co(h)} AND ${openHead(o)}`,
    `AND EXISTS (SELECT 1 FROM ${ALIASES[l]} ${l} WHERE ${l}.${o.id} = ${h}.${o.id} AND ${q.co(l)} AND ${l}.${o.remain} <> 0)`,
  ]);
}

export function orderLines(q: Q, f: Flavor, kind: OrderKind): string | null {
  const o = ORDER[kind], h = o.h, l = o.l;
  const dim = q.join("ID", `LEFT JOIN INVENTDIM ID ON ID.INVENTDIMID = ${l}.INVENTDIMID AND ${q.co("ID")}`);
  // AX keeps the price per PriceUnit pieces; the common model wants it per piece.
  const price = q.ok(`${l}.PRICEUNIT`) ? `CASE WHEN ${l}.PRICEUNIT > 1 THEN ${l}.${o.price} / ${l}.PRICEUNIT ELSE ${l}.${o.price} END` : `${l}.${o.price}`;
  // AX 2012 renamed the line number of a purchase line to LineNumber; a sales line kept LineNum.
  const line = kind === "purch" ? q.first("PL.LINENUMBER", "PL.LINENUM") : "SL.LINENUM";
  return q.done([
    `SELECT ${q.cols([
      [o.idName, `${l}.${o.id}`], [kind === "purch" ? f.purchLine : "LineNum", line], ["ItemId", `${l}.ITEMID`], ["Name", `${l}.NAME`],
      [o.remainName, `${l}.${o.remain}`], [o.unitName, `${l}.${o.unit}`], [o.priceName, price], ["LinePercent", `${l}.LINEPERCENT`],
      ["InventLocationId", "ID.INVENTLOCATIONID"], ["TaxItemGroup", `${l}.TAXITEMGROUP`], [f.dimCol, f.dims(q, l)],
      // Not in the common model; shown so a discount in money is not lost without anyone seeing it.
      ["LineDisc", `${l}.LINEDISC`],
    ])}`,
    `FROM ${ALIASES[l]} ${l}`,
    `JOIN ${o.table} ${h} ON ${h}.${o.id} = ${l}.${o.id} AND ${q.co(h)}`,
    dim,
    `WHERE ${q.co(l)} AND ${openHead(o)} AND ${l}.${o.remain} <> 0`,
  ]);
}

// ---- open customer and vendor transactions -------------------------------------------------------------------------------------------------
// AX amounts: a customer invoice is positive, a vendor invoice negative. The common model wants "the normal direction" positive, so vendors are turned.
// Transactions of one customer with the same invoice number and currency are one record (an invoice paid in instalments has several open rows);
// a transaction without an invoice number (a payment on account) goes by its voucher.

const PARTY = {
  customers: { open: "CTO", trans: "CT", trans2: "CT2", settle: "CS", sign: "" },
  vendors: { open: "VTO", trans: "VT", trans2: "VT2", settle: "VS", sign: "-" },
} as const;
export type PartyKind = keyof typeof PARTY;

export function openInvoices(q: Q, f: Flavor, who: PartyKind): string | null {
  const p = PARTY[who], o = p.open, t = p.trans, s = p.settle;
  const number = `CASE WHEN ${t}.INVOICE <> N'' THEN ${t}.INVOICE ELSE ${t}.VOUCHER END`;
  // One number can be open in two currencies; the second gets "-2", or it would overwrite the first.
  const out = [
    "Y AS (SELECT X.*, ROW_NUMBER() OVER (PARTITION BY X.ACC, X.NUM ORDER BY X.CUR) AS SEQ FROM X WHERE X.AC <> 0 OR X.AM <> 0)",
    `SELECT ${q.cols([["Invoice", "CASE WHEN Y.SEQ > 1 THEN Y.NUM + N'-' + CAST(Y.SEQ AS NVARCHAR(10)) ELSE Y.NUM END"], ["AccountNum", "Y.ACC"], ["TransDate", "Y.TDATE"], ["DueDate", "Y.DUE"], ["Txt", "Y.TXT"], ["CurrencyCode", "Y.CUR"],
      ["AmountCur", `${p.sign}Y.AC`], ["AmountMST", `${p.sign}Y.AM`], [f.dimCol, f.dimsOut(q, "Y.DD")]])}`,
    "FROM Y",
  ];
  if (!q.dated) {
    return q.done([
      "WITH X AS (",
      `SELECT ${o}.ACCOUNTNUM AS ACC, ${number} AS NUM, ${t}.CURRENCYCODE AS CUR, MIN(${t}.TRANSDATE) AS TDATE, ${q.e(`MIN(${o}.DUEDATE)`)} AS DUE, ${q.e(`MAX(${t}.TXT)`)} AS TXT,`,
      `SUM(${o}.AMOUNTCUR) AS AC, SUM(${o}.AMOUNTMST) AS AM, ${f.dimsIn(q, t)} AS DD`,
      `FROM ${ALIASES[o]} ${o}`,
      `JOIN ${ALIASES[t]} ${t} ON ${t}.RECID = ${o}.REFRECID AND ${q.co(t)}`,
      `WHERE ${q.co(o)}`,
      `GROUP BY ${o}.ACCOUNTNUM, ${number}, ${t}.CURRENCYCODE`,
      "),",
      ...out,
    ]);
  }
  // As of a past day: what the transaction was, less what was settled up to that day. Exact in the currency of the transaction.
  // UNVERIFIED: in company currency AX keeps open = AmountMST - SettleAmountMST + ExchAdjustment; a revaluation (unrealised exchange adjustment)
  // posted on or before the day is not in the settlements and is therefore not in this amount.
  return q.done([
    "WITH X AS (",
    `SELECT ${t}.ACCOUNTNUM AS ACC, ${number} AS NUM, ${t}.CURRENCYCODE AS CUR, MIN(${t}.TRANSDATE) AS TDATE, ${q.e(`MIN(${t}.DUEDATE)`)} AS DUE, ${q.e(`MAX(${t}.TXT)`)} AS TXT,`,
    `SUM(${t}.AMOUNTCUR - COALESCE(ST.SC, 0)) AS AC, SUM(${t}.AMOUNTMST - COALESCE(ST.SM, 0)) AS AM, ${f.dimsIn(q, t)} AS DD`,
    `FROM ${ALIASES[t]} ${t}`,
    `LEFT JOIN (SELECT ${s}.TRANSRECID AS REC, SUM(${s}.SETTLEAMOUNTCUR) AS SC, SUM(${s}.SETTLEAMOUNTMST - ${s}.EXCHADJUSTMENT) AS SM`,
    `FROM ${ALIASES[s]} ${s} WHERE ${q.co(s)} AND ${s}.TRANSDATE <= ${q.day} GROUP BY ${s}.TRANSRECID) ST ON ST.REC = ${t}.RECID`,
    `WHERE ${q.co(t)} AND ${t}.TRANSDATE <= ${q.day}`,
    `GROUP BY ${t}.ACCOUNTNUM, ${number}, ${t}.CURRENCYCODE`,
    "),",
    ...out,
  ]);
}

/** Open amount in company currency, straight from the open-transaction table (or, for a past day, as two plain sums). */
export function openTotal(q: Q, who: PartyKind): string | null {
  const p = PARTY[who], o = p.open, t = p.trans, t2 = p.trans2, s = p.settle;
  if (!q.dated) return q.done([`SELECT ${p.sign}COALESCE(SUM(${o}.AMOUNTMST), 0) AS amount FROM ${ALIASES[o]} ${o} WHERE ${q.co(o)}`]);
  return q.done([
    `SELECT ${p.sign}(COALESCE((SELECT SUM(${t}.AMOUNTMST) FROM ${ALIASES[t]} ${t} WHERE ${q.co(t)} AND ${t}.TRANSDATE <= ${q.day}), 0)`,
    `- COALESCE((SELECT SUM(${s}.SETTLEAMOUNTMST - ${s}.EXCHADJUSTMENT) FROM ${ALIASES[s]} ${s} WHERE ${q.co(s)} AND ${s}.TRANSDATE <= ${q.day}`,
    `AND ${s}.TRANSRECID IN (SELECT ${t2}.RECID FROM ${ALIASES[t2]} ${t2} WHERE ${q.co(t2)} AND ${t2}.TRANSDATE <= ${q.day})), 0)) AS amount`,
  ]);
}

// ---- stock ---------------------------------------------------------------------------------------------------------------------------------
// StatusReceipt 1 purchased, 2 received; StatusIssue 1 sold, 2 deducted: the transactions that have moved stock physically.

const inRange = (col: string, day: string): string => `(${col} > ${NO_DATE} AND ${col} <= ${day})`;

export function stock(q: Q): string | null {
  const keys = q.list("ID.INVENTLOCATIONID", "ID.WMSLOCATIONID", "ID.INVENTBATCHID");
  const names: [string, string][] = [["InventLocationId", "ID.INVENTLOCATIONID"], ["wMSLocationId", "ID.WMSLOCATIONID"], ["inventBatchId", "ID.INVENTBATCHID"]];
  if (!q.dated) {
    // Quantity = physical inventory as the on-hand form shows it; value = financial value plus the value of what is received or deducted but not invoiced.
    const qty = "SUM(ISU.PHYSICALINVENT)", value = "SUM(ISU.POSTEDVALUE + ISU.PHYSICALVALUE)";
    return q.done([
      `SELECT ISU.ITEMID AS ItemId, ${q.cols(names)}, ${qty} AS PhysicalInvent, ${value} AS InventValue`,
      "FROM INVENTSUM ISU",
      `JOIN INVENTDIM ID ON ID.INVENTDIMID = ISU.INVENTDIMID AND ${q.co("ID")}`,
      `WHERE ${q.co("ISU")}`,
      `GROUP BY ${["ISU.ITEMID", ...keys].join(", ")}`,
      `HAVING ${qty} <> 0 OR ${value} <> 0`,
    ]);
  }
  // As of a past day, from the transactions: quantity by physical date; value = posted cost of what was invoiced by then, physical cost of what was
  // only received or deducted by then, plus the adjustments of inventory closings dated up to then. Stock that was only registered or picked on that
  // day cannot be told from the transactions and is left out.
  // UNVERIFIED: that a cancelled closing leaves its settlements with Cancelled = 1.
  const fin = inRange("IT.DATEFINANCIAL", q.day), phys = inRange("IT.DATEPHYSICAL", q.day);
  return q.done([
    "WITH W AS (",
    `SELECT IT.ITEMID AS ITEM, IT.INVENTDIMID AS DIMID, SUM(IT.QTY) AS QTY, SUM(CASE WHEN ${fin} THEN IT.COSTAMOUNTPOSTED ELSE IT.COSTAMOUNTPHYSICAL END) AS VAL`,
    `FROM INVENTTRANS IT WHERE ${q.co("IT")} AND (IT.STATUSISSUE IN (1, 2) OR IT.STATUSRECEIPT IN (1, 2)) AND (${phys} OR ${fin})`,
    "GROUP BY IT.ITEMID, IT.INVENTDIMID",
    "UNION ALL",
    "SELECT IT.ITEMID, IT.INVENTDIMID, 0, SUM(IST.COSTAMOUNTADJUSTMENT)",
    `FROM INVENTSETTLEMENT IST JOIN INVENTTRANS IT ON IT.RECID = IST.TRANSRECID AND ${q.co("IT")}`,
    `WHERE ${q.co("IST")} AND IST.CANCELLED = 0 AND IST.TRANSDATE <= ${q.day}`,
    "GROUP BY IT.ITEMID, IT.INVENTDIMID",
    ")",
    `SELECT W.ITEM AS ItemId, ${q.cols(names)}, SUM(W.QTY) AS PhysicalInvent, SUM(W.VAL) AS InventValue`,
    `FROM W JOIN INVENTDIM ID ON ID.INVENTDIMID = W.DIMID AND ${q.co("ID")}`,
    `GROUP BY ${["W.ITEM", ...keys].join(", ")}`,
    "HAVING SUM(W.QTY) <> 0 OR SUM(W.VAL) <> 0",
  ]);
}

export function stockTotal(q: Q): string | null {
  if (!q.dated) return q.done([`SELECT COALESCE(SUM(ISU.POSTEDVALUE + ISU.PHYSICALVALUE), 0) AS amount FROM INVENTSUM ISU WHERE ${q.co("ISU")}`]);
  const fin = inRange("IT.DATEFINANCIAL", q.day), phys = inRange("IT.DATEPHYSICAL", q.day), moved = "(IT.STATUSISSUE IN (1, 2) OR IT.STATUSRECEIPT IN (1, 2))";
  return q.done([
    `SELECT COALESCE((SELECT SUM(IT.COSTAMOUNTPOSTED) FROM INVENTTRANS IT WHERE ${q.co("IT")} AND ${moved} AND ${fin}), 0)`,
    `+ COALESCE((SELECT SUM(IT.COSTAMOUNTPHYSICAL) FROM INVENTTRANS IT WHERE ${q.co("IT")} AND ${moved} AND ${phys} AND NOT ${fin}), 0)`,
    `+ COALESCE((SELECT SUM(IST.COSTAMOUNTADJUSTMENT) FROM INVENTSETTLEMENT IST WHERE ${q.co("IST")} AND IST.CANCELLED = 0 AND IST.TRANSDATE <= ${q.day}`,
    `AND IST.TRANSRECID IN (SELECT IT.RECID FROM INVENTTRANS IT WHERE ${q.co("IT")})), 0) AS amount`,
  ]);
}

// ---- bank ----------------------------------------------------------------------------------------------------------------------------------

export function bankBalances(q: Q): string | null {
  // AmountCur is in the currency of the transaction; the balance of the account is in its own currency, which BankTransAmountCur holds.
  const cur = q.first("BT.BANKTRANSAMOUNTCUR", "BT.AMOUNTCUR");
  return q.done([
    `SELECT ${q.cols([["AccountId", "BA.ACCOUNTID"], ["CurrencyCode", "BA.CURRENCYCODE"], ["AmountCur", "X.AC"], ["AmountMST", "X.AM"]])}`,
    `FROM (SELECT BT.ACCOUNTID AS ACC, SUM(${cur}) AS AC, SUM(BT.AMOUNTMST) AS AM FROM BANKACCOUNTTRANS BT WHERE ${q.co("BT")} AND BT.TRANSDATE <= ${q.day} GROUP BY BT.ACCOUNTID) X`,
    `JOIN BANKACCOUNTTABLE BA ON BA.ACCOUNTID = X.ACC AND ${q.co("BA")}`,
    "WHERE X.AC <> 0 OR X.AM <> 0",
  ]);
}
export function bankTotal(q: Q): string | null {
  return q.done([`SELECT COALESCE(SUM(BT.AMOUNTMST), 0) AS amount FROM BANKACCOUNTTRANS BT WHERE ${q.co("BT")} AND BT.TRANSDATE <= ${q.day}`]);
}

// ---- items: the parts both versions kept ---------------------------------------------------------------------------------------------------
// ModuleType of InventTableModule: 0 inventory, 1 purchase, 2 sales. The stop flag is on the default order settings (dimension "AllBlank").

export const itemJoins = (q: Q): string[] => [
  q.join("MI", `LEFT JOIN INVENTTABLEMODULE MI ON MI.ITEMID = I.ITEMID AND MI.MODULETYPE = 0 AND ${q.co("MI")}`),
  q.join("MS", `LEFT JOIN INVENTTABLEMODULE MS ON MS.ITEMID = I.ITEMID AND MS.MODULETYPE = 2 AND ${q.co("MS")}`),
];
export const itemCols = (q: Q): [string, string][] => [
  ["UnitId", "MI.UNITID"], ["SalesPrice", "MS.PRICE"], ["CostPrice", "MI.PRICE"], ["TaxItemGroupId", "MS.TAXITEMGROUPID"], ["NetWeight", "I.NETWEIGHT"],
  ["ItemBarCode", `(SELECT MIN(BC.ITEMBARCODE) FROM INVENTITEMBARCODE BC WHERE BC.ITEMID = I.ITEMID AND ${q.co("BC")})`],
  ["Stopped", `(SELECT MAX(ISS.STOPPED) FROM INVENTITEMSALESSETUP ISS WHERE ISS.ITEMID = I.ITEMID AND ISS.INVENTDIMID = N'AllBlank' AND ${q.co("ISS")})`],
];

/** Blocked (CustVendorBlocked): 0 no, 1 invoice, 2 all. Either block counts: nobody should trade unnoticed with a party the old system held back. */
export const blocked = (alias: string): string => `CASE WHEN ${alias}.BLOCKED <> 0 THEN 1 ELSE 0 END`;
