// Exchange rates (design 12). Pure. A rate is base currency for one unit of the foreign currency on a date; the rate for a
// day is the latest one on or before it.

export type RateIn = { currency: string; rate_date: string; rate: number };

export function cleanRate(b: Record<string, unknown>, baseCurrency: string): { ok: true; value: RateIn } | { ok: false; error: string } {
  const currency = typeof b.currency === "string" ? b.currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Currency is a three-letter code" };
  if (currency === baseCurrency) return { ok: false, error: "The base currency needs no rate" };
  const rate_date = typeof b.rate_date === "string" ? b.rate_date.trim().slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rate_date) || Number.isNaN(Date.parse(rate_date))) return { ok: false, error: "Choose the date of the rate" };
  const rate = Number(b.rate);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1e9) return { ok: false, error: "The rate must be a positive number" };
  return { ok: true, value: { currency, rate_date, rate: Math.round(rate * 1e8) / 1e8 } };
}

/** The rate for `currency` on `day`: the latest on or before it, else null. */
export function rateOn(rates: RateIn[], currency: string, day: string): number | null {
  let best: RateIn | null = null;
  for (const r of rates) if (r.currency === currency && r.rate_date <= day && (!best || r.rate_date > best.rate_date)) best = r;
  return best ? best.rate : null;
}
