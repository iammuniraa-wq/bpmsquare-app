import type { BridgePack, Metric, ObjectId, ReadContext } from "../contract";
import {
  ALIASES, Q, bankBalances, bankTotal, blocked, codeAndName, debitCredit, itemCols, itemJoins, openInvoices, openTotal, orderLines, orders, paymentTerms, schemaSqlFor,
  stock, stockTotal, type Flavor,
} from "./axShared";

// AX 2012 (RTM, R2, R3). What changed against AX 2009: names, addresses, phones and e-mails are in the global address book; the chart of accounts
// (MAINACCOUNT) is shared and a company's LEDGER points to it; the ledger is GENERALJOURNALENTRY / GENERALJOURNALACCOUNTENTRY; dimensions are
// record ids of value sets (master data, documents) and value combinations (ledger); an item is a product (ECORESPRODUCT) released to a company;
// R2 and later add a PARTITION column to every table. Labels of enums are in the model database, which is not read: enums are translated here.
// Names were checked against the AX 2012 table reference on Microsoft Learn where marked in the report; the statements have not been run.

export const AX2012_TABLES = [
  "DATAAREA", "VIRTUALDATAAREALIST", "LEDGER", "DIRPARTYTABLE", "MAINACCOUNT", "GENERALJOURNALENTRY", "GENERALJOURNALACCOUNTENTRY", "FISCALCALENDARYEAR", "FISCALCALENDARPERIOD",
  "DIMENSIONATTRIBUTE", "DIMENSIONATTRIBUTEVALUE", "DIMENSIONATTRIBUTEVALUESETITEM", "DIMENSIONATTRIBUTEVALUECOMBINATION", "DIMENSIONATTRIBUTELEVELVALUEVIEW",
  "DIMENSIONATTRIBUTELEVELVALUE", "DIMENSIONFINANCIALTAG", "DIMENSIONATTRIBUTEDIRCATEGORY", "PAYMTERM", "CUSTGROUP", "VENDGROUP", "INVENTITEMGROUP", "INVENTITEMGROUPITEM",
  "UNITOFMEASURE", "UNITOFMEASURETRANSLATION", "INVENTLOCATION", "CUSTTABLE", "VENDTABLE", "LOGISTICSPOSTALADDRESS", "LOGISTICSELECTRONICADDRESS", "INVENTTABLE",
  "ECORESPRODUCT", "ECORESPRODUCTTRANSLATION", "INVENTTABLEMODULE", "INVENTITEMBARCODE", "INVENTITEMSALESSETUP", "BANKACCOUNTTABLE", "BANKACCOUNTTRANS",
  "SALESTABLE", "SALESLINE", "PURCHTABLE", "PURCHLINE", "INVENTDIM", "CUSTTRANSOPEN", "CUSTTRANS", "CUSTSETTLEMENT", "VENDTRANSOPEN", "VENDTRANS", "VENDSETTLEMENT",
  "INVENTSUM", "INVENTTRANS", "INVENTSETTLEMENT",
] as const;

// FOR XML PATH is the only way to join rows into one text on SQL Server 2005 to 2016; TYPE and value() keep & and < as they are.
const joined = (select: string): string => `CAST(STUFF((${select} FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 1, N'') AS nvarchar(1000))`;

// UNVERIFIED: the dimension attribute of the main account is named 'MainAccount' in every installation.
const NOT_ACCOUNT = "DA.NAME <> N'MainAccount'";

/** Default dimensions of master data and documents: a value set. A set has no order, so the names are sorted. */
const setDims = (ref: string): string => joined(
  "SELECT NCHAR(59) + DA.NAME + N'=' + SI.DISPLAYVALUE FROM DIMENSIONATTRIBUTEVALUESETITEM SI JOIN DIMENSIONATTRIBUTEVALUE DV ON DV.RECID = SI.DIMENSIONATTRIBUTEVALUE "
  + `JOIN DIMENSIONATTRIBUTE DA ON DA.RECID = DV.DIMENSIONATTRIBUTE WHERE SI.DIMENSIONATTRIBUTEVALUESET = ${ref} ORDER BY DA.NAME`);
/** Dimensions of a ledger account: the segments of the combination after the main account, in the order of the account structure. */
const ledgerDims = (ref: string): string => joined(
  "SELECT NCHAR(59) + DA.NAME + N'=' + LV.DISPLAYVALUE FROM DIMENSIONATTRIBUTELEVELVALUEVIEW LV JOIN DIMENSIONATTRIBUTE DA ON DA.RECID = LV.DIMENSIONATTRIBUTE "
  + `WHERE LV.VALUECOMBINATIONRECID = ${ref} AND ${NOT_ACCOUNT} AND LV.DISPLAYVALUE <> N'' ORDER BY LV.GROUPORDINAL, LV.VALUEORDINAL`);

