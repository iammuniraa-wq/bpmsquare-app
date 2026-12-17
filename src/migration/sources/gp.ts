// Microsoft Dynamics GP as an old system, read by the bridge program with SELECT statements.
// UNVERIFIED: none of these statements has been run against a GP server. Table and column names were checked against the public GP table reference (gptables.azurecurve.co.uk) where it was reachable;
// what could not be checked is marked below. Run the first read on a test copy of the GP databases and watch the Records tab before trusting a count.
import type { BridgePack, Metric, ObjectId, ReadContext } from "../contract";
import { GP_TABLES, accountCtes, balanceCtes, colOrNull, cutoverLiteral, day, present, quoteDb, tbl, text } from "./gpSql";

const COLUMNS: Record<ObjectId, Record<string, string | null>> = {
  main_accounts: { number: "ACTNUMBR", name: "ACTDESCR", type: "ACCTTYPE", blocked: "BLOCKED" },
  dimension_values: { dimension: "SGMTNAME", value: "SGMNTID", name: "DSCRIPTN" },
  payment_terms: { code: "PYMTRMID", name: "PYMTRMNAME", days: "DUEDAYS", months: null, end_of_month: "ENDOFMONTH" },
  customer_groups: { code: "CLASSID", name: "CLASDSCR" },
  vendor_groups: { code: "VNDCLSID", name: "VNDCLDSC" },
  item_groups: { code: "ITMCLSCD", name: "ITMCLSDC" },
  units: { code: "UOFM", name: "UOFMNAME" },
  warehouses: { code: "LOCNCODE", name: "LOCNDSCR", site: null },
  customers: {
    number: "CUSTNMBR", name: "CUSTNAME", group: "CUSTCLAS", currency: "CURNCYID", payment_terms: "PYMTRMID", tax_group: "TAXSCHID", tax_number: "TXRGNNUM",
    address: "ADDRESS1", city: "CITY", postcode: "ZIP", country: "COUNTRY", phone: "PHNUMBR1", email: "EMAIL", credit_limit: "CRLMTAMT", blocked: "BLOCKED", dimensions: null,
  },
  vendors: {
    number: "VENDORID", name: "VENDNAME", group: "VNDCLSID", currency: "CURNCYID", payment_terms: "PYMTRMID", tax_group: "TAXSCHID", tax_number: "TXIDNMBR",
    address: "ADDRESS1", city: "CITY", postcode: "ZIPCODE", country: "COUNTRY", phone: "PHNUMBR1", email: "EMAIL", blocked: "BLOCKED", dimensions: null,
  },
  items: {
    number: "ITEMNMBR", name: "ITEMDESC", group: "ITMCLSCD", type: "ITEMTYPE", unit: "BASEUOFM", sales_price: "SALESPRICE", cost_price: "CURRCOST",
    tax_group: "ITMTSHID", net_weight: "ITEMSHWT", barcode: null, blocked: "BLOCKED",
  },
  bank_accounts: { code: "CHEKBKID", name: "DSCRIPTN", bank_number: "BNKACTNM", iban: null, swift: null, currency: "CURNCYID", account: "ACCOUNT" },
  sales_orders: { number: "SOPNUMBE", party: "CUSTNMBR", order_date: "DOCDATE", delivery_date: "REQSHIPDATE", reference: "CSTPONBR", currency: "CURNCYID", payment_terms: "PYMTRMID", warehouse: "LOCNCODE", dimensions: null },
  sales_order_lines: {
    order: "SOPNUMBE", line: "LNITMSEQ", item: "ITEMNMBR", description: "ITEMDESC", quantity: "QTYREMAI", unit: "UOFM", price: "UNITPRCE", discount_pct: null, warehouse: "LOCNCODE", tax_group: null, dimensions: null,
  },
  purchase_orders: { number: "PONUMBER", party: "VENDORID", order_date: "DOCDATE", delivery_date: "REQDATE", reference: null, currency: "CURNCYID", payment_terms: "PYMTRMID", warehouse: null, dimensions: null },
  purchase_order_lines: {
    order: "PONUMBER", line: "ORD", item: "ITEMNMBR", description: "ITEMDESC", quantity: "OPENQTY", unit: "UOFM", price: "UNITCOST", discount_pct: null, warehouse: "LOCNCODE", tax_group: null, dimensions: null,
  },
  customer_invoices: { number: "DOCNUMBR", party: "CUSTNMBR", date: "DOCDATE", due_date: "DUEDATE", description: "DOCDESCR", currency: "CURNCYID", amount: "AMOUNT", amount_lcy: "AMOUNT_LCY", dimensions: null },
  vendor_invoices: { number: "DOCNUMBR", party: "VENDORID", date: "DOCDATE", due_date: "DUEDATE", description: "TRXDSCRN", currency: "CURNCYID", amount: "AMOUNT", amount_lcy: "AMOUNT_LCY", dimensions: null },
  ledger_balances: { account: "ACCOUNT", dimensions: "DIMENSIONS", debit: "DEBIT", credit: "CREDIT" },
  stock_on_hand: { item: "ITEMNMBR", warehouse: "LOCNCODE", location: null, batch: null, quantity: "QTYONHND", value: "STOCKVALUE" },
  bank_balances: { bank: "CHEKBKID", currency: "CURNCYID", amount: "BALANCE", amount_lcy: "BALANCE_LCY" },
  ledger_history: { period: "PERIODSTART", account: "ACCOUNT", dimensions: "DIMENSIONS", debit: "DEBIT", credit: "CREDIT" },
};

