import type { BridgePack, Metric, ObjectId, ReadContext } from "../contract";
import {
  ALIASES, Q, bankBalances, bankTotal, blocked, codeAndName, debitCredit, itemCols, itemJoins, lit, openInvoices, openTotal, orderLines, orders, paymentTerms,
  schemaSqlFor, stock, stockTotal, type Flavor,
} from "./axShared";

// AX 2009 (and AX 4.0, which has the same tables): names and addresses are on the customer and vendor, the chart of accounts is per company
// (or shared through a virtual company), and dimensions are the columns DIMENSION, DIMENSION2_, DIMENSION3_ of every table that carries them.
// Microsoft publishes no table reference for AX 2009; names here follow the AX 2012 reference where the table did not change. The statements were
// written without an AX 2009 database at hand and have not been run.

export const AX2009_TABLES = [
  "DATAAREA", "VIRTUALDATAAREALIST", "COMPANYINFO", "LEDGERTABLE", "LEDGERTRANS", "LEDGERPERIOD", "DIMENSIONS", "PAYMTERM", "CUSTGROUP", "VENDGROUP", "INVENTITEMGROUP",
  "UNIT", "INVENTLOCATION", "CUSTTABLE", "VENDTABLE", "INVENTTABLE", "INVENTTABLEMODULE", "INVENTITEMBARCODE", "INVENTITEMSALESSETUP", "BANKACCOUNTTABLE", "BANKACCOUNTTRANS",
  "SALESTABLE", "SALESLINE", "PURCHTABLE", "PURCHLINE", "INVENTDIM", "CUSTTRANSOPEN", "CUSTTRANS", "CUSTSETTLEMENT", "VENDTRANSOPEN", "VENDTRANS", "VENDSETTLEMENT",
  "INVENTSUM", "INVENTTRANS", "INVENTSETTLEMENT",
] as const;

/** SysDimension: 0 department, 1 cost centre, 2 purpose. A dimension a partner added has no name in the database. */
const dimName = (i: number): string => ["Department", "CostCenter", "Purpose"][i] ?? `Dimension${i + 1}`;
const dimColumn = (i: number): string => (i === 0 ? "DIMENSION" : `DIMENSION${i + 1}_`);
/** The dimension columns a table really has: the three standard ones, and up to ten when the schema shows more. */
function dimColumns(q: Q, alias: string): { col: string; name: string }[] {
  const t = ALIASES[alias], out: { col: string; name: string }[] = [];
  for (let i = 0; i < 10; i++) if (i < 3 ? q.has(t, dimColumn(i)) : q.strict(t, dimColumn(i))) out.push({ col: `${alias}.${dimColumn(i)}`, name: dimName(i) });
  return out;
}
function dims(q: Q, alias: string): string {
  const parts = dimColumns(q, alias).map((d) => `CASE WHEN ${d.col} <> N'' THEN NCHAR(59) + ${lit(`${d.name}=`)} + ${d.col} ELSE N'' END`);
  // STUFF takes the leading separator away, and gives NULL for a row without dimensions.
  return parts.length ? `STUFF(${parts.join(" + ")}, 1, 1, N'')` : "NULL";
}
const flavor: Flavor = {
  dims,
  dimsIn: (q, alias) => { const d = dims(q, alias); return d === "NULL" ? "NULL" : `MAX(${d})`; },
  dimsOut: (_q, ref) => ref,
  dimCol: "Dimension",
  purchLine: "LineNum",
};

