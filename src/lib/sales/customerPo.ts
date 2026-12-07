// The customer's purchase order on a deal: what is captured, how it is checked, and how its one line reads. Pure (no
// server imports), so the form, the routes and the tests share it. Recording one marks the deal awarded through the
// existing won flow (customerPoServer.ts); nothing here knows about stages.

export type PoInput = { po_number: string; po_date: string | null; po_value: number | null; note: string | null };

export type CustomerPo = {
  id: string;
  opportunity_id: string;
  standard_quote_id: string | null;
  po_number: string;
  po_date: string | null;
  po_value: number | null;
  currency: string | null;
  note: string | null;
  file_name: string | null;
  has_file: boolean;
  created_at: string;
};

export const PO_LIMITS = { number: 80, note: 500, maxValue: 9_999_999_999_999 } as const;
export const PO_FILE_EXT = ["pdf", "png", "jpg", "jpeg", "webp", "xlsx", "xls", "csv", "doc", "docx", "eml", "msg"] as const;
export const PO_FILE_MAX_BYTES = 15 * 1024 * 1024;

const isRealDate = (v: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** The first number in a text such as "SAR 1,250,000.50" (what the AI summary found), or null. */
export function numberFromText(text: string | null | undefined): number | null {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(text ?? "");
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** A date written by a person or the AI to yyyy-mm-dd, only when it already is one; otherwise null (the form asks). */
export const isoDateOrNull = (v: string | null | undefined): string | null => (v && isRealDate(v.trim()) ? v.trim() : null);

export function parsePoInput(raw: Record<string, unknown> | null | undefined): { ok: true; value: PoInput } | { ok: false; error: string } {
  const r = raw ?? {};
  const number = typeof r.po_number === "string" ? r.po_number.trim() : "";
  if (!number) return { ok: false, error: "Enter the PO number." };
  if (number.length > PO_LIMITS.number) return { ok: false, error: `The PO number is too long (${PO_LIMITS.number} characters at most).` };

  let date: string | null = null;
  if (r.po_date !== undefined && r.po_date !== null && String(r.po_date).trim() !== "") {
    const d = String(r.po_date).trim();
    if (!isRealDate(d)) return { ok: false, error: "The PO date must be a real date (YYYY-MM-DD)." };
    date = d;
  }

  let value: number | null = null;
  if (r.po_value !== undefined && r.po_value !== null && String(r.po_value).trim() !== "") {
    const n = Number(String(r.po_value).replace(/,/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > PO_LIMITS.maxValue) return { ok: false, error: "The PO value must be a number, zero or more." };
    value = Math.round(n * 100) / 100;
  }

  const note = typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, PO_LIMITS.note) : null;
  return { ok: true, value: { po_number: number, po_date: date, po_value: value, note } };
}

const fmtDate = (iso: string): string => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

/** "PO 4500123 · 3 Dec 2026 · SAR 1,200,000" (the one line the deal, the quote and the change history show). */
export function poLine(po: Pick<CustomerPo, "po_number" | "po_date" | "po_value" | "currency">): string {
  const money = po.po_value === null || po.po_value === undefined ? null : `${po.currency ? `${po.currency} ` : ""}${po.po_value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return [`PO ${po.po_number}`, po.po_date ? fmtDate(po.po_date) : null, money].filter(Boolean).join(" · ");
}
