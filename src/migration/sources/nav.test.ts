import { describe, expect, it } from "vitest";
import { METRICS, OBJECT_IDS, type BridgePack, type ObjectId, type ReadContext, type SourceSchema } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { nav } from "./nav";
import { bcOnprem } from "./bcOnprem";
import { BASE_APP, conv, convOld, ident } from "./navSql";

// These tests look at the shape of the statements only. Nothing here, and nothing in the packs, was executed on a SQL Server:
// no NAV or Business Central database was available when package E was written.

const FIELDS: Record<string, string[]> = {
  "G/L Account": ["No.", "Name", "Account Type", "Income/Balance", "Debit/Credit", "Blocked", "Account Category"],
  "G/L Entry": ["Entry No.", "G/L Account No.", "Posting Date", "Amount", "Dimension Set ID"],
  "General Ledger Setup": ["Primary Key", "LCY Code"],
  "Dimension Value": ["Dimension Code", "Code", "Name", "Blocked"],
  "Dimension Set Entry": ["Dimension Set ID", "Dimension Code", "Dimension Value Code"],
  "Default Dimension": ["Table ID", "No.", "Dimension Code", "Dimension Value Code"],
  "Payment Terms": ["Code", "Description", "Due Date Calculation"],
  "Customer Posting Group": ["Code", "Description", "Receivables Account"],
  "Vendor Posting Group": ["Code", "Description", "Payables Account"],
  "Inventory Posting Group": ["Code", "Description"],
  "Unit of Measure": ["Code", "Description", "International Standard Code"],
  Location: ["Code", "Name", "Address", "City", "Post Code", "Country/Region Code"],
  Customer: [
    "No.", "Name", "Name 2", "Customer Posting Group", "Currency Code", "Payment Terms Code", "VAT Bus. Posting Group", "VAT Registration No.", "Address", "Address 2", "City",
    "Post Code", "Country/Region Code", "Phone No.", "E-Mail", "Credit Limit (LCY)", "Blocked", "County", "Contact", "Tax Area Code", "Gen. Bus. Posting Group",
    "Payment Method Code", "Language Code", "Search Name",
  ],
  Vendor: [
    "No.", "Name", "Vendor Posting Group", "Currency Code", "Payment Terms Code", "VAT Bus. Posting Group", "VAT Registration No.", "Address", "City", "Post Code",
    "Country/Region Code", "Phone No.", "E-Mail", "Blocked",
  ],
  Item: [
    "No.", "Description", "Inventory Posting Group", "Type", "Base Unit of Measure", "Unit Price", "Unit Cost", "VAT Prod. Posting Group", "Net Weight", "GTIN", "Blocked",
    "Item Category Code", "Costing Method",
  ],
  "Item Cross Reference": ["Item No.", "Cross-Reference Type", "Cross-Reference No."],
  "Bank Account": ["No.", "Name", "Bank Account No.", "IBAN", "SWIFT Code", "Currency Code", "Bank Acc. Posting Group", "Blocked"],
  "Bank Account Posting Group": ["Code", "G/L Bank Account No."],
  "Sales Header": [
    "Document Type", "No.", "Sell-to Customer No.", "Order Date", "Shipment Date", "External Document No.", "Currency Code", "Payment Terms Code", "Location Code", "Dimension Set ID",
  ],
  "Sales Line": [
    "Document Type", "Document No.", "Line No.", "Type", "No.", "Description", "Outstanding Quantity", "Unit of Measure Code", "Unit Price", "Line Discount %", "Location Code",
    "VAT Prod. Posting Group", "Dimension Set ID", "Quantity",
  ],
  "Purchase Header": [
    "Document Type", "No.", "Buy-from Vendor No.", "Order Date", "Expected Receipt Date", "Vendor Order No.", "Currency Code", "Payment Terms Code", "Location Code", "Dimension Set ID",
  ],
  "Purchase Line": [
    "Document Type", "Document No.", "Line No.", "Type", "No.", "Description", "Outstanding Quantity", "Unit of Measure Code", "Direct Unit Cost", "Line Discount %", "Location Code",
    "VAT Prod. Posting Group", "Dimension Set ID",
  ],
  "Cust. Ledger Entry": ["Entry No.", "Customer No.", "Document No.", "Document Type", "Posting Date", "Due Date", "Description", "Currency Code", "Dimension Set ID", "External Document No."],
  "Detailed Cust. Ledg. Entry": ["Entry No.", "Cust. Ledger Entry No.", "Customer No.", "Posting Date", "Amount", "Amount (LCY)"],
  "Vendor Ledger Entry": ["Entry No.", "Vendor No.", "Document No.", "Document Type", "Posting Date", "Due Date", "Description", "Currency Code", "Dimension Set ID"],
  "Detailed Vendor Ledg. Entry": ["Entry No.", "Vendor Ledger Entry No.", "Vendor No.", "Posting Date", "Amount", "Amount (LCY)"],
  "Item Ledger Entry": ["Entry No.", "Item No.", "Location Code", "Lot No.", "Posting Date", "Quantity"],
  "Value Entry": ["Entry No.", "Item No.", "Item Ledger Entry No.", "Location Code", "Posting Date", "Cost Amount (Actual)", "Cost Amount (Expected)"],
  "Bank Account Ledger Entry": ["Entry No.", "Bank Account No.", "Posting Date", "Amount", "Amount (LCY)"],
};