const OPEN_QTY = "(l.QTYORDER - l.QTYCANCE - ISNULL(r.RCVD, 0))";
const received = (T: (n: string) => string) =>
  `OUTER APPLY (SELECT SUM(p.QTYSHPPD - p.QTYREJ) AS RCVD FROM ${T("POP10500")} p WHERE p.PONUMBER = l.PONUMBER AND p.POLNENUM = l.ORD AND p.POPTYPE IN (1, 3)) r`;

// GP keeps a document number once per document type, so an invoice and a credit note can share one. The later ones get "-2", or they would overwrite the first.
const repeat = (party: string, order: string) => `ROW_NUMBER() OVER (PARTITION BY ${party}, t.DOCNUMBR ORDER BY ${order}) AS SEQ`;
const numbered = (party: string, descr: string, inner: string) =>
  `SELECT CASE WHEN x.SEQ > 1 THEN x.DOCNUMBR + '-' + CAST(x.SEQ AS varchar(10)) ELSE x.DOCNUMBR END AS DOCNUMBR, x.${party}, x.DOCDATE, x.DUEDATE, x.${descr}, x.CURNCYID, x.AMOUNT, x.AMOUNT_LCY FROM (${inner}) x`;

const upTo = (col: string, cut: string | null) => (cut ? ` AND ${col} <= ${cut}` : "");

/** Signed open amount: a credit memo, return or payment reduces what is owed. RM: 7 credit memo, 8 return, 9 payment. PM: 4 return, 5 credit memo, 6 payment. */
const rmSign = (col: string) => `CASE WHEN t.RMDTYPAL IN (7, 8, 9) THEN -${col} ELSE ${col} END`;
const pmSign = (col: string) => `CASE WHEN t.DOCTYPE IN (4, 5, 6) THEN -${col} ELSE ${col} END`;
const RM_SIGN = rmSign("t.CURTRXAM");
const PM_SIGN = pmSign("t.CURTRXAM");

/**
 * Open amount in the document's own currency. The base tables hold the company currency; the original amount sits in the multicurrency tables
 * (MC020102 receivables, MC020103 payables, ORCTRXAM). A document in a currency other than the functional one (MC40000.FUNLCURR) takes it from there, and
 * is NULL when the table or the row is missing, so the check reports it. The company-currency figure is never shown under a foreign currency.
 */