const party = (group: string): Record<string, string | null> => ({
  number: "AccountNum", name: "Name", group, currency: "Currency", payment_terms: "PaymTermId", tax_group: "TaxGroup", tax_number: "VATNum", address: "Street", city: "City",
  postcode: "ZipCode", country: "CountryRegionId", phone: "Phone", email: "Email", blocked: "Blocked", dimensions: "Dimension",
});
const head = (number: string, who: string, ref: string): Record<string, string | null> => ({
  number, party: who, order_date: "CreatedDateTime", delivery_date: "DeliveryDate", reference: ref, currency: "CurrencyCode", payment_terms: "Payment",
  warehouse: "InventLocationId", dimensions: "Dimension",
});
const line = (order: string, qty: string, unit: string, price: string): Record<string, string | null> => ({
  order, line: "LineNum", item: "ItemId", description: "Name", quantity: qty, unit, price, discount_pct: "LinePercent", warehouse: "InventLocationId",
  tax_group: "TaxItemGroup", dimensions: "Dimension",
});
const invoice: Record<string, string | null> = {
  number: "Invoice", party: "AccountNum", date: "TransDate", due_date: "DueDate", description: "Txt", currency: "CurrencyCode", amount: "AmountCur", amount_lcy: "AmountMST",
  dimensions: "Dimension",
};

const COLUMNS: Record<ObjectId, Record<string, string | null>> = {
  main_accounts: { number: "AccountNum", name: "AccountName", type: "AccountPlType", blocked: "Closed" },
  dimension_values: { dimension: "DimensionCode", value: "Num", name: "Description" },
  payment_terms: { code: "PaymTermId", name: "Description", days: "NumOfDays", months: "NumOfMonths", end_of_month: "PaymMethod" },
  customer_groups: { code: "CustGroup", name: "Name" },
  vendor_groups: { code: "VendGroup", name: "Name" },
  item_groups: { code: "ItemGroupId", name: "Name" },
  units: { code: "UnitId", name: "Txt" },
  warehouses: { code: "InventLocationId", name: "Name", site: "InventSiteId" },
  customers: { ...party("CustGroup"), credit_limit: "CreditMax" },
  vendors: party("VendGroup"),
  items: {
    number: "ItemId", name: "ItemName", group: "ItemGroupId", type: "ItemType", unit: "UnitId", sales_price: "SalesPrice", cost_price: "CostPrice", tax_group: "TaxItemGroupId",
    net_weight: "NetWeight", barcode: "ItemBarCode", blocked: "Stopped",
  },
  bank_accounts: { code: "AccountID", name: "Name", bank_number: "AccountNum", iban: "IBAN", swift: "SWIFTNo", currency: "CurrencyCode", account: "LedgerAccount" },
  sales_orders: head("SalesId", "CustAccount", "CustomerRef"),
  sales_order_lines: line("SalesId", "RemainSalesPhysical", "SalesUnit", "SalesPrice"),
  purchase_orders: head("PurchId", "OrderAccount", "VendorRef"),
  purchase_order_lines: line("PurchId", "RemainPurchPhysical", "PurchUnit", "PurchPrice"),
  customer_invoices: invoice,
  vendor_invoices: invoice,
  ledger_balances: { account: "AccountNum", dimensions: "Dimension", debit: "DebitMST", credit: "CreditMST" },
  stock_on_hand: { item: "ItemId", warehouse: "InventLocationId", location: "wMSLocationId", batch: "inventBatchId", quantity: "PhysicalInvent", value: "InventValue" },
  bank_balances: { bank: "AccountId", currency: "CurrencyCode", amount: "AmountCur", amount_lcy: "AmountMST" },
  ledger_history: { period: "Period", account: "AccountNum", dimensions: "Dimension", debit: "DebitMST", credit: "CreditMST" },
};

// AccountPlType (LedgerAccountType): 0 profit and loss, 1 revenue, 2 cost, 3 balance, 4 asset, 5 liability, 6 header, 7 empty header, 8 page header, 9 total.
// The common model has no plain "profit and loss": it becomes expense, the larger group.
const ACCOUNT_TYPE = "CASE WHEN LA.ACCOUNTPLTYPE = 1 THEN N'revenue' WHEN LA.ACCOUNTPLTYPE IN (0, 2) THEN N'expense' WHEN LA.ACCOUNTPLTYPE IN (3, 4, 5) THEN N'balance_sheet' "
  + "WHEN LA.ACCOUNTPLTYPE IN (6, 7, 8) THEN N'heading' ELSE N'total' END";
