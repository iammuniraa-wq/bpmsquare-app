import { CURRENCIES, isCurrencyCode } from "@/lib/currency";

/** Minor-unit digits of a currency code (three for KWD, BHD, OMR). */
export const decimalsOf = (code: string | null | undefined): number => (isCurrencyCode(code) ? CURRENCIES[code].decimals : 2);

/** Rounds to the currency's minor unit, away from floating noise. Every amount is rounded before it reaches SQL. */
export function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((n + Math.sign(n) * Number.EPSILON) * f) / f;
}

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** An amount with its currency's minor unit and grouping, no symbol. Safe on server and client. */
export function money(v: unknown, currency: string | null | undefined, blankZero = false): string {
  const n = Number(v ?? 0);
  if (blankZero && n === 0) return "";
  const d = decimalsOf(currency);
  const locale = isCurrencyCode(currency) ? CURRENCIES[currency].locale : "en-US";
  return n.toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
}
