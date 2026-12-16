import type { ReadContext, SourceSchema } from "../contract";

// How NAV and Business Central on-premises name things in SQL Server, and the small pieces every statement of the two packs is built from.
// Nothing here was run against a server: the statements are checked for their shape only (nav.test.ts).

/** Base Application of Business Central: from version 15 its id is part of every table name. */
export const BASE_APP = "437dbf0e-84ff-417a-965d-ed2bb9650972";

// NAV 2013 and later replace . " \ / ' % ] [ by _ in table and column names; NAV 2009 and earlier leave % ] [ alone. Both spellings are tried.
const BAD_NEW = /[."\\/'%\][]/g;
const BAD_OLD = /[."\\/']/g;
export const conv = (s: string): string => s.replace(BAD_NEW, "_");
export const convOld = (s: string): string => s.replace(BAD_OLD, "_");

const CONTROL = /[\u0000-\u001f\u007f]/;

/** A SQL Server identifier in brackets. The company name ends up here, so it is the one place that must not let anything through. */
export function ident(name: string): string {
  if (!name || name.length > 128 || CONTROL.test(name)) throw new Error("This name cannot be used in the old database");
  return `[${name.replace(/]/g, "]]")}]`;
}

/** The day after the cutover as a datetime, or null. Closing dates (23:59:59 of the day) stay inside. */
export function dayAfter(cutover: string | null): string | null {
  if (cutover === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutover)) throw new Error("The cutover date must be YYYY-MM-DD");
  return `DATEADD(day, 1, CONVERT(datetime, '${cutover.replace(/-/g, "")}', 112))`;
}

export type NameStyle = "plain" | "app";

/** One table of one company as this database really has it. */
export class Tbl {
  constructor(readonly sql: string, private readonly cols: ReadonlySet<string>, readonly style: NameStyle) {}
  /** The SQL column of a NAV field ("No." -> [No_]), or null when the database has no such column. */
  col(field: string): string | null {
    for (const c of [conv(field), convOld(field)]) if (this.cols.has(c.toUpperCase())) return ident(c);
    return null;
  }
  has(field: string): boolean {
    return this.col(field) !== null;
  }
  /** alias.[Column] of the first field that exists, else `fallback`. */
  v(alias: string, fields: string | string[], fallback = "NULL"): string {
    for (const f of typeof fields === "string" ? [fields] : fields) {
      const c = this.col(f);
      if (c) return `${alias}.${c}`;
    }
    return fallback;
  }
  /** Like v, with the output name: the NAV field name as the client knows it. */
  out(alias: string, fields: string | string[], name?: string): string {
    return `${this.v(alias, fields)} AS ${ident(name ?? (typeof fields === "string" ? fields : fields[0]))}`;
  }
}

export class Db {
  constructor(private readonly company: string, private readonly schema: SourceSchema, private readonly styles: NameStyle[]) {
    ident(company);
  }
  /** [Company$Table] or [Company$Table$<base app id>], whichever exists. */
  table(table: string): Tbl | null {
    for (const style of this.styles) {
      for (const prefix of new Set([conv(this.company), convOld(this.company)])) {
        // The spelling of the name is ours, not the upper-cased key: a database with a case-sensitive collation needs the real one.
        const name = `${prefix}$${conv(table)}${style === "app" ? `$${BASE_APP}` : ""}`;
        const cols = this.schema[name.toUpperCase()];
        if (cols) return new Tbl(ident(name), new Set(cols.map((c) => c.toUpperCase())), style);
      }
    }
    return null;
  }
}

export const openDb = (ctx: ReadContext, styles: NameStyle[]): Db => new Db(ctx.company, ctx.schema, styles);

/** "Code=Value;Code=Value" from rows of a dimension table that match `where` (alias d), in the order of the dimension code. Empty text when there are none. */
export function dimText(t: Tbl, where: string): string | null {
  const code = t.col("Dimension Code");
  const value = t.col("Dimension Value Code");
  if (!code || !value) return null;
  // FOR XML PATH with TYPE and value() gives the text back unescaped (a code may hold & or <). Works from SQL Server 2005.
  // NCHAR(59) is the semicolon: the statement itself must not contain one.
  return (
    `COALESCE(STUFF((SELECT NCHAR(59) + d.${code} + N'=' + d.${value} FROM ${t.sql} d WHERE ${where} AND d.${value} <> N'' ORDER BY d.${code} ` +
    `FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 1, N''), N'')`
  );
}

/** schemaSql: every table of every company whose name ends on one of the tables a pack reads, in both name styles. */
export function schemaSql(tables: string[]): string {
  const tails = [...tables.map((t) => `$${conv(t)}`), ...tables.map((t) => `$${conv(t)}$${BASE_APP}`)];
  const list = tails.map((s, i) => `SELECT N'${s.replace(/'/g, "''")}'${i === 0 ? " AS s" : ""}`).join(" UNION ALL ");
  return `SELECT c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name FROM INFORMATION_SCHEMA.COLUMNS c INNER JOIN (${list}) t ON RIGHT(c.TABLE_NAME, LEN(t.s)) = t.s`;
}
