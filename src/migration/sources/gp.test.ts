// The GP statements were NOT executed on a SQL Server: these tests only check how they are built (one SELECT, safe names, trimmed columns, consistent output names).
import { describe, expect, it } from "vitest";
import { METRICS, OBJECT_IDS, type ReadContext } from "../contract";
import { gp } from "./gp";
import { cutoverLiteral, day, quoteDb, text } from "./gpSql";

const ctx = (over: Partial<ReadContext> = {}): ReadContext => ({ company: "TWO", schema: {}, cutover: "2026-12-31", ...over });
const strip = (s: string) => s.replace(/'[^']*'/g, "''");
const all = OBJECT_IDS.map((o) => [o, gp.sql(o, ctx())] as const);

describe("gp pack", () => {
  it("has a statement for every object of the model", () => {
    for (const [o, s] of all) expect(s, o).not.toBeNull();
  });
  it("is one read-only statement without terminators or comments", () => {
    const statements = [gp.companiesSql, gp.schemaSql, ...all.map(([, s]) => s as string), ...METRICS.map((m) => gp.totalSql(m, ctx()) as string)];
    for (const s of statements) {
      expect(s).toMatch(/^(SELECT|WITH) /);
      const bare = strip(s);
      expect(bare).not.toContain(";");
      expect(bare).not.toContain("--");
      expect(bare).not.toContain("/*");
      expect(bare).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|EXEC|EXECUTE|MERGE|TRUNCATE|INTO|GRANT|XP_)\b/i);
    }
  });
  it("addresses every company table with a three-part name", () => {
    for (const [o, s] of all) {
      const bare = s as string;
      const refs = [...bare.matchAll(/\b(?:FROM|JOIN)\s+(\S+)/g)].map((m) => m[1].replace(/[),]+$/, "")).filter((r) => /^\[/.test(r));
      expect(refs.length, o).toBeGreaterThan(0);
      for (const r of refs) expect(r, `${o}: ${r}`).toMatch(/^\[TWO\]\.\.\[[A-Z0-9]+\]$/);
      expect(bare, o).not.toMatch(/\b(FROM|JOIN)\s+(?!\[TWO\]|acc\b|seg\b|bal\b|mv\b|tx\b|net\b|fy\b|prev\b|hasbbf\b|btx\b|\()[A-Za-z]/);
    }
  });
  it("reads the company list from the DYNAMICS database", () => {
    expect(gp.companiesSql).toContain("[DYNAMICS]..[SY01500]");
    expect(gp.companiesSql).toMatch(/AS code, .* AS name, .* AS currency/);
    expect(gp.schemaSql).toMatch(/AS table_name, .* AS column_name/);
    expect(gp.schemaSql).toContain("'RM00101'");
  });
  it("gives every output column the name columns() promises", () => {
    for (const [o, s] of all) {
      for (const [field, name] of Object.entries(gp.columns(o))) {
        if (name) expect(new RegExp(`\\bAS ${name}\\b`).test(s as string), `${o}.${field} -> ${name}`).toBe(true);
      }
    }
  });
  it("lists every field of every object in columns()", () => {
    for (const o of OBJECT_IDS) expect(Object.keys(gp.columns(o)).length, o).toBeGreaterThan(1);
  });
  it("trims blank-padded text and turns 1900-01-01 into nothing", () => {
    const cust = gp.sql("customers", ctx()) as string;
    expect(cust).toContain("NULLIF(LTRIM(RTRIM(c.CUSTNMBR)), '') AS CUSTNMBR");
    const inv = gp.sql("customer_invoices", ctx()) as string;
    expect(inv).toContain("CASE WHEN t.DOCDATE IS NULL OR t.DOCDATE <= '19000101' THEN NULL");
    expect(text("X")).toBe("NULLIF(LTRIM(RTRIM(X)), '')");
    expect(day("D")).toContain("'19000101'");
  });
  it("builds the dimensions from the segments other than the main one", () => {
    const s = gp.sql("ledger_balances", ctx()) as string;
    expect(s).toContain("[TWO]..[SY00300]");
    expect(s).toContain("SGMTNAME");
    expect(s).toContain("MNSEGIND = 1");
    expect(s).toContain("CHAR(59)");
    expect(s).toContain("ACTNUMBR_10");
  });
  it("cuts balances and open documents at the cut-over day, and not when there is none", () => {
    expect(gp.sql("ledger_balances", ctx()) as string).toContain("x.TRXDATE <= '20261231'");
    expect(gp.sql("ledger_balances", ctx({ cutover: null })) as string).not.toContain("TRXDATE <=");
    expect(gp.totalSql("customers", ctx()) as string).toContain("t.DOCDATE <= '20261231'");
  });
  it("sums debit and credit of the same account balances", () => {
    expect(gp.totalSql("debit", ctx()) as string).toMatch(/AS amount/);
    expect(gp.totalSql("credit", ctx()) as string).toMatch(/AS amount/);
    for (const m of METRICS) expect(gp.totalSql(m, ctx()), m).not.toBeNull();
  });
  it("signs credit memos and payments negative", () => {
    expect(gp.sql("customer_invoices", ctx()) as string).toContain("WHEN t.RMDTYPAL IN (7, 8, 9) THEN -t.CURTRXAM");
    expect(gp.sql("vendor_invoices", ctx()) as string).toContain("WHEN t.DOCTYPE IN (4, 5, 6) THEN -t.CURTRXAM");
  });
  it("leaves out a column the schema says is missing, and uncertain ones when the table is unknown", () => {
    expect(gp.sql("items", ctx()) as string).toContain("NULL AS ITEMSHWT");
    const known = gp.sql("items", ctx({ schema: { IV00101: ["ITEMNMBR", "ITEMSHWT", "ITMTSHID"] } })) as string;
    expect(known).toContain("i.ITEMSHWT AS ITEMSHWT");
    expect(gp.sql("customers", ctx()) as string).toContain("NULL AS EMAIL");
    expect(gp.sql("customers", ctx({ schema: { SY01200: ["INET1"] } })) as string).toContain("OUTER APPLY");
  });
});