const IS_PL = "IN (0, 1, 2)";

function partySql(q: Q, a: "C" | "V"): string | null {
  return q.done([
    `SELECT ${q.cols([
      ["AccountNum", `${a}.ACCOUNTNUM`], ["Name", `${a}.NAME`], [a === "C" ? "CustGroup" : "VendGroup", `${a}.${a === "C" ? "CUSTGROUP" : "VENDGROUP"}`],
      ["Currency", `${a}.CURRENCY`], ["PaymTermId", `${a}.PAYMTERMID`], ["TaxGroup", `${a}.TAXGROUP`], ["VATNum", `${a}.VATNUM`], ["Street", `${a}.STREET`], ["City", `${a}.CITY`],
      ["ZipCode", `${a}.ZIPCODE`], ["CountryRegionId", q.first(`${a}.COUNTRYREGIONID`, `${a}.COUNTRY`)], ["Phone", `${a}.PHONE`], ["Email", `${a}.EMAIL`],
      ...(a === "C" ? [["CreditMax", "C.CREDITMAX"] as [string, string]] : []),
      ["Blocked", blocked(a)], ["Dimension", dims(q, a)],
    ])}`,
    `FROM ${ALIASES[a]} ${a} WHERE ${q.co(a)}`,
  ]);
}

// ---- ledger --------------------------------------------------------------------------------------------------------------------------------
// PeriodCode: 0 opening, 1 normal, 2 closing. OperationsTax (posting layer): 0 current; the operations and tax layers are not the books.
// A balance-sheet account is summed from the last opening transactions up to the day: the opening carries everything before it, so earlier years
// are not counted twice, and a year that was never closed is still included. A profit-and-loss account is summed from the first day of the
// financial year the day lies in. When the year before was not closed in AX, its result is in neither, and debit and credit differ by it.

function ledgerFrame(q: Q): { p: string; layer: string } {
  const yearStart = `DATEADD(year, DATEDIFF(year, 0, ${q.day}), 0)`;
  const ys = q.ok("LP.PERIODSTART LP.PERIODCODE") && q.table("LEDGERPERIOD")
    ? `COALESCE((SELECT MAX(LP.PERIODSTART) FROM LEDGERPERIOD LP WHERE ${q.co("LP")} AND LP.PERIODCODE = 0 AND LP.PERIODSTART <= ${q.day}), ${yearStart})` : yearStart;
  const s0 = `COALESCE((SELECT MAX(LT0.TRANSDATE) FROM LEDGERTRANS LT0 WHERE ${q.co("LT0")} AND LT0.PERIODCODE = 0 AND LT0.TRANSDATE <= ${q.day}), CONVERT(datetime, '19000101', 112))`;
  return { p: `P AS (SELECT ${ys} AS YS, ${s0} AS S0)`, layer: q.ok("LT.OPERATIONSTAX") ? " AND LT.OPERATIONSTAX = 0" : "" };
}

function ledgerBalances(q: Q): string | null {
  const { p, layer } = ledgerFrame(q), d = dims(q, "LT");
  return q.done([
    `WITH ${p}, B AS (`,
    `SELECT LT.ACCOUNTNUM AS ACC, ${d} AS DIMS, SUM(LT.AMOUNTMST) AS NET`,
    "FROM LEDGERTRANS LT",
    `JOIN LEDGERTABLE LA ON LA.ACCOUNTNUM = LT.ACCOUNTNUM AND ${q.co("LA")}`,
    "CROSS JOIN P",
    `WHERE ${q.co("LT")} AND LT.TRANSDATE <= ${q.day}${layer} AND LT.TRANSDATE >= CASE WHEN LA.ACCOUNTPLTYPE ${IS_PL} THEN P.YS ELSE P.S0 END`,
    `GROUP BY ${["LT.ACCOUNTNUM", ...q.list(d)].join(", ")}`,
    ")",
    `SELECT B.ACC AS AccountNum, B.DIMS AS Dimension, ${debitCredit.debit("B.NET")} AS DebitMST, ${debitCredit.credit("B.NET")} AS CreditMST`,
    "FROM B WHERE B.NET <> 0",
  ]);
}

