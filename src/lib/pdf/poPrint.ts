// Settings > PDF documents > Purchase order (tenants.config.po_print): the words and names a printed PO carries. Pure.

export type PoApproval = { label: string; name: string };
export type PoPrintSettings = { note?: string; note_ar?: string; terms?: string[]; footer?: string; approvals?: PoApproval[] };

export const PO_PRINT_LIMITS = { approvals: 6, label: 40, name: 60, terms: 10, term: 300, note: 300 } as const;

export const PO_PRINT_DEFAULTS = {
  note: "The P.O. number must appear on all related correspondence, shipping papers and invoices.",
  terms: [
    "Please confirm receipt of this purchase order and the delivery date.",
    "Goods must match the description, quantity and quality stated in this order.",
    "Deliveries must include a delivery note quoting the P.O. number.",
    "Invoices without the P.O. number may be returned unpaid.",
  ],
  footer: "This is a computer-generated document. No signature is required.",
} as const;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max).trim() : "");

/** What is stored: trimmed, cut to the limits, empty values left out. null = nothing to store. */
export function sanitizePoPrint(input: unknown): PoPrintSettings | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const out: PoPrintSettings = {};
  const note = text(raw.note, PO_PRINT_LIMITS.note);
  const noteAr = text(raw.note_ar, PO_PRINT_LIMITS.note);
  const footer = text(raw.footer, PO_PRINT_LIMITS.note);
  if (note) out.note = note;
  if (noteAr) out.note_ar = noteAr;
  if (footer) out.footer = footer;
  if (Array.isArray(raw.terms)) {
    const terms = raw.terms.map((t) => text(t, PO_PRINT_LIMITS.term)).filter(Boolean).slice(0, PO_PRINT_LIMITS.terms);
    if (terms.length) out.terms = terms;
  }
  if (Array.isArray(raw.approvals)) {
    const approvals = raw.approvals
      .map((a) => {
        const row = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
        return { label: text(row.label, PO_PRINT_LIMITS.label), name: text(row.name, PO_PRINT_LIMITS.name) };
      })
      .filter((a) => a.label || a.name)
      .slice(0, PO_PRINT_LIMITS.approvals);
    if (approvals.length) out.approvals = approvals;
  }
  return Object.keys(out).length ? out : null;
}

export type ResolvedPoPrint = { note: string; note_ar: string; terms: string[]; footer: string; approvals: PoApproval[] };

export function resolvePoPrint(stored: unknown): ResolvedPoPrint {
  const s = sanitizePoPrint(stored) ?? {};
  return {
    note: s.note ?? PO_PRINT_DEFAULTS.note,
    note_ar: s.note_ar ?? "",
    terms: s.terms ?? [...PO_PRINT_DEFAULTS.terms],
    footer: s.footer ?? PO_PRINT_DEFAULTS.footer,
    approvals: s.approvals ?? [],
  };
}