const flavor: Flavor = {
  dims: (q, alias) => (q.ok(`${alias}.DEFAULTDIMENSION`) ? setDims(`${alias}.DEFAULTDIMENSION`) : "NULL"),
  dimsIn: (q, alias) => q.e(`MAX(${alias}.DEFAULTDIMENSION)`),
  dimsOut: (_q, ref) => setDims(ref),
  dimCol: "DefaultDimension",
  purchLine: "LineNumber",
};

const party = (group: string): Record<string, string | null> => ({
  number: "AccountNum", name: "Name", group, currency: "Currency", payment_terms: "PaymTermId", tax_group: "TaxGroup", tax_number: "VATNum", address: "Street", city: "City",
  postcode: "ZipCode", country: "CountryRegionId", phone: "Phone", email: "Email", blocked: "Blocked", dimensions: "DefaultDimension",
});
const head = (number: string, who: string, ref: string): Record<string, string | null> => ({
  number, party: who, order_date: "CreatedDateTime", delivery_date: "DeliveryDate", reference: ref, currency: "CurrencyCode", payment_terms: "Payment",
  warehouse: "InventLocationId", dimensions: "DefaultDimension",
});
const line = (order: string, lineNo: string, qty: string, unit: string, price: string): Record<string, string | null> => ({
  order, line: lineNo, item: "ItemId", description: "Name", quantity: qty, unit, price, discount_pct: "LinePercent", warehouse: "InventLocationId",
  tax_group: "TaxItemGroup", dimensions: "DefaultDimension",
});
const invoice: Record<string, string | null> = {
  number: "Invoice", party: "AccountNum", date: "TransDate", due_date: "DueDate", description: "Txt", currency: "CurrencyCode", amount: "AmountCur", amount_lcy: "AmountMST",
  dimensions: "DefaultDimension",
};

const COLUMNS: Record<ObjectId, Record<string, string | null>> = {
  main_accounts: { number: "MainAccountId", name: "Name", type: "Type", blocked: "IsSuspended" },
  dimension_values: { dimension: "DimensionAttribute", value: "DisplayValue", name: "Description" },
  payment_terms: { code: "PaymTermId", name: "Description", days: "NumOfDays", months: "NumOfMonths", end_of_month: "PaymMethod" },
  customer_groups: { code: "CustGroup", name: "Name" },
  vendor_groups: { code: "VendGroup", name: "Name" },
  item_groups: { code: "ItemGroupId", name: "Name" },
  units: { code: "Symbol", name: "Description" },
  warehouses: { code: "InventLocationId", name: "Name", site: "InventSiteId" },
  customers: { ...party("CustGroup"), credit_limit: "CreditMax" },
  vendors: party("VendGroup"),
  items: {
    number: "ItemId", name: "Name", group: "ItemGroupId", type: "ItemType", unit: "UnitId", sales_price: "SalesPrice", cost_price: "CostPrice", tax_group: "TaxItemGroupId",
    net_weight: "NetWeight", barcode: "ItemBarCode", blocked: "Stopped",
  },
  bank_accounts: { code: "AccountID", name: "Name", bank_number: "AccountNum", iban: "IBAN", swift: "SWIFTNo", currency: "CurrencyCode", account: "LedgerDimension" },
  sales_orders: head("SalesId", "CustAccount", "CustomerRef"),
  sales_order_lines: line("SalesId", "LineNum", "RemainSalesPhysical", "SalesUnit", "SalesPrice"),
  purchase_orders: head("PurchId", "OrderAccount", "VendorRef"),
  purchase_order_lines: line("PurchId", "LineNumber", "RemainPurchPhysical", "PurchUnit", "PurchPrice"),
  customer_invoices: invoice,
  vendor_invoices: invoice,
  ledger_balances: { account: "MainAccountId", dimensions: "LedgerDimension", debit: "Debit", credit: "Credit" },
  stock_on_hand: { item: "ItemId", warehouse: "InventLocationId", location: "wMSLocationId", batch: "inventBatchId", quantity: "PhysicalInvent", value: "InventValue" },
  bank_balances: { bank: "AccountId", currency: "CurrencyCode", amount: "AmountCur", amount_lcy: "AmountMST" },
  ledger_history: { period: "Period", account: "MainAccountId", dimensions: "LedgerDimension", debit: "Debit", credit: "Credit" },
};

