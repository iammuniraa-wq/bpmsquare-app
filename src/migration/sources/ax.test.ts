import { describe, expect, it } from "vitest";
import { METRICS, OBJECT_IDS, type BridgePack, type ReadContext, type SourceSchema } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { ax2009, AX2009_TABLES } from "./ax2009";
import { ax2012, AX2012_TABLES } from "./ax2012";
import { ALIASES, asOf, companyList, lit, refsOf, tablesOf } from "./axShared";

// Structure only. No SQL Server with an AX database was at hand: none of these statements has been executed.

const PACKS: [string, BridgePack, readonly string[]][] = [["ax2009", ax2009, AX2009_TABLES], ["ax2012", ax2012, AX2012_TABLES]];
const CUTOVERS: (string | null)[] = [null, "2026-12-31"];
const ctx = (schema: SourceSchema = {}, cutover: string | null = null, company = "ceu"): ReadContext => ({ company, schema, cutover });

/** Text with string literals blanked, so words and brackets inside them do not count. */
const bare = (sql: string): string => sql.replace(/'(?:[^']|'')*'/g, "''");
/** Output names of the first SELECT that is not inside brackets. */
function outputs(sql: string): string[] {
  const s = bare(sql);
  let depth = 0, start = -1, end = -1;
  const cuts: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0) {
      if (start < 0 && /^SELECT\b/.test(s.slice(i)) && !/\w/.test(s[i - 1] ?? " ")) { start = i + 6; i += 5; }
      else if (start >= 0 && /^FROM\b/.test(s.slice(i)) && !/\w/.test(s[i - 1] ?? " ")) { end = i; break; }
      else if (start >= 0 && ch === ",") cuts.push(i);
    }
  }
  if (end < 0) end = s.length;
  const items: string[] = [];
  let from = start;
  for (const c of [...cuts, end]) { items.push(s.slice(from, c)); from = c + 1; }
  return items.map((x) => /\bAS\s+(\w+)\s*$/.exec(x.trim())?.[1] ?? "?");
}
function assertOneSelect(sql: string): void {
  const s = bare(sql);
  expect(sql).not.toContain(";");
  expect(s).toMatch(/^(SELECT|WITH)\b/);
  expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|EXEC|EXECUTE|DROP|ALTER|CREATE|TRUNCATE|INTO|GRANT|DECLARE|SET|USE|GO|WAITFOR|OPENROWSET|XP_\w+)\b/i);
  expect(s).not.toMatch(/--|\/\*|#/);
  expect((s.match(/\(/g) ?? []).length).toBe((s.match(/\)/g) ?? []).length);
  expect((sql.match(/'/g) ?? []).length % 2).toBe(0);
  expect(sql).not.toMatch(/undefined|\[object|NaN/);
}
/** Every table and column the pack names when it takes the standard database for granted. */
function fullSchema(pack: BridgePack): SourceSchema {
  const schema: Record<string, Set<string>> = {};
  const add = (sql: string | null): void => {
    if (!sql) return;
    for (const t of tablesOf(sql)) schema[t] ??= new Set();
    for (const [t, c] of refsOf(sql)) (schema[t] ??= new Set()).add(c);
  };
  for (const cutover of CUTOVERS) {
    for (const o of OBJECT_IDS) add(pack.sql(o, ctx({}, cutover)));
    for (const m of METRICS) add(pack.totalSql(m, ctx({}, cutover)));
  }
  return Object.fromEntries(Object.entries(schema).map(([t, c]) => [t, [...c]]));
}

describe.each(PACKS)("%s", (_name, pack, tables) => {
  const full = fullSchema(pack);

  it("offers a column, or says there is none, for every field of every object", () => {
    for (const o of OBJECT_IDS) {
      expect(Object.keys(pack.columns(o)).sort()).toEqual(OBJECT_BY_ID[o].fields.map((f) => f.id).sort());
    }
  });

  it.each(OBJECT_IDS)("%s: one SELECT whose output has every offered column", (object) => {
    for (const schema of [{}, full]) {
      for (const cutover of CUTOVERS) {
        const sql = pack.sql(object, ctx(schema, cutover));
        expect(sql).not.toBeNull();
        assertOneSelect(sql!);
        const out = outputs(sql!);
        expect(out).not.toContain("?");
        expect(new Set(out).size).toBe(out.length);
        for (const col of Object.values(pack.columns(object))) if (col) expect(out).toContain(col);
      }
    }
  });

  it("gives the same statement whether the schema was read or is taken for granted", () => {
    for (const o of OBJECT_IDS) expect(pack.sql(o, ctx(full, "2026-12-31"))).toBe(pack.sql(o, ctx({}, "2026-12-31")));
  });

  it.each(METRICS)("control total %s: one SELECT with one output, amount, that is not the query of the rows", (metric) => {
    const rows = OBJECT_IDS.flatMap((o) => CUTOVERS.map((c) => pack.sql(o, ctx({}, c))));
    for (const cutover of CUTOVERS) {
      const sql = pack.totalSql(metric, ctx({}, cutover));
      expect(sql).not.toBeNull();
      assertOneSelect(sql!);
      expect(outputs(sql!)).toEqual(["amount"]);
      for (const r of rows) { expect(r).not.toBe(sql); expect(sql).not.toContain(r!); }
    }
  });

  it("never names a column the database does not have: it becomes NULL, or the object has no data", () => {
    let nulled = 0, none = 0;
    const jobs = CUTOVERS.flatMap((cutover) => [
      ...OBJECT_IDS.map((o) => ({ what: o as string, cutover, build: (s: SourceSchema) => pack.sql(o, ctx(s, cutover)) })),
      ...METRICS.map((m) => ({ what: `total ${m}`, cutover, build: (s: SourceSchema) => pack.totalSql(m, ctx(s, cutover)) })),
    ]).map((j) => ({ ...j, reads: new Set(tablesOf(j.build(full) ?? "")) }));
    for (const [table, columns] of Object.entries(full)) {
      for (const column of columns) {
        const schema = { ...full, [table]: columns.filter((c) => c !== column) };
        for (const job of jobs) {
          // A statement that does not read the table cannot change.
          if (!job.reads.has(table)) continue;
          const sql = job.build(schema);
          if (sql === null) { none++; continue; }
          if (refsOf(sql).some(([t, c]) => t === table && c === column)) throw new Error(`${job.what} still reads ${table}.${column}`);
          assertOneSelect(sql);
          if (/\bNULL AS \w+/.test(sql)) nulled++;
        }
      }
    }
    expect(nulled).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(0);
  }, 120_000);

  it("leaves out a table the database does not have", () => {
    for (const table of Object.keys(full)) {
      const schema = Object.fromEntries(Object.entries(full).filter(([t]) => t !== table));
      for (const o of OBJECT_IDS) {
        const sql = pack.sql(o, ctx(schema, "2026-12-31"));
        if (sql !== null) { assertOneSelect(sql); expect(tablesOf(sql), `${o} still reads ${table}`).not.toContain(table); }
      }
    }
  });

  it("keeps every offered column in the output when optional columns are missing", () => {
    const schema = { ...full, CUSTTABLE: full.CUSTTABLE.filter((c) => !["VATNUM", "CREDITMAX", "TAXGROUP"].includes(c)) };
    const sql = pack.sql("customers", ctx(schema))!;
    expect(sql).toContain("NULL AS VATNum");
    expect(sql).toContain("NULL AS CreditMax");
    expect(sql).not.toContain("VATNUM");
    for (const col of Object.values(pack.columns("customers"))) if (col) expect(outputs(sql)).toContain(col);
  });

  it("reads the company in either case, and a table shared through a virtual company", () => {
    const sql = pack.sql("customers", ctx({}, null, "Ceu"))!;
    expect(sql).toContain("C.DATAAREAID IN (N'Ceu', N'ceu', N'CEU')");
    expect(sql).toContain("SELECT VDL.VIRTUALDATAAREA FROM VIRTUALDATAAREALIST VDL WHERE VDL.ID IN (N'Ceu', N'ceu', N'CEU')");
    expect(sql).not.toMatch(/\b[A-Z0-9]+\.DATAAREAID = [A-Z0-9]+\.DATAAREAID/);
  });

  it("refuses a company code or a date that could change the statement", () => {
    for (const bad of ["ce'u", "a;b", "a b", "ceu--", "", "toolong", "a)", "céu"]) {
      expect(() => pack.sql("customers", ctx({}, null, bad))).toThrow();
      expect(() => pack.totalSql("bank", ctx({}, null, bad))).toThrow();
    }
    for (const bad of ["2026-12-31'", "31.12.2026", "2026-13-40", "2026-12-31 00:00"]) expect(() => pack.sql("bank_balances", ctx({}, bad))).toThrow();
  });

  it("uses the cutover day for balances and the open tables when there is none", () => {
    expect(pack.sql("bank_balances", ctx({}, "2026-12-31"))).toContain("CONVERT(datetime, '20261231', 112)");
    expect(pack.sql("customer_invoices", ctx())).toContain("FROM CUSTTRANSOPEN");
    expect(pack.sql("customer_invoices", ctx({}, "2026-12-31"))).toContain("FROM CUSTSETTLEMENT");
    expect(pack.sql("customer_invoices", ctx({}, "2026-12-31"))).not.toContain("CUSTTRANSOPEN");
    expect(pack.sql("stock_on_hand", ctx())).toContain("FROM INVENTSUM");
    expect(pack.sql("stock_on_hand", ctx({}, "2026-12-31"))).toContain("FROM INVENTTRANS");
    expect(pack.sql("vendor_invoices", ctx())).toContain("-X.AC AS AmountCur");
  });

  it("asks the schema of every table it reads, and lists the companies", () => {
    const used = new Set(Object.keys(full));
    for (const t of tablesOf(pack.companiesSql)) used.add(t);
    for (const t of used) expect(tables, t).toContain(t);
    assertOneSelect(pack.schemaSql);
    expect(outputs(pack.schemaSql)).toEqual(["table_name", "column_name"]);
    for (const t of tables) expect(pack.schemaSql).toContain(`N'${t}'`);
    assertOneSelect(pack.companiesSql);
    expect(outputs(pack.companiesSql)).toEqual(["code", "name", "currency"]);
  });

  it("declares one alias per table", () => {
    for (const o of OBJECT_IDS) for (const cutover of CUTOVERS) {
      for (const m of pack.sql(o, ctx({}, cutover))!.matchAll(/\b(?:FROM|JOIN)\s+([A-Z][A-Z0-9_]+)\s+([A-Z][A-Z0-9]*)\b/g)) expect(ALIASES[m[2]], `${o}: ${m[0]}`).toBe(m[1]);
    }
  });
});

describe("what differs between the versions", () => {
  it("AX 2009 reads names and dimensions from the record itself", () => {
    const sql = ax2009.sql("customers", ctx())!;
    expect(sql).toContain("C.NAME AS Name");
    expect(sql).toContain("N'Department=' + C.DIMENSION");
    expect(sql).toContain("N'CostCenter=' + C.DIMENSION2_");
    expect(sql).not.toContain("DIRPARTYTABLE");
    expect(ax2009.sql("ledger_balances", ctx())).toContain("FROM LEDGERTRANS LT");
  });
  it("AX 2009 takes a dimension a partner added only when the database shows it", () => {
    expect(ax2009.sql("customers", ctx())).not.toContain("DIMENSION4_");
    const schema = { ...fullSchema(ax2009) };
    schema.CUSTTABLE = [...schema.CUSTTABLE, "DIMENSION4_"];
    expect(ax2009.sql("customers", ctx(schema))).toContain("N'Dimension4=' + C.DIMENSION4_");
  });
  it("AX 2012 reads the address book, the shared chart of accounts and the general journal", () => {
    const sql = ax2012.sql("customers", ctx())!;
    expect(sql).toContain("LEFT JOIN DIRPARTYTABLE DP ON DP.RECID = C.PARTY");
    expect(sql).toContain("A1.VALIDFROM <= GETUTCDATE() AND A1.VALIDTO >= GETUTCDATE()");
    expect(sql).toContain("DIMENSIONATTRIBUTEVALUESETITEM");
    expect(ax2012.sql("main_accounts", ctx())).toContain("MA.LEDGERCHARTOFACCOUNTS IN (SELECT LG.CHARTOFACCOUNTS FROM LEDGER LG");
    expect(ax2012.sql("ledger_balances", ctx())).toContain("FROM GENERALJOURNALACCOUNTENTRY GE");
    expect(ax2012.sql("ledger_balances", ctx())).toContain("DIMENSIONATTRIBUTELEVELVALUEVIEW");
    expect(ax2012.sql("items", ctx())).toContain("ECORESPRODUCT");
  });
  it("AX 2012 keeps to one partition only when the database has partitions", () => {
    expect(ax2012.sql("customers", ctx())).not.toContain("PARTITION");
    const schema = { ...fullSchema(ax2012) };
    schema.CUSTTABLE = [...schema.CUSTTABLE, "PARTITION"];
    schema.DATAAREA = [...(schema.DATAAREA ?? []), "ID", "PARTITION"];
    expect(ax2012.sql("customers", ctx(schema))).toContain("C.PARTITION = (SELECT MIN(DA0.PARTITION) FROM DATAAREA DA0 WHERE DA0.ID IN (N'ceu', N'CEU'))");
  });
  it("AX 2012 takes the purchase line number from whichever column the database has", () => {
    const full = fullSchema(ax2012);
    expect(ax2012.sql("purchase_order_lines", ctx(full))).toContain("PL.LINENUMBER AS LineNumber");
    const old = { ...full, PURCHLINE: [...full.PURCHLINE.filter((c) => c !== "LINENUMBER"), "LINENUM"] };
    expect(ax2012.sql("purchase_order_lines", ctx(old))).toContain("PL.LINENUM AS LineNumber");
  });
});

describe("literals", () => {
  it("doubles a quote and marks the text as Unicode", () => expect(lit("O'Brien")).toBe("N'O''Brien'"));
  it("lists a company code as given, lower and upper", () => {
    expect(companyList("Dat")).toBe("N'Dat', N'dat', N'DAT'");
    expect(companyList(" ceu ")).toBe("N'ceu', N'CEU'");
    expect(companyList("120")).toBe("N'120'");
  });
  it("writes the day in a form every server language reads the same", () => {
    expect(asOf("2026-01-31")).toBe("CONVERT(datetime, '20260131', 112)");
    expect(asOf(null)).toContain("GETDATE()");
  });
});