type Shape = { app?: boolean; old?: boolean; drop?: Record<string, string[]>; without?: string[]; add?: Record<string, string[]> };

/** The schema as the bridge sends it: upper-cased table names and columns. `old`: NAV 2009 (no dimension sets, % ] [ kept in names). */
function schemaOf(company: string, shape: Shape = {}): SourceSchema {
  const c = shape.old ? convOld : conv;
  const fields: Record<string, string[]> = { ...FIELDS, ...(shape.add ?? {}) };
  const out: SourceSchema = {};
  for (const [table, list] of Object.entries(fields)) {
    if (shape.without?.includes(table)) continue;
    const name = `${c(company)}$${c(table)}${shape.app ? `$${BASE_APP}` : ""}`;
    out[name.toUpperCase()] = ["timestamp", ...list.filter((f) => !shape.drop?.[table]?.includes(f)).map(c)].map((x) => x.toUpperCase());
  }
  return out;
}

const NAV2009: Shape = {
  old: true,
  without: ["Dimension Set Entry"],
  drop: Object.fromEntries(Object.keys(FIELDS).map((t) => [t, ["Dimension Set ID", "Account Category", "GTIN", "Type"].filter((f) => !(f === "Type" && t.endsWith("Line")))])),
  add: {
    "Ledger Entry Dimension": ["Table ID", "Entry No.", "Dimension Code", "Dimension Value Code"],
    "Document Dimension": ["Table ID", "Document Type", "Document No.", "Line No.", "Dimension Code", "Dimension Value Code"],
  },
};

const ctxOf = (company: string, shape: Shape = {}, cutover: string | null = null): ReadContext => ({ company, schema: schemaOf(company, shape), cutover });

/** The statement without the content of [names] and 'texts', so words inside them do not count. */
function bare(sql: string): string {
  let out = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "[" || ch === "'") {
      const close = ch === "[" ? "]" : "'";
      let j = i + 1;
      while (j < sql.length && !(sql[j] === close && sql[j + 1] !== close)) j += sql[j] === close ? 2 : 1;
      out += ch === "[" ? "[]" : "''";
      i = j;
    } else out += ch;
  }
  return out;
}

/** Output names of the outermost SELECT. */
function outputs(sql: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let part = "";
  const push = (): void => {
    const m = /AS \[((?:[^\]]|\]\])+)\]\s*$/.exec(part) ?? /AS (\w+)\s*$/.exec(part);
    if (!m) throw new Error(`No output name in: ${part.slice(0, 80)}`);
    names.push(m[1].replace(/]]/g, "]"));
    part = "";
  };
  let i = "SELECT ".length;
  for (; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "[" || ch === "'") {
      const close = ch === "[" ? "]" : "'";
      let j = i + 1;
      while (j < sql.length && !(sql[j] === close && sql[j + 1] !== close)) j += sql[j] === close ? 2 : 1;
      part += sql.slice(i, j + 1);
      i = j;
      continue;
    }
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && ch === ",") { push(); continue; }
    if (depth === 0 && sql.startsWith(" FROM ", i)) break;
    part += ch;
  }
  push();
  return names;
}