/** Written apart from the rows on purpose: no join to the chart of accounts and no dimension text, the same grain (account and dimension columns). */
function ledgerTotal(q: Q, side: "debit" | "credit"): string | null {
  const { p, layer } = ledgerFrame(q);
  const keys = ["LT.ACCOUNTNUM", ...dimColumns(q, "LT").map((x) => x.col)].join(", ");
  const pl = `(SELECT LA2.ACCOUNTNUM FROM LEDGERTABLE LA2 WHERE ${q.co("LA2")} AND LA2.ACCOUNTPLTYPE ${IS_PL})`;
  const branch = (inPl: boolean): string =>
    `SELECT SUM(LT.AMOUNTMST) AS NET FROM LEDGERTRANS LT CROSS JOIN P WHERE ${q.co("LT")} AND LT.TRANSDATE <= ${q.day}${layer} `
    + `AND LT.ACCOUNTNUM ${inPl ? "IN" : "NOT IN"} ${pl} AND LT.TRANSDATE >= ${inPl ? "P.YS" : "P.S0"} GROUP BY ${keys}`;
  return q.done([
    `WITH ${p}`,
    `SELECT COALESCE(SUM(${side === "debit" ? debitCredit.debit("G.NET") : debitCredit.credit("G.NET")}), 0) AS amount`,
    `FROM (${branch(true)}`,
    "UNION ALL",
    `${branch(false)}) G`,
  ]);
}

/** Net movement per month. Opening transactions are left out: they repeat the years before. */
function ledgerHistory(q: Q): string | null {
  const d = dims(q, "LT"), month = "DATEADD(month, DATEDIFF(month, 0, LT.TRANSDATE), 0)", net = "SUM(LT.AMOUNTMST)";
  return q.done([
    `SELECT ${month} AS Period, LT.ACCOUNTNUM AS AccountNum, ${d} AS Dimension, ${debitCredit.debit(net)} AS DebitMST, ${debitCredit.credit(net)} AS CreditMST`,
    "FROM LEDGERTRANS LT",
    `WHERE ${q.co("LT")} AND LT.TRANSDATE <= ${q.day}${q.ok("LT.OPERATIONSTAX") ? " AND LT.OPERATIONSTAX = 0" : ""} AND LT.PERIODCODE <> 0`,
    `GROUP BY ${[month, "LT.ACCOUNTNUM", ...q.list(d)].join(", ")}`,
    `HAVING ${net} <> 0`,
  ]);
}

