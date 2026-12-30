export type DocObject = "delivery" | "receipt";

export const DOC_KINDS_BY_OBJECT: Record<DocObject, { kind: string; label: string }[]> = {
  delivery: [{ kind: "standard", label: "Delivery" }, { kind: "no_order", label: "Sample / free of charge" }, { kind: "supplier_return", label: "Return to supplier" }],
  receipt: [{ kind: "purchase", label: "Purchase receipt" }, { kind: "customer_return", label: "Customer return" }, { kind: "other", label: "Other receipt" }],
};

export type DocTypeSettings = {
  pick_step?: boolean; pack_step?: boolean; pod_step?: boolean; invoice_relevant?: boolean;
  over_pct?: number; under_pct?: number; quality_hold?: boolean;
};

export type DocTypeInput = { object: DocObject; kind: string; name: string; prefix: string; settings: DocTypeSettings; is_default: boolean; active: boolean };

const FLAGS = ["pick_step", "pack_step", "pod_step", "invoice_relevant", "quality_hold"] as const;

export function cleanDocType(body: unknown): { ok: true; value: DocTypeInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const object = b.object === "delivery" || b.object === "receipt" ? b.object : null;
  if (!object) return { ok: false, error: "Choose delivery or receipt" };
  const kind = DOC_KINDS_BY_OBJECT[object].find((k) => k.kind === b.kind)?.kind;
  if (!kind) return { ok: false, error: "Choose what this type is for" };
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) return { ok: false, error: "Name is required" };
  const prefix = String(b.prefix ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(prefix)) return { ok: false, error: "Prefix: 2 to 10 letters or digits, starting with a letter" };
  const raw = (b.settings ?? {}) as Record<string, unknown>;
  const settings: DocTypeSettings = {};
  for (const f of FLAGS) if (typeof raw[f] === "boolean") settings[f] = raw[f] as boolean;
  for (const f of ["over_pct", "under_pct"] as const) {
    const n = Number(raw[f]);
    if (raw[f] !== undefined && raw[f] !== "" && Number.isFinite(n)) settings[f] = Math.max(0, Math.min(100, n));
  }
  return { ok: true, value: { object, kind, name, prefix, settings, is_default: b.is_default === true, active: b.active !== false } };
}