function expectOneSelect(sql: string): void {
  const b = bare(sql);
  expect(sql.startsWith("SELECT ")).toBe(true);
  // A semicolon can only come from a company name, and then it sits inside the [name]. Nowhere else.
  expect(b).not.toContain(";");
  expect(sql).not.toMatch(/[\u0000-\u001f]/);
  expect(b).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|EXEC|EXECUTE|INTO|GRANT|DECLARE|SET|USE|GO|WAITFOR|OPENROWSET|OPENQUERY)\b/i);
  expect(b).not.toMatch(/--|\/\*|#|@/);
  expect(b.split("(").length).toBe(b.split(")").length);
  expect(b).not.toMatch(/\bundefined\b|\bnull\.|\[object/);
  expect(b).not.toMatch(/\bWHERE\s+(AND|GROUP|$)/);
}

const PACKS: [string, BridgePack, Shape][] = [
  ["nav, NAV 2018 shape", nav, {}],
  ["nav, NAV 2009 shape", nav, NAV2009],
  ["bcOnprem, version 14 shape", bcOnprem, {}],
  ["bcOnprem, version 15+ shape", bcOnprem, { app: true }],
];

describe.each(PACKS)("%s", (_label, pack, shape) => {
  const ctx = ctxOf("CRONUS International Ltd.", shape, "2025-12-31");

  it("gives one SELECT per object with every column of columns()", () => {
    for (const object of OBJECT_IDS) {
      const sql = pack.sql(object, ctx);
      expect(sql, object).not.toBeNull();
      expectOneSelect(sql as string);
      expect(sql).not.toContain(";");
      const names = outputs(sql as string);
      expect(new Set(names.map((n) => n.toLowerCase())).size, `${object}: output names are unique`).toBe(names.length);
      for (const column of Object.values(pack.columns(object))) if (column !== null) expect(names, `${object}: ${column}`).toContain(column);
    }
  });

  it("names a column, or null, for every field of the common model", () => {
    for (const object of OBJECT_IDS) {
      const columns = pack.columns(object);
      expect(Object.keys(columns).sort(), object).toEqual(OBJECT_BY_ID[object].fields.map((f) => f.id).sort());
      for (const f of OBJECT_BY_ID[object].fields) if (f.required) expect(columns[f.id], `${object}.${f.id}`).not.toBeNull();
    }
  });

  it("gives the six control totals, each one row named amount, none built on the rows", () => {
    const rows = OBJECT_IDS.map((o) => pack.sql(o, ctx) as string);
    for (const metric of METRICS) {
      const sql = pack.totalSql(metric, ctx);
      expect(sql, metric).not.toBeNull();
      expectOneSelect(sql as string);
      expect(outputs(sql as string)).toEqual(["amount"]);
      expect(bare(sql as string)).not.toMatch(/GROUP BY[^)]*$/);
      for (const r of rows) expect((sql as string).includes(r), metric).toBe(false);
    }
  });

  it("uses the real table names of this database", () => {
    const sql = pack.sql("customers", ctx) as string;
    const prefix = shape.old ? "CRONUS International Ltd_" : "CRONUS International Ltd_";
    expect(sql).toContain(shape.app ? `FROM [${prefix}$Customer$${BASE_APP}] c` : `FROM [${prefix}$Customer] c`);
    expect(sql).toContain("c.[No_] AS [No.]");
    expect(sql).toContain("c.[VAT Bus_ Posting Group] AS [VAT Bus. Posting Group]");
    expect(sql).toContain("c.[Country_Region Code] AS [Country/Region Code]");
  });

  it("reads up to the cutover date, and everything without one", () => {
    for (const object of ["ledger_balances", "ledger_history", "customer_invoices", "vendor_invoices", "stock_on_hand", "bank_balances"] as ObjectId[]) {
      expect(pack.sql(object, ctx), object).toContain("[Posting Date] < DATEADD(day, 1, CONVERT(datetime, '20251231', 112))");
      expect(pack.sql(object, { ...ctx, cutover: null }), object).not.toContain("CONVERT(datetime");
    }
    for (const metric of METRICS) {
      expect(pack.totalSql(metric, ctx), metric).toContain("'20251231'");
      const open = pack.totalSql(metric, { ...ctx, cutover: null }) as string;
      expect(open).not.toContain("CONVERT(datetime");
      expectOneSelect(open);
    }
    expect(() => pack.sql("ledger_balances", { ...ctx, cutover: "31/12/2025" })).toThrow();
    expect(() => pack.totalSql("bank", { ...ctx, cutover: "2025-12-31'; DROP TABLE x --" })).toThrow();
  });
});

