// Money is added as whole millionths in a BigInt, never as floats: 0.1 + 0.2 must be 0.3 in a client's ledger.

export const SCALE = 6;
const UNIT = BigInt(10) ** BigInt(SCALE);
const ZERO = BigInt(0);

/** A finite number as whole millionths. Anything finer than a millionth is rounded half away from zero. */
export function toUnits(n: number): bigint {
  if (!Number.isFinite(n)) return ZERO;
  // toFixed switches to exponent form from 1e21; no ledger amount is that large, and whole numbers are exact there anyway.
  if (Math.abs(n) >= 1e21) return BigInt(Math.round(n)) * UNIT;
  const s = n.toFixed(SCALE);
  const neg = s.startsWith("-");
  const [whole, frac = ""] = (neg ? s.slice(1) : s).split(".");
  const units = BigInt(whole) * UNIT + BigInt(frac.padEnd(SCALE, "0"));
  return neg ? -units : units;
}

export function fromUnits(u: bigint): number {
  const neg = u < ZERO;
  const abs = neg ? -u : u;
  const frac = (abs % UNIT).toString().padStart(SCALE, "0");
  return Number(`${neg ? "-" : ""}${abs / UNIT}.${frac}`);
}

export function sumUnits(values: Iterable<number | null | undefined>): bigint {
  let total = ZERO;
  for (const v of values) if (typeof v === "number") total += toUnits(v);
  return total;
}

/** Exact sum of decimal amounts. */
export const sum = (values: Iterable<number | null | undefined>): number => fromUnits(sumUnits(values));

/** a - b, exact. */
export const minus = (a: number, b: number): number => fromUnits(toUnits(a) - toUnits(b));

/** True when two amounts differ by less than `tolerance` (0.01 = one cent). */
export function same(a: number, b: number, tolerance = 0.01): boolean {
  const d = toUnits(a) - toUnits(b);
  return (d < ZERO ? -d : d) < toUnits(tolerance);
}

/** A number as plain decimal text without exponent or trailing zeros: 10000.50 -> "10000.5". Used in record keys, so it must not change between read and check. */
export function plain(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Math.abs(n) >= 1e21) return String(n);
  const s = n.toFixed(SCALE);
  const cut = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  return cut === "-0" ? "0" : cut;
}

/** Rounds half away from zero to `decimals` places (0 to 6), exactly. */
export function roundTo(n: number, decimals: number): number {
  const d = Math.min(SCALE, Math.max(0, Math.trunc(decimals)));
  const step = BigInt(10) ** BigInt(SCALE - d);
  const u = toUnits(n);
  const abs = u < ZERO ? -u : u;
  const q = (abs + step / BigInt(2)) / step * step;
  return fromUnits(u < ZERO ? -q : q);
}

const NO_DECIMALS = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE_DECIMALS = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

/** How many decimals a currency has. Unknown: 6, so an amount keeps the decimals it came with. */
export function currencyDecimals(code: string | null | undefined): number {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return SCALE;
  return THREE_DECIMALS.has(c) ? 3 : NO_DECIMALS.has(c) ? 0 : 2;
}

/** An amount rounded to the decimals of its currency. */
export const roundMoney = (n: number, currency: string | null | undefined): number => roundTo(n, currencyDecimals(currency));
