// The commercial fields of a purchase order (migration 0290), cleaned the same way by every write path.

export const PO_TEXT_LIMITS = {
  delivery_terms: 200,
  payment_terms: 200,
  delivery_period: 100,
  currency: 3,
  remarks: 2000,
  entity_id: 64,
  buyer_id: 36,
} as const;

export const PO_MONEY_KEYS = ["discount", "other_charges", "tax_amount"] as const;

export const PO_COMMERCIAL_KEYS: readonly string[] = [...Object.keys(PO_TEXT_LIMITS), ...PO_MONEY_KEYS];

const MAX_MONEY = 9_999_999_999.99;

export type CleanResult = { ok: true; patch: Record<string, string | number | null> } | { ok: false; error: string };

/** Only the keys present in `body` are returned; an empty value clears the field (null). */
export function cleanPoCommercial(body: Record<string, unknown>): CleanResult {
  const patch: Record<string, string | number | null> = {};
  for (const [key, max] of Object.entries(PO_TEXT_LIMITS)) {
    if (!(key in body) || body[key] === undefined) continue;
    const raw = body[key];
    if (raw !== null && typeof raw !== "string") return { ok: false, error: `${key} must be text` };
    let value = (raw ?? "").trim();
    if (key === "currency") value = value.toUpperCase();
    if (value.length > max) return { ok: false, error: `${key} is longer than ${max} characters` };
    if (value && key === "currency" && !/^[A-Z]{3}$/.test(value)) return { ok: false, error: "currency must be a three-letter code" };
    patch[key] = value || null;
  }
  for (const key of PO_MONEY_KEYS) {
    if (!(key in body) || body[key] === undefined) continue;
    const raw = body[key];
    if (raw === null || raw === "") { patch[key] = null; continue; }
    const value = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
    if (!Number.isFinite(value) || value < 0 || value > MAX_MONEY) return { ok: false, error: `${key} must be a number of zero or more` };
    patch[key] = Math.round(value * 100) / 100;
  }
  return { ok: true, patch };
}

/** The same patch without nulls: an insert that names no new column still works while 0290 is pending. */
export function withoutEmpty(patch: Record<string, string | number | null>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null)) as Record<string, string | number>;
}