function foreignParts(schema: ReadContext["schema"], kind: "rm" | "pm", T: (n: string) => string): { join: string; amount: string } {
  const mcTable = kind === "rm" ? "MC020102" : "MC020103";
  const hasMc = present(schema, mcTable, "ORCTRXAM", false);
  const hasFun = present(schema, "MC40000", "FUNLCURR", false);
  const blank = "NULLIF(LTRIM(RTRIM(t.CURNCYID)), '')";
  const foreign = hasFun ? `(${blank} IS NOT NULL AND ${blank} <> LTRIM(RTRIM(ISNULL(f.FUNLCURR, ''))))` : `(${blank} IS NOT NULL)`;
  const on = kind === "rm" ? "m.CUSTNMBR = t.CUSTNMBR AND m.RMDTYPAL = t.RMDTYPAL AND m.DOCNUMBR = t.DOCNUMBR" : "m.VENDORID = t.VENDORID AND m.DOCTYPE = t.DOCTYPE AND m.VCHRNMBR = t.VCHRNMBR";
  const sign = kind === "rm" ? rmSign : pmSign;
  const join = (hasFun ? ` OUTER APPLY (SELECT TOP 1 FUNLCURR FROM ${T("MC40000")}) f` : "") + (hasMc ? ` LEFT JOIN ${T(mcTable)} m ON ${on}` : "");
  const foreignAmount = hasMc ? sign("m.ORCTRXAM") : "NULL";
  return { join, amount: `CASE WHEN ${foreign} THEN ${foreignAmount} ELSE ${sign("t.CURTRXAM")} END` };
}

