import type { Scalar } from "../contract";
import type { StepDef } from "./types";

// Values a person must not see in full (a bank account number, an IBAN): only their last four characters leave the server. Pure. The plan keeps the real
// values, so "differs" is still decided on them; only what is shown goes through here.

type Masking = Pick<Extract<StepDef, { kind: "entity" }>, "entity"> | { entity?: { masked?: string[] } } | null | undefined;

const DOTS = "••••";
/** At least this long before the last four characters are shown: a short value would be shown almost whole. */
const SHOW_FROM = 6;

const patterns = (step: Masking): RegExp[] => (step?.entity?.masked ?? []).map((p) => new RegExp(p, "i"));

/** `•••• 1234`; a value under six characters shows only dots; an empty value stays empty. */
export function maskValue(v: Scalar | undefined): string {
  const s = v === null || v === undefined ? "" : String(v).trim();
  if (!s) return "";
  return s.length < SHOW_FROM ? DOTS : `${DOTS} ${s.slice(-4)}`;
}

export const isMasked = (step: Masking, field: string): boolean => patterns(step).some((re) => re.test(field));

/** The row as it may be shown: every masked field through maskValue, the rest as it is. */
export function maskRow<T extends Record<string, unknown>>(step: Masking, row: T): T {
  const res = patterns(step);
  if (!res.length) return row;
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, res.some((re) => re.test(k)) ? maskValue(v as Scalar) : v])) as T;
}

/** The item has masked fields: its rows are never exported or downloaded. */
export const hasMasked = (step: Masking): boolean => patterns(step).length > 0;