describe("dimensions", () => {
  it("come from Dimension Set Entry from NAV 2013", () => {
    const ctx = ctxOf("ACME");
    expect(nav.sql("ledger_balances", ctx)).toContain("FROM [ACME$Dimension Set Entry] d WHERE d.[Dimension Set ID] = g.k");
    expect(nav.sql("ledger_balances", ctx)).toContain("GROUP BY x.acc, x.k");
    expect(nav.sql("sales_orders", ctx)).toContain("d.[Dimension Set ID] = h.[Dimension Set ID]");
    expect(nav.sql("customer_invoices", ctx)).toContain("d.[Dimension Set ID] = l.[Dimension Set ID]");
    expect(nav.sql("customers", ctx)).toContain("FROM [ACME$Default Dimension] d WHERE d.[Table ID] = 18 AND d.[No_] = c.[No_]");
    expect(nav.sql("vendors", ctx)).toContain("d.[Table ID] = 23");
  });
  it("come from the Ledger Entry and Document Dimension tables up to NAV 2009", () => {
    const ctx = ctxOf("ACME", NAV2009);
    expect(nav.sql("ledger_balances", ctx)).toContain("FROM [ACME$Ledger Entry Dimension] d WHERE d.[Table ID] = 17 AND d.[Entry No_] = e.[Entry No_]");
    expect(nav.sql("customer_invoices", ctx)).toContain("d.[Table ID] = 21 AND d.[Entry No_] = l.[Entry No_]");
    expect(nav.sql("vendor_invoices", ctx)).toContain("d.[Table ID] = 25");
    expect(nav.sql("sales_orders", ctx)).toContain("d.[Table ID] = 36 AND d.[Document Type] = 1 AND d.[Document No_] = h.[No_] AND d.[Line No_] = 0");
    expect(nav.sql("purchase_order_lines", ctx)).toContain("d.[Table ID] = 39 AND d.[Document Type] = 1 AND d.[Document No_] = l.[Document No_] AND d.[Line No_] = l.[Line No_]");
    expect(nav.totalSql("debit", ctx)).toContain("[ACME$Ledger Entry Dimension]");
  });
  it("are left out when the database has neither", () => {
    const ctx = ctxOf("ACME", { without: ["Dimension Set Entry", "Default Dimension"] });
    expect(nav.sql("ledger_balances", ctx)).toContain("NULL AS [Dimensions]");
    expect(nav.sql("customers", ctx)).toContain("NULL AS [Dimensions]");
    expectOneSelect(nav.sql("sales_order_lines", ctx) as string);
  });
  it("never put a semicolon into the statement", () => {
    expect(nav.sql("customers", ctxOf("ACME"))).toContain("NCHAR(59)");
  });
});