function sql(object: ObjectId, ctx: ReadContext): string | null {
  const { company, schema } = ctx;
  const cut = cutoverLiteral(ctx.cutover);
  const T = (name: string) => tbl(company, name);
  const ctes = accountCtes(company);
  const col = (table: string, alias: string, c: string, sure = true) => colOrNull(schema, table, alias, c, sure);

  switch (object) {
    case "main_accounts":
      // Many GP accounts share one main segment (the other segments are dimensions), so the chart is one row per main segment.
      // Revenue or expense is a guess from the sign of the open year's postings (GP only knows balance sheet / profit and loss).
      return `WITH ${ctes}, net AS (SELECT ACTINDX, SUM(DEBITAMT) - SUM(CRDTAMNT) AS NET FROM ${T("GL20000")} GROUP BY ACTINDX) `
        + `SELECT a.MAINACC AS ACTNUMBR, MIN(${text("g.ACTDESCR")}) AS ACTDESCR, `
        + `MAX(CASE WHEN g.PSTNGTYP = 0 THEN 'balance_sheet' WHEN n.NET < 0 THEN 'revenue' ELSE 'expense' END) AS ACCTTYPE, `
        + `CASE WHEN MAX(g.ACTIVE) = 0 THEN 1 ELSE 0 END AS BLOCKED `
        + `FROM acc a JOIN ${T("GL00100")} g ON g.ACTINDX = a.ACTINDX LEFT JOIN net n ON n.ACTINDX = a.ACTINDX WHERE a.MAINACC IS NOT NULL GROUP BY a.MAINACC`;

    case "dimension_values":
      // GL40200 holds the segment values (SGMTNUMB, SGMNTID, DSCRIPTN); the segment names and the main-segment flag are in SY00300.
      return `SELECT ${text("d.SGMTNAME")} AS SGMTNAME, ${text("v.SGMNTID")} AS SGMNTID, ${text("v.DSCRIPTN")} AS DSCRIPTN `
        + `FROM ${T("GL40200")} v JOIN ${T("SY00300")} d ON d.SGMTNUMB = v.SGMTNUMB `
        + `WHERE d.SGMTNUMB <> (SELECT ISNULL(MAX(CASE WHEN MNSEGIND = 1 THEN SGMTNUMB END), 1) FROM ${T("SY00300")})`;

    case "payment_terms":
      // SY03300 has no description column, so the name is the code. UNVERIFIED: the meaning of DUETYPE (1 = net days, 3 = end of month); DUEDTDS holds the days.
      return `SELECT ${text("PYMTRMID")} AS PYMTRMID, ${text("PYMTRMID")} AS PYMTRMNAME, CASE WHEN DUETYPE = 1 THEN DUEDTDS ELSE NULL END AS DUEDAYS, `
        + `CASE WHEN DUETYPE = 3 THEN 1 ELSE 0 END AS ENDOFMONTH FROM ${T("SY03300")}`;

    case "customer_groups":
      return `SELECT ${text("CLASSID")} AS CLASSID, ${text("CLASDSCR")} AS CLASDSCR FROM ${T("RM00201")}`;
    case "vendor_groups":
      return `SELECT ${text("VNDCLSID")} AS VNDCLSID, ${text("VNDCLDSC")} AS VNDCLDSC FROM ${T("PM00100")}`;
    case "item_groups":
      return `SELECT ${text("ITMCLSCD")} AS ITMCLSCD, ${text("ITMCLSDC")} AS ITMCLSDC FROM ${T("IV40400")}`;

    case "units":
      // Base units of the schedules (IV40201.BASEUOFM) and every unit a schedule lists (IV40202.UOFM).
      return `SELECT DISTINCT u.UOFM AS UOFM, u.UOFM AS UOFMNAME FROM (`
        + `SELECT ${text("BASEUOFM")} AS UOFM FROM ${T("IV40201")} UNION SELECT ${text("UOFM")} AS UOFM FROM ${T("IV40202")}) u WHERE u.UOFM IS NOT NULL`;

    case "warehouses":
      return `SELECT ${text("LOCNCODE")} AS LOCNCODE, ${text("LOCNDSCR")} AS LOCNDSCR FROM ${T("IV40700")}`;

    case "customers": {
      // UNVERIFIED: the e-mail lives in SY01200 (Master_Type 'CUS', INET1) and is only read when the schema confirms it.
      const mail = present(schema, "SY01200", "INET1", false);
      return `SELECT ${text("c.CUSTNMBR")} AS CUSTNMBR, ${text("c.CUSTNAME")} AS CUSTNAME, ${text("c.CUSTCLAS")} AS CUSTCLAS, ${text("c.CURNCYID")} AS CURNCYID, `
        + `${text("c.PYMTRMID")} AS PYMTRMID, ${text("c.TAXSCHID")} AS TAXSCHID, ${text("c.TXRGNNUM")} AS TXRGNNUM, ${text("c.ADDRESS1")} AS ADDRESS1, ${text("c.CITY")} AS CITY, `
        + `${text("c.ZIP")} AS ZIP, ${text("c.COUNTRY")} AS COUNTRY, ${text("c.PHNUMBR1")} AS PHNUMBR1, ${mail ? text("m.INET1") : "NULL"} AS EMAIL, `
        + `CASE WHEN c.CRLMTTYP = 3 THEN c.CRLMTAMT ELSE 0 END AS CRLMTAMT, CASE WHEN c.HOLD = 1 OR c.INACTIVE = 1 THEN 1 ELSE 0 END AS BLOCKED FROM ${T("RM00101")} c`
        + (mail ? ` OUTER APPLY (SELECT TOP 1 INET1 FROM ${T("SY01200")} WHERE Master_Type = 'CUS' AND Master_ID = c.CUSTNMBR ORDER BY CASE WHEN ADRSCODE = c.PRBTADCD THEN 0 ELSE 1 END) m` : "");
    }

    case "vendors": {
      const mail = present(schema, "SY01200", "INET1", false);
      return `SELECT ${text("v.VENDORID")} AS VENDORID, ${text("v.VENDNAME")} AS VENDNAME, ${text("v.VNDCLSID")} AS VNDCLSID, ${text("v.CURNCYID")} AS CURNCYID, `
        + `${text("v.PYMTRMID")} AS PYMTRMID, ${text("v.TAXSCHID")} AS TAXSCHID, ${text("v.TXIDNMBR")} AS TXIDNMBR, ${text("v.ADDRESS1")} AS ADDRESS1, ${text("v.CITY")} AS CITY, `
        + `${text("v.ZIPCODE")} AS ZIPCODE, ${text("v.COUNTRY")} AS COUNTRY, ${text("v.PHNUMBR1")} AS PHNUMBR1, ${mail ? text("m.INET1") : "NULL"} AS EMAIL, `
        + `CASE WHEN v.HOLD = 1 OR v.VENDSTTS = 2 THEN 1 ELSE 0 END AS BLOCKED FROM ${T("PM00200")} v`
        + (mail ? ` OUTER APPLY (SELECT TOP 1 INET1 FROM ${T("SY01200")} WHERE Master_Type = 'VEN' AND Master_ID = v.VENDORID ORDER BY CASE WHEN ADRSCODE = v.VADDCDPR THEN 0 ELSE 1 END) m` : "");
    }

    case "items": {
      // ITEMTYPE: 1 sales inventory, 2 discontinued, 3 kit, 4 miscellaneous charges, 5 services, 6 flat fee. The sales price is the first line of the item's
      // price list (IV00108, UNVERIFIED): GP prices depend on a price level the common model does not have.
      const weight = col("IV00101", "i", "ITEMSHWT", false);
      const taxSched = col("IV00101", "i", "ITMTSHID", false);
      return `SELECT ${text("i.ITEMNMBR")} AS ITEMNMBR, ${text("i.ITEMDESC")} AS ITEMDESC, ${text("i.ITMCLSCD")} AS ITMCLSCD, `
        + `CASE WHEN i.ITEMTYPE IN (4, 5, 6) THEN 'service' ELSE 'stock' END AS ITEMTYPE, ${text("u.BASEUOFM")} AS BASEUOFM, p.UOMPRICE AS SALESPRICE, i.CURRCOST AS CURRCOST, `
        + `${taxSched === "NULL" ? "NULL" : text(taxSched)} AS ITMTSHID, ${weight} AS ITEMSHWT, CASE WHEN i.ITEMTYPE = 2 THEN 1 ELSE 0 END AS BLOCKED `
        + `FROM ${T("IV00101")} i LEFT JOIN ${T("IV40201")} u ON u.UOMSCHDL = i.UOMSCHDL `
        + `OUTER APPLY (SELECT TOP 1 d.UOMPRICE FROM ${T("IV00108")} d WHERE d.ITEMNMBR = i.ITEMNMBR ORDER BY d.TO_QTY, d.PRCLEVEL) p`;
    }

    case "bank_accounts": {
      const bank = col("CM00100", "b", "BNKACTNM", false);
      return `WITH ${ctes} SELECT ${text("b.CHEKBKID")} AS CHEKBKID, ${text("b.DSCRIPTN")} AS DSCRIPTN, ${bank === "NULL" ? "NULL" : text(bank)} AS BNKACTNM, `
        + `${text("b.CURNCYID")} AS CURNCYID, a.MAINACC AS ACCOUNT FROM ${T("CM00100")} b LEFT JOIN acc a ON a.ACTINDX = b.ACTINDX`;
    }

    case "sales_orders":
      // SOPTYPE 2 = order. A header is open while one of its lines still has quantity left (QTYREMAI, UNVERIFIED).
      return `SELECT ${text("h.SOPNUMBE")} AS SOPNUMBE, ${text("h.CUSTNMBR")} AS CUSTNMBR, ${day("h.DOCDATE")} AS DOCDATE, ${day("h.REQSHIPDATE")} AS REQSHIPDATE, `
        + `${text("h.CSTPONBR")} AS CSTPONBR, ${text("h.CURNCYID")} AS CURNCYID, ${text("h.PYMTRMID")} AS PYMTRMID, ${text("h.LOCNCODE")} AS LOCNCODE FROM ${T("SOP10100")} h `
        + `WHERE h.SOPTYPE = 2 AND h.VOIDSTTS = 0${upTo("h.DOCDATE", cut)} AND EXISTS (SELECT 1 FROM ${T("SOP10200")} l WHERE l.SOPTYPE = h.SOPTYPE AND l.SOPNUMBE = h.SOPNUMBE AND l.CMPNTSEQ = 0 AND l.QTYREMAI > 0)`;

    case "sales_order_lines":
      return `SELECT ${text("l.SOPNUMBE")} AS SOPNUMBE, l.LNITMSEQ AS LNITMSEQ, ${text("l.ITEMNMBR")} AS ITEMNMBR, ${text("l.ITEMDESC")} AS ITEMDESC, l.QTYREMAI AS QTYREMAI, `
        + `${text("l.UOFM")} AS UOFM, l.UNITPRCE AS UNITPRCE, ${text("l.LOCNCODE")} AS LOCNCODE FROM ${T("SOP10200")} l `
        + `JOIN ${T("SOP10100")} h ON h.SOPTYPE = l.SOPTYPE AND h.SOPNUMBE = l.SOPNUMBE `
        + `WHERE l.SOPTYPE = 2 AND l.CMPNTSEQ = 0 AND l.QTYREMAI > 0 AND h.VOIDSTTS = 0${upTo("h.DOCDATE", cut)}`;

    case "purchase_orders":
      // POSTATUS 1 new, 2 released, 3 change order; POTYPE 1 standard, 2 drop ship. A header is open while a line has quantity left after receipts.
      return `SELECT ${text("h.PONUMBER")} AS PONUMBER, ${text("h.VENDORID")} AS VENDORID, ${day("h.DOCDATE")} AS DOCDATE, `
        + `(SELECT ${day("MIN(l.REQDATE)")} FROM ${T("POP10110")} l WHERE l.PONUMBER = h.PONUMBER) AS REQDATE, ${text("h.CURNCYID")} AS CURNCYID, ${text("h.PYMTRMID")} AS PYMTRMID `
        + `FROM ${T("POP10100")} h WHERE h.POSTATUS IN (1, 2, 3) AND h.POTYPE IN (1, 2)${upTo("h.DOCDATE", cut)} `
        + `AND EXISTS (SELECT 1 FROM ${T("POP10110")} l ${received(T)} WHERE l.PONUMBER = h.PONUMBER AND ${OPEN_QTY} > 0)`;

    case "purchase_order_lines":
      // Open quantity = ordered - cancelled - received (POP10500: shipped less rejected, POPTYPE 1 and 3). Lines with nothing open are left out.
      // UNVERIFIED: receipts already moved to the receipt history are not in POP10500, so those lines show too much open.
      return `SELECT ${text("l.PONUMBER")} AS PONUMBER, l.ORD AS ORD, ${text("l.ITEMNMBR")} AS ITEMNMBR, ${text("l.ITEMDESC")} AS ITEMDESC, ${OPEN_QTY} AS OPENQTY, `
        + `${text("l.UOFM")} AS UOFM, l.UNITCOST AS UNITCOST, ${text("l.LOCNCODE")} AS LOCNCODE FROM ${T("POP10110")} l `
        + `JOIN ${T("POP10100")} h ON h.PONUMBER = l.PONUMBER ${received(T)} WHERE h.POSTATUS IN (1, 2, 3) AND h.POTYPE IN (1, 2)${upTo("h.DOCDATE", cut)} AND ${OPEN_QTY} > 0`;

    case "customer_invoices": {
      // RM20101 is the open file; CURTRXAM is the company-currency amount (the original is in MC020102, see foreignParts).
      const fp = foreignParts(schema, "rm", T);
      return numbered("CUSTNMBR", "DOCDESCR", `SELECT ${repeat("t.CUSTNMBR", "t.RMDTYPAL")}, ${text("t.DOCNUMBR")} AS DOCNUMBR, ${text("t.CUSTNMBR")} AS CUSTNMBR, ${day("t.DOCDATE")} AS DOCDATE, ${day("t.DUEDATE")} AS DUEDATE, ${text("t.DOCDESCR")} AS DOCDESCR, `
        + `${text("t.CURNCYID")} AS CURNCYID, ${fp.amount} AS AMOUNT, ${RM_SIGN} AS AMOUNT_LCY FROM ${T("RM20101")} t${fp.join} WHERE t.VOIDSTTS = 0 AND t.CURTRXAM <> 0${upTo("t.DOCDATE", cut)}`);
    }

    case "vendor_invoices": {
      const fp = foreignParts(schema, "pm", T);
      return numbered("VENDORID", "TRXDSCRN", `SELECT ${repeat("t.VENDORID", "t.DOCTYPE, t.VCHRNMBR")}, ${text("t.DOCNUMBR")} AS DOCNUMBR, ${text("t.VENDORID")} AS VENDORID, ${day("t.DOCDATE")} AS DOCDATE, ${day("t.DUEDATE")} AS DUEDATE, ${text("t.TRXDSCRN")} AS TRXDSCRN, `
        + `${text("t.CURNCYID")} AS CURNCYID, ${fp.amount} AS AMOUNT, ${PM_SIGN} AS AMOUNT_LCY FROM ${T("PM20000")} t${fp.join} WHERE t.VOIDED = 0 AND t.CURTRXAM <> 0${upTo("t.DOCDATE", cut)}`);
    }

    case "ledger_balances":
      // The year that holds the cut-over day is found in SY40101 and read from GL20000 (open) or GL30000 (historical), see balanceCtes. UNVERIFIED: OPENYEAR on GL20000, HSTYEAR on GL30000
      // tables, and that the balance-brought-forward entries carry SOURCDOC 'BBF'.
      return `WITH ${ctes}, ${balanceCtes(company, cut)} `
        + `SELECT a.MAINACC AS ACCOUNT, a.DIMS AS DIMENSIONS, CASE WHEN SUM(b.NET) > 0 THEN SUM(b.NET) ELSE 0 END AS DEBIT, CASE WHEN SUM(b.NET) < 0 THEN -SUM(b.NET) ELSE 0 END AS CREDIT `
        + `FROM bal b JOIN acc a ON a.ACTINDX = b.ACTINDX WHERE a.MAINACC IS NOT NULL GROUP BY a.MAINACC, a.DIMS HAVING SUM(b.NET) <> 0`;

    case "ledger_history":
      // Net movement per month over the open year and the history years; balance-brought-forward entries (SOURCDOC 'BBF') are not movements.
      return `WITH ${ctes}, tx AS (SELECT ACTINDX, TRXDATE, DEBITAMT, CRDTAMNT, SOURCDOC FROM ${T("GL20000")} UNION ALL SELECT ACTINDX, TRXDATE, DEBITAMT, CRDTAMNT, SOURCDOC FROM ${T("GL30000")}), `
        + `mv AS (SELECT ACTINDX, DATEADD(month, DATEDIFF(month, 0, TRXDATE), 0) AS MONTHSTART, SUM(DEBITAMT) - SUM(CRDTAMNT) AS NET FROM tx WHERE ISNULL(SOURCDOC, '') <> 'BBF'${upTo("TRXDATE", cut)} `
        + `GROUP BY ACTINDX, DATEADD(month, DATEDIFF(month, 0, TRXDATE), 0)) `
        + `SELECT CONVERT(varchar(10), m.MONTHSTART, 23) AS PERIODSTART, a.MAINACC AS ACCOUNT, a.DIMS AS DIMENSIONS, CASE WHEN SUM(m.NET) > 0 THEN SUM(m.NET) ELSE 0 END AS DEBIT, `
        + `CASE WHEN SUM(m.NET) < 0 THEN -SUM(m.NET) ELSE 0 END AS CREDIT FROM mv m JOIN acc a ON a.ACTINDX = m.ACTINDX WHERE a.MAINACC IS NOT NULL `
        + `GROUP BY m.MONTHSTART, a.MAINACC, a.DIMS HAVING SUM(m.NET) <> 0`;

    case "stock_on_hand":
      // RCRDTYPE 2 = quantities per site (1 is the total over all sites). Value = quantity x current cost: GP's cost layers (IV10200) are not read. UNVERIFIED.
      return `SELECT ${text("q.ITEMNMBR")} AS ITEMNMBR, ${text("q.LOCNCODE")} AS LOCNCODE, q.QTYONHND AS QTYONHND, q.QTYONHND * ISNULL(i.CURRCOST, 0) AS STOCKVALUE `
        + `FROM ${T("IV00102")} q JOIN ${T("IV00101")} i ON i.ITEMNMBR = q.ITEMNMBR WHERE q.RCRDTYPE = 2 AND q.QTYONHND <> 0`;

    case "bank_balances":
      // The book balance of a checkbook is the balance of its ledger account (same year logic as the ledger). CM20200 is not summed: its signs per
      // transaction type could not be verified. A checkbook in another currency carries the company-currency figure in both columns.
      return `WITH ${balanceCtes(company, cut)} SELECT ${text("b.CHEKBKID")} AS CHEKBKID, ${text("b.CURNCYID")} AS CURNCYID, ISNULL(n.NET, 0) AS BALANCE, ISNULL(n.NET, 0) AS BALANCE_LCY `
        + `FROM ${T("CM00100")} b LEFT JOIN bal n ON n.ACTINDX = b.ACTINDX`;

    default:
      return null;
  }
}