function sql(object: ObjectId, ctx: ReadContext): string | null {
  const q = new Q(ctx);
  switch (object) {
    case "main_accounts":
      return q.done([
        // UNVERIFIED: Closed is the field of the "Locked in journal" / closed account in AX 2009.
        `SELECT ${q.cols([["AccountNum", "LA.ACCOUNTNUM"], ["AccountName", "LA.ACCOUNTNAME"], ["AccountPlType", ACCOUNT_TYPE], ["Closed", "LA.CLOSED"]])}`,
        `FROM LEDGERTABLE LA WHERE ${q.co("LA")}`,
      ]);
    case "dimension_values":
      return q.done([
        "SELECT CASE DM.DIMENSIONCODE WHEN 0 THEN N'Department' WHEN 1 THEN N'CostCenter' WHEN 2 THEN N'Purpose' ELSE N'Dimension' + CAST(DM.DIMENSIONCODE + 1 AS nvarchar(10)) END AS DimensionCode,",
        q.cols([["Num", "DM.NUM"], ["Description", "DM.DESCRIPTION"]]),
        `FROM DIMENSIONS DM WHERE ${q.co("DM")}`,
      ]);
    case "payment_terms": return paymentTerms(q);
    case "customer_groups": return codeAndName(q, "CG", "CUSTGROUP", "CustGroup");
    case "vendor_groups": return codeAndName(q, "VG", "VENDGROUP", "VendGroup");
    case "item_groups": return codeAndName(q, "IG", "ITEMGROUPID", "ItemGroupId");
    case "units": return q.done([`SELECT ${q.cols([["UnitId", "UN.UNITID"], ["Txt", "UN.TXT"]])}`, `FROM UNIT UN WHERE ${q.co("UN")}`]);
    case "warehouses": return codeAndName(q, "WH", "INVENTLOCATIONID", "InventLocationId", [["InventSiteId", "WH.INVENTSITEID"]]);
    case "customers": return partySql(q, "C");
    case "vendors": return partySql(q, "V");
    case "items": {
      const joins = itemJoins(q);
      return q.done([
        // ItemType: 0 item, 1 bill of materials, 2 service.
        `SELECT ${q.cols([["ItemId", "I.ITEMID"], ["ItemName", "I.ITEMNAME"], ["ItemGroupId", "I.ITEMGROUPID"],
          ["ItemType", "CASE WHEN I.ITEMTYPE = 2 THEN N'service' ELSE N'stock' END"], ...itemCols(q)])}`,
        "FROM INVENTTABLE I", ...joins, `WHERE ${q.co("I")}`,
      ]);
    }
    case "bank_accounts":
      return q.done([
        `SELECT ${q.cols([["AccountID", "BA.ACCOUNTID"], ["Name", "BA.NAME"], ["AccountNum", "BA.ACCOUNTNUM"], ["IBAN", "BA.IBAN"], ["SWIFTNo", "BA.SWIFTNO"],
          ["CurrencyCode", "BA.CURRENCYCODE"], ["LedgerAccount", "BA.LEDGERACCOUNT"]])}`,
        `FROM BANKACCOUNTTABLE BA WHERE ${q.co("BA")}`,
      ]);
    case "sales_orders": return orders(q, flavor, "sales");
    case "sales_order_lines": return orderLines(q, flavor, "sales");
    case "purchase_orders": return orders(q, flavor, "purch");
    case "purchase_order_lines": return orderLines(q, flavor, "purch");
    case "customer_invoices": return openInvoices(q, flavor, "customers");
    case "vendor_invoices": return openInvoices(q, flavor, "vendors");
    case "ledger_balances": return ledgerBalances(q);
    case "stock_on_hand": return stock(q);
    case "bank_balances": return bankBalances(q);
    case "ledger_history": return ledgerHistory(q);
  }
}

function totalSql(metric: Metric, ctx: ReadContext): string | null {
  const q = new Q(ctx);
  switch (metric) {
    case "debit": return ledgerTotal(q, "debit");
    case "credit": return ledgerTotal(q, "credit");
    case "customers": return openTotal(q, "customers");
    case "vendors": return openTotal(q, "vendors");
    case "stock": return stockTotal(q);
    case "bank": return bankTotal(q);
  }
}

export const ax2009: BridgePack = {
  id: "ax2009",
  // The company currency is on the company information of each company.
  companiesSql: "SELECT DA0.ID AS code, DA0.NAME AS name, (SELECT MAX(CI0.CURRENCYCODE) FROM COMPANYINFO CI0 WHERE CI0.DATAAREAID = DA0.ID) AS currency "
    + "FROM DATAAREA DA0 WHERE DA0.ISVIRTUAL = 0 ORDER BY DA0.ID",
  schemaSql: schemaSqlFor(AX2009_TABLES),
  columns: (object) => ({ ...COLUMNS[object] }),
  sql,
  totalSql,
};