// Type (DimensionLedgerAccountType): 0 profit and loss, 1 revenue, 2 expense, 3 balance sheet, 4 asset, 5 liability, 6 equity; the rest are totals and
// reporting accounts, which take no postings. UNVERIFIED: the numbers above 6 (Microsoft's page and installed systems disagree), so they are not told apart.
const ACCOUNT_TYPE = "CASE WHEN MA.TYPE = 1 THEN N'revenue' WHEN MA.TYPE IN (0, 2) THEN N'expense' WHEN MA.TYPE IN (3, 4, 5, 6) THEN N'balance_sheet' ELSE N'total' END";
const IS_PL = "IN (0, 1, 2)";

/** The ledger of the company: FROM and WHERE. A company is a party; its code is in DATAAREA of the party (the ledger's name holds it too). */
function ledgerOf(q: Q): string {
  return q.ok("CI.DATAAREA")
    ? `FROM LEDGER LG JOIN DIRPARTYTABLE CI ON CI.RECID = LG.PRIMARYFORLEGALENTITY WHERE CI.DATAAREA IN (${q.codes})${q.part("LG")}`
    : `FROM LEDGER LG WHERE LG.NAME IN (${q.codes})${q.part("LG")}`;
}

function partySql(q: Q, a: "C" | "V"): string | null {
  const joins = [
    q.join("DP", `LEFT JOIN DIRPARTYTABLE DP ON DP.RECID = ${a}.PARTY`),
    // An address has valid-time rows: the one that is valid now.
    q.join("PA", "OUTER APPLY (SELECT TOP 1 A1.* FROM LOGISTICSPOSTALADDRESS A1 WHERE A1.LOCATION = DP.PRIMARYADDRESSLOCATION "
      + "AND A1.VALIDFROM <= GETUTCDATE() AND A1.VALIDTO >= GETUTCDATE() ORDER BY A1.VALIDFROM DESC) PA"),
    q.join("PH", "LEFT JOIN LOGISTICSELECTRONICADDRESS PH ON PH.RECID = DP.PRIMARYCONTACTPHONE"),
    q.join("EM", "LEFT JOIN LOGISTICSELECTRONICADDRESS EM ON EM.RECID = DP.PRIMARYCONTACTEMAIL"),
  ];
  return q.done([
    `SELECT ${q.cols([
      ["AccountNum", `${a}.ACCOUNTNUM`], ["Name", "DP.NAME"], [a === "C" ? "CustGroup" : "VendGroup", `${a}.${a === "C" ? "CUSTGROUP" : "VENDGROUP"}`],
      ["Currency", `${a}.CURRENCY`], ["PaymTermId", `${a}.PAYMTERMID`], ["TaxGroup", `${a}.TAXGROUP`], ["VATNum", `${a}.VATNUM`], ["Street", "PA.STREET"], ["City", "PA.CITY"],
      ["ZipCode", "PA.ZIPCODE"], ["CountryRegionId", "PA.COUNTRYREGIONID"], ["Phone", "PH.LOCATOR"], ["Email", "EM.LOCATOR"],
      ...(a === "C" ? [["CreditMax", "C.CREDITMAX"] as [string, string]] : []),
      ["Blocked", blocked(a)], ["DefaultDimension", flavor.dims(q, a)],
    ])}`,
    `FROM ${ALIASES[a]} ${a}`, ...joins, `WHERE ${q.co(a)}`,
  ]);
}