function totalSql(metric: Metric, ctx: ReadContext): string | null {
  const T = (name: string) => tbl(ctx.company, name);
  const cut = cutoverLiteral(ctx.cutover);
  const bal = `WITH ${balanceCtes(ctx.company, cut)} `;
  switch (metric) {
    case "debit": return `${bal}SELECT ISNULL(SUM(CASE WHEN x.NET > 0 THEN x.NET ELSE 0 END), 0) AS amount FROM bal x`;
    case "credit": return `${bal}SELECT ISNULL(SUM(CASE WHEN x.NET < 0 THEN -x.NET ELSE 0 END), 0) AS amount FROM bal x`;
    case "customers": return `SELECT ISNULL(SUM(${RM_SIGN}), 0) AS amount FROM ${T("RM20101")} t WHERE t.VOIDSTTS = 0 AND t.CURTRXAM <> 0${upTo("t.DOCDATE", cut)}`;
    case "vendors": return `SELECT ISNULL(SUM(${PM_SIGN}), 0) AS amount FROM ${T("PM20000")} t WHERE t.VOIDED = 0 AND t.CURTRXAM <> 0${upTo("t.DOCDATE", cut)}`;
    case "stock": return `SELECT ISNULL(SUM(q.QTYONHND * ISNULL(i.CURRCOST, 0)), 0) AS amount FROM ${T("IV00102")} q JOIN ${T("IV00101")} i ON i.ITEMNMBR = q.ITEMNMBR WHERE q.RCRDTYPE = 2`;
    case "bank": return `${bal}SELECT ISNULL(SUM(n.NET), 0) AS amount FROM ${T("CM00100")} b JOIN bal n ON n.ACTINDX = b.ACTINDX`;
    default: return null;
  }
}

