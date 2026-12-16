// Building blocks for the GP statements. GP keeps one SQL database per company (its name is INTERID in DYNAMICS..SY01500), so company tables are
// always addressed with three-part names, [COMPANYDB]..[RM00101], and the database name is checked before it is put in a statement.
import type { SourceSchema } from "../contract";

/** A database name GP can have as a company id: letters, digits and a few signs. Nothing that could end the name or the statement. */
export const DB_NAME = /^[A-Za-z0-9_$#@]{1,128}$/;

export function quoteDb(company: string): string {
  if (!DB_NAME.test(company)) throw new Error(`The company database "${company.slice(0, 40)}" has a name the migration will not use. Allowed: letters, digits and _ $ # @.`);
  return `[${company}]`;
}

export const tbl = (company: string, table: string): string => `${quoteDb(company)}..[${table}]`;

/** GP CHAR columns are blank padded, and "no value" is a run of blanks. */
export const text = (e: string): string => `NULLIF(LTRIM(RTRIM(${e})), '')`;
/** GP has no null date: 1900-01-01 means empty. Output is the ISO date. */
export const day = (e: string): string => `CASE WHEN ${e} IS NULL OR ${e} <= '19000101' THEN NULL ELSE CONVERT(varchar(10), ${e}, 23) END`;
/** The semicolon is written as CHAR(59) so no statement of this pack contains one: the bridge accepts exactly one statement. */
export const SEMI = "CHAR(59)";

/** 'YYYYMMDD' for a cut-over day, or null when there is none. Anything that is not a real calendar day is refused. */
export function cutoverLiteral(cutover: string | null): string | null {
  if (cutover == null || cutover === "") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cutover);
  if (!m) throw new Error(`The cut-over day "${cutover.slice(0, 20)}" is not a date (YYYY-MM-DD).`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1900) throw new Error(`The cut-over day "${cutover}" is not a real day.`);
  return `'${m[1]}${m[2]}${m[3]}'`;
}

/**
 * Is a column there? The schema comes from the database the bridge is connected to, which is not always the company database. A table the schema does
 * not mention is therefore not proof of anything: `sure` columns (long-standing GP columns) are then assumed, the rest are left out as NULL.
 */
export function present(schema: SourceSchema, table: string, column: string, sure = true): boolean {
  const cols = schema[table];
  return cols === undefined ? sure : cols.includes(column);
}
export const colOrNull = (schema: SourceSchema, table: string, alias: string, column: string, sure = true): string =>
  present(schema, table, column, sure) ? `${alias}.${column}` : "NULL";

// ---- account segments ------------------------------------------------------------------------------------------------------------------

const SEGMENTS = 10;
const seq = Array.from({ length: SEGMENTS }, (_, i) => i + 1);

/**
 * `seg`: one row with the name of each segment (SY00300: SGMTNUMB, SGMTNAME, MNSEGIND, confirmed against the public GP table reference) and the number of the main segment. `acc`: for every account index (GL00105) the main
 * account and the other segments written as "Name=Value;Name=Value", the form the common model uses for dimensions.
 */
export function accountCtes(company: string): string {
  const db = quoteDb(company);
  const names = seq.map((i) => `MAX(CASE WHEN SGMTNUMB = ${i} THEN RTRIM(SGMTNAME) END) AS N${i}`).join(", ");
  const main = `CASE ISNULL(g.MAINNO, 1) ${seq.map((i) => `WHEN ${i} THEN s.ACTNUMBR_${i}`).join(" ")} END`;
  const dims = seq.map((i) => `CASE WHEN ISNULL(g.MAINNO, 1) <> ${i} AND g.N${i} IS NOT NULL AND LTRIM(RTRIM(ISNULL(s.ACTNUMBR_${i}, ''))) <> '' THEN ${SEMI} + g.N${i} + '=' + LTRIM(RTRIM(s.ACTNUMBR_${i})) ELSE '' END`).join(" + ");
  return `seg AS (SELECT ${names}, MAX(CASE WHEN MNSEGIND = 1 THEN SGMTNUMB END) AS MAINNO FROM ${db}..[SY00300]), `
    + `acc AS (SELECT s.ACTINDX AS ACTINDX, ${text(main)} AS MAINACC, NULLIF(STUFF(${dims}, 1, 1, ''), '') AS DIMS FROM ${db}..[GL00105] s CROSS JOIN seg g)`;
}