function items(q: Q): string | null {
  // The name of a product is kept per language: the company's language when there is a text in it, else the first one.
  const language = q.first("(SELECT MAX(CI.LANGUAGEID) FROM DIRPARTYTABLE CI WHERE CI.DATAAREA IN (" + q.codes + "))", "N'en-us'");
  const joins = [
    q.join("EP", "LEFT JOIN ECORESPRODUCT EP ON EP.RECID = I.PRODUCT"),
    q.join("TR", `OUTER APPLY (SELECT TOP 1 T1.* FROM ECORESPRODUCTTRANSLATION T1 WHERE T1.PRODUCT = I.PRODUCT ORDER BY CASE WHEN T1.LANGUAGEID = ${language} THEN 0 ELSE 1 END, T1.LANGUAGEID) TR`),
    ...itemJoins(q),
  ];
  const names = q.list("NULLIF(TR.NAME, N'')", "EP.DISPLAYPRODUCTNUMBER", "I.NAMEALIAS");
  const group = `(SELECT MAX(IGI.ITEMGROUPID) FROM INVENTITEMGROUPITEM IGI WHERE IGI.ITEMID = I.ITEMID AND IGI.ITEMDATAAREAID IN (${q.codes}))`;
  // ItemType: 0 item, 2 service (1, bill of materials, is no longer used). ProductType of the product: 1 item, 2 service.
  const service = q.list("I.ITEMTYPE = 2", "EP.PRODUCTTYPE = 2");
  return q.done([
    `SELECT ${q.cols([
      ["ItemId", "I.ITEMID"], ["Name", names.length ? `COALESCE(${[...names, "I.ITEMID"].join(", ")})` : "I.ITEMID"], ["ItemGroupId", q.first(group, "I.ITEMGROUPID")],
      ["ItemType", service.length ? `CASE WHEN ${service.join(" OR ")} THEN N'service' ELSE N'stock' END` : "NULL"], ...itemCols(q),
    ])}`,
    "FROM INVENTTABLE I", ...joins, `WHERE ${q.co("I")}`,
  ]);
}

/** Every value used in a default dimension or a ledger account, and every value of a custom list. Shared by all companies. */
function dimensionValues(q: Q): string | null {
  const branches = [
    "SELECT DV.DIMENSIONATTRIBUTE AS ATTR, SI.DISPLAYVALUE AS VAL, CAST(NULL AS nvarchar(100)) AS TXT "
      + "FROM DIMENSIONATTRIBUTEVALUESETITEM SI JOIN DIMENSIONATTRIBUTEVALUE DV ON DV.RECID = SI.DIMENSIONATTRIBUTEVALUE",
    "SELECT DV.DIMENSIONATTRIBUTE, LVT.DISPLAYVALUE, CAST(NULL AS nvarchar(100)) FROM DIMENSIONATTRIBUTELEVELVALUE LVT JOIN DIMENSIONATTRIBUTEVALUE DV ON DV.RECID = LVT.DIMENSIONATTRIBUTEVALUE",
    // A custom list keeps its values and their names as financial tags.
    "SELECT DC.DIMENSIONATTRIBUTE, FT.VALUE, CAST(FT.DESCRIPTION AS nvarchar(100)) FROM DIMENSIONFINANCIALTAG FT JOIN DIMENSIONATTRIBUTEDIRCATEGORY DC ON DC.DIRCATEGORY = FT.FINANCIALTAGCATEGORY",
  ].filter((b) => q.ok(b));
  if (!branches.length) return null;
  return q.done([
    `WITH U AS (${branches.join("\nUNION ALL\n")})`,
    "SELECT DA.NAME AS DimensionAttribute, U.VAL AS DisplayValue, MAX(U.TXT) AS Description",
    `FROM U JOIN DIMENSIONATTRIBUTE DA ON DA.RECID = U.ATTR WHERE ${NOT_ACCOUNT} AND U.VAL <> N''`,
    "GROUP BY DA.NAME, U.VAL",
  ]);
}

// ---- ledger --------------------------------------------------------------------------------------------------------------------------------
// PostingLayer 0 = current (the books). Type of a fiscal period: 0 opening, 1 operating, 2 closing.
// Same rule as AX 2009: a balance-sheet account from the last opening transactions up to the day, a profit-and-loss account from the first day of
// the financial year the day lies in. When the year before was not closed, its result is in neither, and debit and credit differ by it.

function frame(q: Q): string {
  const yearStart = `DATEADD(year, DATEDIFF(year, 0, ${q.day}), 0)`;
  const ys = `COALESCE((SELECT MAX(FY.STARTDATE) FROM FISCALCALENDARYEAR FY WHERE FY.FISCALCALENDAR = LG.FISCALCALENDAR AND FY.STARTDATE <= ${q.day}), ${yearStart})`;
  const s0 = "COALESCE((SELECT MAX(GJ0.ACCOUNTINGDATE) FROM GENERALJOURNALENTRY GJ0 JOIN FISCALCALENDARPERIOD FP ON FP.RECID = GJ0.FISCALCALENDARPERIOD "
    + `WHERE GJ0.LEDGER = LG.RECID AND FP.TYPE = 0 AND GJ0.ACCOUNTINGDATE <= ${q.day}), CONVERT(datetime, '19000101', 112))`;
  return `P AS (SELECT LG.RECID AS LEDGER, ${q.ok(ys) ? ys : yearStart} AS YS, ${s0} AS S0 ${ledgerOf(q)})`;
}
const ENTRIES = "FROM GENERALJOURNALACCOUNTENTRY GE\nJOIN GENERALJOURNALENTRY GJ ON GJ.RECID = GE.GENERALJOURNALENTRY\nJOIN P ON P.LEDGER = GJ.LEDGER";
const ACCOUNT = "JOIN DIMENSIONATTRIBUTEVALUECOMBINATION VC ON VC.RECID = GE.LEDGERDIMENSION\nJOIN MAINACCOUNT MA ON MA.RECID = VC.MAINACCOUNT";
const inWindow = (q: Q): string => `WHERE GJ.POSTINGLAYER = 0 AND GJ.ACCOUNTINGDATE <= ${q.day} AND GJ.ACCOUNTINGDATE >= CASE WHEN MA.TYPE ${IS_PL} THEN P.YS ELSE P.S0 END`;

