// Dimensions travel as one text per record ("Department=010;CostCenter=200"). Finance & Operations wants them as a display value in the
// order of a format the client sets up under General ledger > Chart of accounts > Dimensions > Financial dimension configuration for
// integrating applications: "MainAccount-Department-CostCenter" for a ledger account, "Department-CostCenter" for default dimensions.

export type DimFormat = { name: string; delimiter: string; segments: string[] };

/** A problem of one record: it is not sent, and the message goes back with the result. */
export class RecordError extends Error {}

export const MAIN = "MainAccount";

export function parseDims(text: unknown): [string, string][] {
  if (typeof text !== "string" || !text.trim()) return [];
  const out: [string, string][] = [];
  for (const part of text.split(";")) {
    const at = part.indexOf("=");
    if (at < 1) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name && value) out.push([name, value]);
  }
  return out;
}

/** UNVERIFIED: the delimiter is one character chosen in the new system; dimension names hold only letters, digits and underscores, so the first other character is it. */
export function parseFormat(name: string, text: string): DimFormat {
  const m = /[^A-Za-z0-9_]/.exec(text);
  const delimiter = m ? m[0] : "-";
  return { name, delimiter, segments: text.split(delimiter).map((s) => s.trim()).filter(Boolean) };
}

// UNVERIFIED: a delimiter inside a value is written with a backslash in front.
const esc = (v: string, d: string): string => v.split("\\").join("\\\\").split(d).join("\\" + d);

function fill(fmt: DimFormat, account: string | null, dims: [string, string][]): string {
  const left = new Map(dims.map(([n, v]) => [n.toLowerCase(), v] as const));
  const parts = fmt.segments.map((s) => {
    if (s.toLowerCase() === MAIN.toLowerCase()) return esc(account ?? "", fmt.delimiter);
    const v = left.get(s.toLowerCase());
    left.delete(s.toLowerCase());
    return v === undefined ? "" : esc(v, fmt.delimiter);
  });
  if (left.size) {
    const missing = dims.filter(([n]) => left.has(n.toLowerCase())).map(([n]) => n).join(", ");
    throw new RecordError(`Dimension ${missing} is not in the format "${fmt.name}" of the new system (${fmt.segments.join(fmt.delimiter)})`);
  }
  return parts.join(fmt.delimiter);
}

/** Main account with its dimensions, for example "110180-010-200". */
export function ledgerDisplay(fmt: DimFormat | null, account: string, dims: [string, string][]): string {
  if (!fmt) {
    if (!dims.length) return account;
    throw new RecordError("The new system has no active ledger dimension format, so dimensions cannot be sent. Set it up under Financial dimension configuration for integrating applications");
  }
  if (!fmt.segments.some((s) => s.toLowerCase() === MAIN.toLowerCase())) throw new RecordError(`The format "${fmt.name}" of the new system has no ${MAIN} part`);
  return fill(fmt, account, dims);
}

/** Dimensions without an account, for example "010-200". Null when the record has none. */
export function defaultDisplay(fmt: DimFormat | null, dims: [string, string][]): string | null {
  if (!dims.length) return null;
  if (!fmt) throw new RecordError("The new system has no active default dimension format, so dimensions cannot be sent. Set it up under Financial dimension configuration for integrating applications");
  return fill(fmt, null, dims);
}
