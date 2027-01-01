// fin_books.settings (design 3.1), read through one function that fills the defaults.

export type FinanceSettings = {
  controller_user_ids: string[];
  allow_own_approval: boolean;
  journal_approval: "always" | "none";
  default_terms_days: number;
  match: { qty_pct: number; price_pct: number };
  dunning_days: [number, number, number];
  foreign_currencies: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: unknown, d: number, min = 0, max = 100000) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : d);

export function readFinanceSettings(raw: unknown): FinanceSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = (s.match && typeof s.match === "object" ? s.match : {}) as Record<string, unknown>;
  const d = Array.isArray(s.dunning_days) && s.dunning_days.length === 3 && s.dunning_days.every((x) => typeof x === "number" && x >= 0)
    ? (s.dunning_days as [number, number, number]) : [7, 21, 45] as [number, number, number];
  return {
    controller_user_ids: Array.isArray(s.controller_user_ids) ? s.controller_user_ids.filter((x): x is string => typeof x === "string" && UUID.test(x)) : [],
    allow_own_approval: s.allow_own_approval === true,
    journal_approval: s.journal_approval === "none" ? "none" : "always",
    default_terms_days: Math.round(num(s.default_terms_days, 30, 0, 365)),
    match: { qty_pct: num(m.qty_pct, 0, 0, 100), price_pct: num(m.price_pct, 2, 0, 100) },
    dunning_days: d,
    foreign_currencies: Array.isArray(s.foreign_currencies) ? s.foreign_currencies.filter((x): x is string => typeof x === "string" && /^[A-Z]{3}$/.test(x)) : [],
  };
}

/** Finance controllers approve, reverse, close and override (design 14.1). Workspace admins always are. */
export function isFinanceController(userId: string, role: string, settings: FinanceSettings): boolean {
  return role === "admin" || settings.controller_user_ids.includes(userId);
}