/** Tables the pack reads, for the schema statement. */
export const GP_TABLES = [
  "GL00100", "GL00105", "GL40200", "SY00300", "SY40101", "GL20000", "GL30000", "SY03300", "RM00201", "PM00100", "IV40400", "IV40201", "IV40202", "IV40700",
  "RM00101", "PM00200", "IV00101", "IV00102", "IV00108", "CM00100", "SY01200", "SOP10100", "SOP10200", "POP10100", "POP10110", "RM20101", "PM20000",
  "POP10500", "MC020102", "MC020103", "MC40000",
] as const;

/**
 * `fy`, `btx`, `bal`: the net debit-less-credit balance per account index at the cut-over day. The fiscal year that holds the day comes from SY40101
 * (FSTFSCDY, LSTFSCDY, HISTORYR 0 = open, 1 = historical). A historical year is read from GL30000, an open year from GL20000, both for that year only
 * (OPENYEAR, HSTYEAR) and both with their balance-brought-forward entries. When two years are open and the later one has no brought-forward entry yet, the
 * earlier open year is added for balance sheet accounts. Without a cut-over day: the latest open year, whole.
 */
export function balanceCtes(company: string, cut: string | null): string {
  const db = quoteDb(company);
  const upTo = cut ? ` AND x.TRXDATE <= ${cut}` : "";
  const pick = cut
    ? `SELECT TOP 1 YEAR1 AS Y, HISTORYR AS H FROM ${db}..[SY40101] WHERE ${cut} BETWEEN FSTFSCDY AND LSTFSCDY ORDER BY YEAR1`
    : `SELECT TOP 1 YEAR1 AS Y, HISTORYR AS H FROM ${db}..[SY40101] WHERE HISTORYR = 0 ORDER BY YEAR1 DESC`;
  return `fy AS (${pick}), `
    + `prev AS (SELECT MAX(YEAR1) AS P FROM ${db}..[SY40101] WHERE HISTORYR = 0 AND YEAR1 < (SELECT Y FROM fy)), `
    + `hasbbf AS (SELECT COUNT(*) AS N FROM ${db}..[GL20000] WHERE OPENYEAR = (SELECT Y FROM fy) AND SOURCDOC = 'BBF'), `
    + `btx AS (`
    + `SELECT x.ACTINDX AS ACTINDX, x.DEBITAMT AS DEBITAMT, x.CRDTAMNT AS CRDTAMNT FROM ${db}..[GL20000] x CROSS JOIN fy WHERE fy.H = 0 AND x.OPENYEAR = fy.Y${upTo} `
    + `UNION ALL SELECT x.ACTINDX, x.DEBITAMT, x.CRDTAMNT FROM ${db}..[GL30000] x CROSS JOIN fy WHERE fy.H = 1 AND x.HSTYEAR = fy.Y${upTo} `
    + `UNION ALL SELECT x.ACTINDX, x.DEBITAMT, x.CRDTAMNT FROM ${db}..[GL20000] x JOIN ${db}..[GL00100] a ON a.ACTINDX = x.ACTINDX CROSS JOIN fy CROSS JOIN prev CROSS JOIN hasbbf `
    + `WHERE fy.H = 0 AND hasbbf.N = 0 AND a.PSTNGTYP = 0 AND x.OPENYEAR = prev.P), `
    + `bal AS (SELECT ACTINDX, SUM(DEBITAMT) - SUM(CRDTAMNT) AS NET FROM btx GROUP BY ACTINDX)`;
}