export const gp: BridgePack = {
  id: "gp",
  // The company database is named by INTERID; quoteDb in every statement refuses anything but a plain name. GP keeps the company currency in the company
  // database (and only with multicurrency), which one statement cannot reach, so it is left empty for the user to set on the Companies tab.
  companiesSql: `SELECT RTRIM(INTERID) AS code, RTRIM(CMPNYNAM) AS name, CAST(NULL AS varchar(10)) AS currency FROM ${quoteDb("DYNAMICS")}..[SY01500] ORDER BY CMPANYID`,
  schemaSql: `SELECT UPPER(TABLE_NAME) AS table_name, UPPER(COLUMN_NAME) AS column_name FROM INFORMATION_SCHEMA.COLUMNS WHERE UPPER(TABLE_NAME) IN (${GP_TABLES.map((t) => `'${t}'`).join(", ")})`,
  // The functional currency of the company database. NULL when the schema does not have MC40000 (the table is only certain once the schema confirms it).
  currencySql: (ctx) => `SELECT ${present(ctx.schema, "MC40000", "FUNLCURR", false) ? `(SELECT TOP 1 ${text("FUNLCURR")} FROM ${tbl(ctx.company, "MC40000")})` : "CAST(NULL AS varchar(15))"} AS currency`,
  columns: (object) => ({ ...COLUMNS[object] }),
  sql,
  totalSql,
};