describe("what differs between databases", () => {
  it("keeps % in column names for NAV 2009 and replaces it from NAV 2013", () => {
    expect(nav.sql("sales_order_lines", ctxOf("ACME", NAV2009))).toContain("l.[Line Discount %] AS [Line Discount %]");
    expect(nav.sql("sales_order_lines", ctxOf("ACME"))).toContain("l.[Line Discount _] AS [Line Discount %]");
  });
  it("gives NULL for a column the database does not have", () => {
    const ctx = ctxOf("ACME", { drop: { Customer: ["E-Mail", "Credit Limit (LCY)", "Blocked", "Currency Code"], Item: ["GTIN", "Type", "Net Weight"], "Payment Terms": ["Due Date Calculation"] } });
    const customers = nav.sql("customers", ctx) as string;
    expect(customers).toContain("NULL AS [E-Mail]");
    expect(customers).toContain("NULL AS [Credit Limit (LCY)]");
    expect(customers).toContain("NULL AS [Blocked]");
    expect(customers).not.toContain("c.[E-Mail]");
    const items = nav.sql("items", ctx) as string;
    expect(items).toContain("N'stock' AS [Type]");
    expect(items).toContain("NULL AS [Net Weight]");
    expect(items).toContain("[ACME$Item Cross Reference]");
    expect(items).not.toContain("[GTIN]");
    for (const o of ["customers", "items", "payment_terms"] as ObjectId[]) {
      const sql = nav.sql(o, ctx) as string;
      expectOneSelect(sql);
      for (const column of Object.values(nav.columns(o))) if (column !== null) expect(outputs(sql)).toContain(column);
    }
  });
  it("gives null for an object whose table the company does not have, and for an empty schema", () => {
    const ctx = ctxOf("ACME", { without: ["Sales Header", "Detailed Vendor Ledg. Entry", "Value Entry"] });
    expect(nav.sql("sales_orders", ctx)).toBeNull();
    expect(nav.sql("vendor_invoices", ctx)).toBeNull();
    expect(nav.totalSql("vendors", ctx)).toBeNull();
    expect(nav.totalSql("stock", ctx)).toBeNull();
    expect(nav.sql("stock_on_hand", ctx)).toContain("CAST(NULL AS decimal(38, 20)) AS [Cost Amount]");
    for (const object of OBJECT_IDS) expect(nav.sql(object, { company: "ACME", schema: {}, cutover: null })).toBeNull();
    for (const metric of METRICS) expect(bcOnprem.totalSql(metric, { company: "ACME", schema: {}, cutover: null })).toBeNull();
  });
  it("does not read the tables of another company", () => {
    const ctx: ReadContext = { company: "ACME", schema: schemaOf("ACME 2"), cutover: null };
    expect(nav.sql("customers", ctx)).toBeNull();
  });
  it("each pack finds the other name style too", () => {
    expect(nav.sql("units", ctxOf("ACME", { app: true }))).toContain(`[ACME$Unit of Measure$${BASE_APP}]`);
    expect(bcOnprem.sql("units", ctxOf("ACME"))).toContain("[ACME$Unit of Measure] a");
  });
  it("turns the vendor sign round and keeps the customer sign", () => {
    expect(nav.sql("vendor_invoices", ctxOf("ACME"))).toContain("-o.amt AS amt, -o.lcy AS lcy");
    expect(nav.sql("customer_invoices", ctxOf("ACME"))).toContain(" o.amt AS amt, o.lcy AS lcy");
    expect(nav.totalSql("vendors", ctxOf("ACME"))).toContain("COALESCE(-SUM(t.[Amount (LCY)]), 0) AS amount");
    expect(nav.totalSql("customers", ctxOf("ACME"))).toContain("COALESCE(SUM(t.[Amount (LCY)]), 0) AS amount");
  });
  it("uses G/L Account No. of the bank posting group when Business Central 20 has it", () => {
    const ctx = ctxOf("ACME", { app: true, add: { "Bank Account Posting Group": ["Code", "G/L Bank Account No.", "G/L Account No."] } });
    expect(bcOnprem.sql("bank_accounts", ctx)).toContain("SELECT TOP 1 g.[G_L Account No_] FROM");
    expect(bcOnprem.sql("bank_accounts", ctxOf("ACME"))).toContain("SELECT TOP 1 g.[G_L Bank Account No_] FROM");
  });
});

