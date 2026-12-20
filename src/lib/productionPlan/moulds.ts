// The fields of a mould a request may set, cleaned. An explicit list: nothing else in the body is ever read (bpmsquarecore §3b).

export type MouldFields = { name?: string; kind?: string; accepts?: string[]; capacity_hours?: number; erp_id?: string | null; sort_order?: number; active?: boolean };

const KIND_SUGGESTIONS = ["Hollow-core line", "Tilt table", "Bay"] as const;
export { KIND_SUGGESTIONS };

/** `accepts` typed as "IPL, spl ,PP" or sent as a list: trimmed, upper-cased, no repeats. */
export function parseAccepts(v: unknown): string[] {
  const list = Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,;\n]/) : [];
  return [...new Set(list.map((x) => x.trim().toUpperCase()).filter((x) => x && x.length <= 30))].slice(0, 40);
}

export function mouldFields(body: Record<string, unknown>, create: boolean): { ok: true; value: MouldFields } | { ok: false; error: string } {
  const out: MouldFields = {};
  if ("name" in body || create) {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return { ok: false, error: "A mould needs a name" };
    out.name = name;
  }
  if ("kind" in body || create) {
    const kind = typeof body.kind === "string" ? body.kind.trim().slice(0, 60) : "";
    if (!kind) return { ok: false, error: "Say what kind of mould it is" };
    out.kind = kind;
  }
  if ("accepts" in body) out.accepts = parseAccepts(body.accepts);
  if ("capacity_hours" in body || create) {
    const h = body.capacity_hours === undefined ? 8 : Number(body.capacity_hours);
    if (!Number.isFinite(h) || h <= 0 || h > 48) return { ok: false, error: "Hours per day must be between 0 and 48" };
    out.capacity_hours = Math.round(h * 100) / 100;
  }
  if ("erp_id" in body) out.erp_id = typeof body.erp_id === "string" && body.erp_id.trim() ? body.erp_id.trim().slice(0, 60) : null;
  if ("sort_order" in body) {
    const n = Number(body.sort_order);
    if (!Number.isInteger(n) || n < 0 || n > 10_000) return { ok: false, error: "Order must be a whole number" };
    out.sort_order = n;
  }
  if ("active" in body) out.active = body.active === true;
  return { ok: true, value: out };
}
