// Document types of journals, bills and payments (design 3.1, rule 11): data a workspace edits, never a code branch.
export const DOC_KINDS: Record<string, string[]> = { journal: ["general", "accrual"], bill: ["bill", "credit"], payment: ["receipt", "payment"] };

export type DocTypeValue = { object: string; kind: string; name: string; prefix: string; settings: Record<string, unknown>; required_fields: string[]; active: boolean; sort_order: number };

export function cleanDocType(b: Record<string, unknown>): { ok: true; value: DocTypeValue } | { ok: false; error: string } {
  const object = String(b.object ?? "");
  const kind = String(b.kind ?? "");
  if (!DOC_KINDS[object]?.includes(kind)) return { ok: false, error: "Unknown document kind" };
  const name = String(b.name ?? "").trim();
  if (!name || name.length > 60) return { ok: false, error: "Name is 1 to 60 characters" };
  const prefix = String(b.prefix ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(prefix) || prefix === "JE") return { ok: false, error: "Prefix is 2 to 10 capitals or digits, not JE" };
  const s = (b.settings && typeof b.settings === "object" ? b.settings : {}) as Record<string, unknown>;
  const settings: Record<string, unknown> =
    object === "journal" ? { approval: ["inherit", "always", "none"].includes(String(s.approval)) ? s.approval : "inherit", auto_reverse: s.auto_reverse === true }
    : object === "bill" ? { po_required: s.po_required === true } : {};
  const required = Array.isArray(b.required_fields) ? b.required_fields.filter((x): x is string => typeof x === "string" && /^[a-z_]{1,40}$/.test(x)).slice(0, 20) : [];
  return { ok: true, value: { object, kind, name, prefix, settings, required_fields: required, active: b.active !== false, sort_order: Math.max(0, Math.floor(Number(b.sort_order) || 0)) } };
}