describe("the three accuracy rules", () => {
  it("takes receipts off the open purchase quantity and leaves out lines with nothing open", () => {
    const lines = gp.sql("purchase_order_lines", ctx()) as string;
    expect(lines).toContain("[TWO]..[POP10500]");
    expect(lines).toContain("p.QTYSHPPD - p.QTYREJ");
    expect(lines).toContain("p.POPTYPE IN (1, 3)");
    expect(lines).toContain("p.PONUMBER = l.PONUMBER AND p.POLNENUM = l.ORD");
    expect(lines).toContain("l.QTYORDER - l.QTYCANCE - ISNULL(r.RCVD, 0)) > 0");
    expect(gp.sql("purchase_orders", ctx()) as string).toContain("[TWO]..[POP10500]");
  });
  it("never shows the company-currency figure under a foreign currency", () => {
    const none = gp.sql("customer_invoices", ctx()) as string;
    expect(none).toMatch(/THEN NULL ELSE/);
    expect(none).not.toContain("MC020102");
    const sch = { MC020102: ["ORCTRXAM"], MC40000: ["FUNLCURR"], MC020103: ["ORCTRXAM"] };
    const rm = gp.sql("customer_invoices", ctx({ schema: sch })) as string;
    expect(rm).toContain("LEFT JOIN [TWO]..[MC020102] m ON m.CUSTNMBR = t.CUSTNMBR AND m.RMDTYPAL = t.RMDTYPAL AND m.DOCNUMBR = t.DOCNUMBR");
    expect(rm).toContain("[TWO]..[MC40000]");
    expect(rm).toContain("-m.ORCTRXAM");
    expect(rm).toMatch(/AMOUNT_LCY/);
    const pm = gp.sql("vendor_invoices", ctx({ schema: sch })) as string;
    expect(pm).toContain("LEFT JOIN [TWO]..[MC020103] m ON m.VENDORID = t.VENDORID AND m.DOCTYPE = t.DOCTYPE AND m.VCHRNMBR = t.VCHRNMBR");
    expect(pm).toContain("m.ORCTRXAM");
  });
  it("finds the fiscal year of the cut-over day and reads GL30000 or GL20000 for it", () => {
    for (const s of [gp.sql("ledger_balances", ctx()) as string, gp.totalSql("debit", ctx()) as string, gp.sql("bank_balances", ctx()) as string]) {
      expect(s).toContain("[TWO]..[SY40101]");
      expect(s).toContain("'20261231' BETWEEN FSTFSCDY AND LSTFSCDY");
      expect(s).toContain("fy.H = 0 AND x.OPENYEAR = fy.Y");
      expect(s).toContain("[TWO]..[GL30000]");
      expect(s).toContain("fy.H = 1 AND x.HSTYEAR = fy.Y");
      expect(s).toContain("hasbbf.N = 0 AND a.PSTNGTYP = 0 AND x.OPENYEAR = prev.P");
    }
    expect(gp.sql("ledger_balances", ctx({ cutover: null })) as string).toContain("WHERE HISTORYR = 0 ORDER BY YEAR1 DESC");
  });
  it("takes the dimension names from SY00300 and the values from GL40200", () => {
    const s = gp.sql("dimension_values", ctx()) as string;
    expect(s).toContain("[TWO]..[GL40200] v JOIN [TWO]..[SY00300] d");
  });
});

describe("company currency", () => {
  it("reads MC40000.FUNLCURR of the company database when the schema has it, else NULL", () => {
    const yes = gp.currencySql!(ctx({ schema: { MC40000: ["FUNLCURR"] } }));
    expect(yes).toContain("[TWO]..[MC40000]");
    expect(yes).toMatch(/AS currency$/);
    expect(yes).not.toContain(";");
    const no = gp.currencySql!(ctx());
    expect(no).toBe("SELECT CAST(NULL AS varchar(15)) AS currency");
    expect(() => gp.currencySql!(ctx({ company: "A]B", schema: { MC40000: ["FUNLCURR"] } }))).toThrow();
  });
});

describe("names and dates are checked", () => {
  it("quotes a plain database name", () => {
    expect(quoteDb("TWO")).toBe("[TWO]");
    expect(quoteDb("ACME_2$")).toBe("[ACME_2$]");
  });
  it("rejects names that could change the statement", () => {
    for (const bad of ["", "A]B", "A B", "A;DROP", "A'B", "A--", "A\nB", "A.B", "[A]", "a".repeat(129), "Ünï"]) {
      expect(() => quoteDb(bad), bad).toThrow(/will not use/);
      expect(() => gp.sql("customers", ctx({ company: bad })), bad).toThrow();
    }
  });
  it("accepts a real day and refuses anything else as a cut-over", () => {
    expect(cutoverLiteral("2026-02-28")).toBe("'20260228'");
    expect(cutoverLiteral(null)).toBeNull();
    for (const bad of ["2026-02-30", "26-01-01", "2026-01-01'; DROP", "yesterday", "1800-01-01"]) expect(() => cutoverLiteral(bad), bad).toThrow();
    expect(() => gp.sql("ledger_balances", ctx({ cutover: "x" }))).toThrow();
  });
});