describe("company names", () => {
  it("replaces . \" \\ / ' % ] [ by _ in the table name", () => {
    const company = "A.B \"C\" D\\E/F 'G' 50% [H]";
    const sql = nav.sql("units", ctxOf(company)) as string;
    expect(sql).toContain("FROM [A_B _C_ D_E_F _G_ 50_ _H_$Unit of Measure] a");
    expectOneSelect(sql);
  });
  it("keeps % ] [ for a NAV 2009 database and escapes the bracket", () => {
    const company = "Half 50% [old]";
    const sql = nav.sql("units", ctxOf(company, NAV2009)) as string;
    expect(sql).toContain("FROM [Half 50% [old]]$Unit of Measure] a");
    expectOneSelect(sql);
    expect(ident("a]b")).toBe("[a]]b]");
  });
  it("lets a quote or a statement in the name do nothing", () => {
    const company = "X'; DROP TABLE [Customer]; --";
    const ctx = ctxOf(company);
    for (const object of OBJECT_IDS) expectOneSelect(nav.sql(object, ctx) as string);
    expect(nav.sql("units", ctx)).toContain("FROM [X_; DROP TABLE _Customer_; --$Unit of Measure] a");
  });
  it("refuses control characters, an empty name and a name that is too long", () => {
    for (const company of ["A\u0000B", "A\nB", "A\u0002B", "", "x".repeat(129)]) {
      expect(() => nav.sql("customers", { company, schema: {}, cutover: null })).toThrow();
      expect(() => bcOnprem.totalSql("bank", { company, schema: {}, cutover: null })).toThrow();
    }
  });
});

describe("fixed statements", () => {
  it("lists the companies with code, name and currency", () => {
    for (const pack of [nav, bcOnprem]) {
      expectOneSelect(pack.companiesSql);
      expect(outputs(pack.companiesSql)).toEqual(["code", "name", "currency"]);
      expect(pack.companiesSql).toContain("FROM [Company] c");
    }
  });
  it("asks for the columns of the tables it reads, in both name styles", () => {
    for (const pack of [nav, bcOnprem]) {
      expectOneSelect(pack.schemaSql);
      expect(outputs(pack.schemaSql)).toEqual(["table_name", "column_name"]);
      expect(pack.schemaSql).toContain("N'$Cust_ Ledger Entry'");
      expect(pack.schemaSql).toContain(`N'$G_L Entry$${BASE_APP}'`);
      for (const table of Object.keys(FIELDS)) expect(pack.schemaSql, table).toContain(`N'$${conv(table)}'`);
    }
  });
  it("ask each company for its currency: General Ledger Setup, LCY Code", () => {
    expect(nav.currencySql?.(ctxOf("A.B [C]"))).toBe("SELECT (SELECT TOP 1 s.[LCY Code] FROM [A_B _C_$General Ledger Setup] s) AS currency");
    expect(bcOnprem.currencySql?.(ctxOf("ACME", { app: true }))).toBe(`SELECT (SELECT TOP 1 s.[LCY Code] FROM [ACME$General Ledger Setup$${BASE_APP}] s) AS currency`);
    for (const pack of [nav, bcOnprem]) {
      const sql = pack.currencySql?.(ctxOf("ACME", {}, "2025-12-31")) as string;
      expectOneSelect(sql);
      expect(outputs(sql)).toEqual(["currency"]);
      expect(pack.currencySql?.(ctxOf("ACME", { without: ["General Ledger Setup"] }))).toBeNull();
      expect(pack.currencySql?.(ctxOf("ACME", { drop: { "General Ledger Setup": ["LCY Code"] } }))).toBeNull();
      expect(() => pack.currencySql?.({ company: "A\u0001B", schema: {}, cutover: null })).toThrow();
    }
  });
  it("carry the right id", () => {
    expect(nav.id).toBe("nav");
    expect(bcOnprem.id).toBe("bc_onprem");
  });
});

describe("payment terms", () => {
  it("turns the stored DateFormula into readable text, days, months and end of month", () => {
    const sql = nav.sql("payment_terms", ctxOf("ACME")) as string;
    expect(sql).toContain("COLLATE Latin1_General_BIN");
    for (const [i, unit] of ["C", "D", "WD", "W", "M", "Q", "Y"].entries()) expect(sql).toContain(`NCHAR(${i + 1}), N'${unit}')`);
    expect(outputs(sql)).toEqual(["Code", "Description", "Days", "Months", "From End of Month", "Due Date Calculation"]);
  });
});