function ledgerBalances(q: Q): string | null {
  const net = "SUM(B.NET)";
  return q.done([
    // First the net per value combination (few rows), then its account and dimension text, then one row per account and text.
    `WITH ${frame(q)}, N AS (`,
    "SELECT GE.LEDGERDIMENSION AS LD, SUM(GE.ACCOUNTINGCURRENCYAMOUNT) AS NET",
    ENTRIES, ACCOUNT, inWindow(q),
    "GROUP BY GE.LEDGERDIMENSION",
    "), B AS (",
    `SELECT MA.MAINACCOUNTID AS ACC, ${ledgerDims("N.LD")} AS DIMS, N.NET`,
    "FROM N JOIN DIMENSIONATTRIBUTEVALUECOMBINATION VC ON VC.RECID = N.LD JOIN MAINACCOUNT MA ON MA.RECID = VC.MAINACCOUNT",
    ")",
    `SELECT B.ACC AS MainAccountId, B.DIMS AS LedgerDimension, ${debitCredit.debit(net)} AS Debit, ${debitCredit.credit(net)} AS Credit`,
    `FROM B GROUP BY B.ACC, B.DIMS HAVING ${net} <> 0`,
  ]);
}

/** Written apart from the rows: grouped by the account text AX itself keeps on the combination ("110180-OU_1-..."), no dimension tables read.
 *  Two combinations with the same account and values under different account structures are one row but two groups here; rare, and only seen when
 *  their balances have opposite signs. */
function ledgerTotal(q: Q, side: "debit" | "credit"): string | null {
  return q.done([
    `WITH ${frame(q)}`,
    `SELECT COALESCE(SUM(${side === "debit" ? debitCredit.debit("G.NET") : debitCredit.credit("G.NET")}), 0) AS amount`,
    "FROM (SELECT SUM(GE.ACCOUNTINGCURRENCYAMOUNT) AS NET",
    ENTRIES, ACCOUNT, inWindow(q),
    "GROUP BY VC.DISPLAYVALUE) G",
  ]);
}

/** Net movement per month. Opening entries are left out: they repeat the years before. */
function ledgerHistory(q: Q): string | null {
  const net = "SUM(B.NET)";
  const opening = q.join("FP", "LEFT JOIN FISCALCALENDARPERIOD FP ON FP.RECID = GJ.FISCALCALENDARPERIOD");
  return q.done([
    `WITH P AS (SELECT LG.RECID AS LEDGER ${ledgerOf(q)}), N AS (`,
    "SELECT DATEADD(month, DATEDIFF(month, 0, GJ.ACCOUNTINGDATE), 0) AS PERIOD, GE.LEDGERDIMENSION AS LD, SUM(GE.ACCOUNTINGCURRENCYAMOUNT) AS NET",
    ENTRIES, opening,
    `WHERE GJ.POSTINGLAYER = 0 AND GJ.ACCOUNTINGDATE <= ${q.day}${opening ? " AND (FP.TYPE IS NULL OR FP.TYPE <> 0)" : ""}`,
    "GROUP BY DATEADD(month, DATEDIFF(month, 0, GJ.ACCOUNTINGDATE), 0), GE.LEDGERDIMENSION",
    "), B AS (",
    `SELECT N.PERIOD, MA.MAINACCOUNTID AS ACC, ${ledgerDims("N.LD")} AS DIMS, N.NET`,
    "FROM N JOIN DIMENSIONATTRIBUTEVALUECOMBINATION VC ON VC.RECID = N.LD JOIN MAINACCOUNT MA ON MA.RECID = VC.MAINACCOUNT",
    ")",
    `SELECT B.PERIOD AS Period, B.ACC AS MainAccountId, B.DIMS AS LedgerDimension, ${debitCredit.debit(net)} AS Debit, ${debitCredit.credit(net)} AS Credit`,
    `FROM B GROUP BY B.PERIOD, B.ACC, B.DIMS HAVING ${net} <> 0`,
  ]);
}

