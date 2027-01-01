// Bank statement CSV -> lines (design 10). Pure. The user maps the file's columns once per bank account; the map is kept on the
// bank account. A line's fingerprint (date, amount, description, running balance, and its repeat number inside the file) is
// what makes a second import of the same file add nothing.

export type ImportMap = {
  date: string; description?: string; reference?: string; amount?: string; debit?: string; credit?: string; balance?: string;
  dateFormat: "dmy" | "mdy" | "ymd";
};
export type StatementLine = { line_date: string; description: string | null; reference: string | null; amount: number; balance: number | null; fingerprint: string };

const norm = (s: string) => s.trim().toLowerCase();

/** "1,234.50", "(1,234.50)", "1234.50-", "SAR -12" -> number; blank -> null; anything else -> NaN. */
export function parseAmount(raw: string | undefined | null): number | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s || s === "-") return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
  s = s.replace(/[A-Za-z\s]/g, "").replace(/,/g, "");
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^\d+(\.\d+)?$/.test(s)) return Number.NaN;
  const n = Number(s);
  return neg ? -n : n;
}

/** A date in the chosen order with / - or . between the parts; ISO dates are read whatever the order. -> YYYY-MM-DD or null. */
export function parseDate(raw: string | undefined | null, fmt: ImportMap["dateFormat"]): string | null {
  const s = String(raw ?? "").trim().slice(0, 10);
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const parts = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(s);
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
  else if (parts) {
    const [a, b, c] = [+parts[1], +parts[2], +parts[3]];
    if (fmt === "ymd") { y = a; m = b; d = c; } else if (fmt === "mdy") { m = a; d = b; y = c; } else { d = a; m = b; y = c; }
    if (y < 100) y += 2000;
  } else return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

/** The file's rows (first row = headers) through the map. Lines with no amount are skipped; a bad date or amount is reported. */
export function parseStatement(rows: string[][], map: ImportMap): { lines: StatementLine[]; errors: { row: number; reason: string }[] } {
  const lines: StatementLine[] = [];
  const errors: { row: number; reason: string }[] = [];
  if (rows.length < 2) return { lines, errors: [{ row: 1, reason: "The file has no lines" }] };
  const head = rows[0].map(norm);
  const col = (name?: string) => (name ? head.indexOf(norm(name)) : -1);
  const c = { date: col(map.date), desc: col(map.description), ref: col(map.reference), amount: col(map.amount), debit: col(map.debit), credit: col(map.credit), balance: col(map.balance) };
  if (c.date < 0) return { lines, errors: [{ row: 1, reason: "Choose the date column" }] };
  if (c.amount < 0 && c.debit < 0 && c.credit < 0) return { lines, errors: [{ row: 1, reason: "Choose the amount column, or debit and credit" }] };
  const seen = new Map<string, number>();
  rows.slice(1).forEach((r, i) => {
    const rowNum = i + 2;
    if (r.every((x) => !String(x ?? "").trim())) return;
    const date = parseDate(r[c.date], map.dateFormat);
    if (!date) { errors.push({ row: rowNum, reason: "Date not recognised" }); return; }
    let amount: number | null;
    if (c.amount >= 0) amount = parseAmount(r[c.amount]);
    else {
      const out = c.debit >= 0 ? parseAmount(r[c.debit]) : null;
      const inn = c.credit >= 0 ? parseAmount(r[c.credit]) : null;
      amount = out == null && inn == null ? null : Math.abs(inn ?? 0) - Math.abs(out ?? 0);
    }
    if (amount == null || amount === 0) return;
    if (Number.isNaN(amount)) { errors.push({ row: rowNum, reason: "Amount not recognised" }); return; }
    const balance = c.balance >= 0 ? parseAmount(r[c.balance]) : null;
    if (balance != null && Number.isNaN(balance)) { errors.push({ row: rowNum, reason: "Balance not recognised" }); return; }
    const description = c.desc >= 0 ? String(r[c.desc] ?? "").trim().slice(0, 500) || null : null;
    const reference = c.ref >= 0 ? String(r[c.ref] ?? "").trim().slice(0, 120) || null : null;
    const amt = Math.round(amount * 1000) / 1000;
    const base = `${date}|${amt.toFixed(3)}|${(description ?? "").toLowerCase()}|${balance == null ? "" : balance.toFixed(3)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    lines.push({ line_date: date, description, reference, amount: amt, balance, fingerprint: n === 1 ? base : `${base}#${n}` });
  });
  return { lines, errors };
}