function sql(object: ObjectId, ctx: ReadContext): string | null {
  const q = new Q(ctx);
  switch (object) {
    case "main_accounts":
      return q.done([
        `SELECT ${q.cols([["MainAccountId", "MA.MAINACCOUNTID"], ["Name", "MA.NAME"], ["Type", ACCOUNT_TYPE],
          // An account is suspended on its dimension value, not on the account itself.
          ["IsSuspended", `(SELECT MAX(DV.ISSUSPENDED) FROM DIMENSIONATTRIBUTEVALUE DV JOIN DIMENSIONATTRIBUTE DA ON DA.RECID = DV.DIMENSIONATTRIBUTE WHERE DV.ENTITYINSTANCE = MA.RECID AND DA.NAME = N'MainAccount')`]])}`,
        `FROM MAINACCOUNT MA WHERE MA.LEDGERCHARTOFACCOUNTS IN (SELECT LG.CHARTOFACCOUNTS ${ledgerOf(q)})`,
      ]);
    case "dimension_values": return dimensionValues(q);
    case "payment_terms": return paymentTerms(q);
    case "customer_groups": return codeAndName(q, "CG", "CUSTGROUP", "CustGroup");
    case "vendor_groups": return codeAndName(q, "VG", "VENDGROUP", "VendGroup");
    case "item_groups": return codeAndName(q, "IG", "ITEMGROUPID", "ItemGroupId");
    case "units": {
      // Units are shared by all companies; the text is kept per language.
      const text = q.join("UT", "LEFT JOIN UNITOFMEASURETRANSLATION UT ON UT.UNITOFMEASURE = UM.RECID");
      const part = q.part("UM");
      return q.done([
        `SELECT UM.SYMBOL AS Symbol, ${text ? "COALESCE(MAX(CASE WHEN UT.LANGUAGEID = N'en-us' THEN UT.DESCRIPTION END), MIN(UT.DESCRIPTION))" : "NULL"} AS Description`,
        "FROM UNITOFMEASURE UM", text, part && `WHERE ${part.replace(/^ AND /, "")}`, "GROUP BY UM.SYMBOL",
      ]);
    }
    case "warehouses": return codeAndName(q, "WH", "INVENTLOCATIONID", "InventLocationId", [["InventSiteId", "WH.INVENTSITEID"]]);
    case "customers": return partySql(q, "C");
    case "vendors": return partySql(q, "V");
    case "items": return items(q);
    case "bank_accounts":
      return q.done([
        `SELECT ${q.cols([["AccountID", "BA.ACCOUNTID"], ["Name", "BA.NAME"], ["AccountNum", "BA.ACCOUNTNUM"], ["IBAN", "BA.IBAN"], ["SWIFTNo", "BA.SWIFTNO"], ["CurrencyCode", "BA.CURRENCYCODE"],
          ["LedgerDimension", "(SELECT MAX(MA.MAINACCOUNTID) FROM DIMENSIONATTRIBUTEVALUECOMBINATION VC JOIN MAINACCOUNT MA ON MA.RECID = VC.MAINACCOUNT WHERE VC.RECID = BA.LEDGERDIMENSION)"]])}`,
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

export const ax2012: BridgePack = {
  id: "ax2012",
  // A company is a row of DATAAREA; its currency is the accounting currency of its ledger. Grouped, because with partitions a code can be there twice.
  companiesSql: "SELECT DA0.ID AS code, MAX(DA0.NAME) AS name, (SELECT MAX(LG.ACCOUNTINGCURRENCY) FROM LEDGER LG JOIN DIRPARTYTABLE CI ON CI.RECID = LG.PRIMARYFORLEGALENTITY "
    + "WHERE CI.DATAAREA = DA0.ID) AS currency FROM DATAAREA DA0 WHERE DA0.ISVIRTUAL = 0 GROUP BY DA0.ID ORDER BY DA0.ID",
  schemaSql: schemaSqlFor(AX2012_TABLES),
  columns: (object) => ({ ...COLUMNS[object] }),
  sql,
  totalSql,
};
