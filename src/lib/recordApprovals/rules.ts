// An optional approval on one record: a drawing revision or an estimate's price (migration 0280, the flow of config.contract_project_flow).
// PURE. Nobody has to ask. Once somebody was asked, the record waits for the answer, and a rejection holds it until something changes. The asked
// person answers in the app, or whoever may edit the record writes the answer down ("Approved by X, on the phone, recorded by Y").

export const APPROVAL_TARGETS = { drawings: "drawing_revision", estimates: "estimate_price" } as const;
export type ApprovalTarget = keyof typeof APPROVAL_TARGETS;
export const isApprovalTarget = (v: unknown): v is ApprovalTarget => typeof v === "string" && v in APPROVAL_TARGETS;

export const VIA_LABEL = { app: "In BPMSquare", phone: "Phone", whatsapp: "WhatsApp", email: "Email", in_person: "In person" } as const;
export type Via = keyof typeof VIA_LABEL;
/** How an answer can have reached the person who writes it down. */
export const RECORD_VIAS = ["phone", "whatsapp", "email", "in_person"] as const;

export type ApprovalRequestRow = {
  id: string; object_type: string; object_id: string; kind: string; proposed_value: string; reason: string | null; requested_by: string; status: string;
  asked_of: string | null; decided_by: string | null; decided_at: string | null; decision_comment: string | null; decided_name: string | null;
  decided_via: string | null; decided_on: string | null; recorded_by: string | null; proof_path: string | null; proof_name: string | null; created_at: string;
};

export type ApprovalView = {
  id: string;
  status: "pending" | "approved" | "rejected";
  /** Who was asked, or whose answer it is. */
  who: string;
  requestedBy: string | null;
  /** When it was asked (pending) or answered. ISO date or timestamp. */
  at: string | null;
  via: string | null;
  recordedBy: string | null;
  note: string | null;
  comment: string | null;
  proof: boolean;
  /** The record changed after the answer (an estimate's price): the answer no longer stands. */
  stale: boolean;
  /** The person looking is the one who was asked. */
  mine: boolean;
};

/** The value an estimate's approval is tied to: its price, to the halala. Null = nothing to approve yet. */
export const priceKey = (price: number | null | undefined): string | null => (typeof price === "number" && Number.isFinite(price) && price > 0 ? price.toFixed(2) : null);

/**
 * The approval that stands for what the record is now. A drawing's is tied to the revision, so a new revision starts without one; an estimate's
 * latest answer stays visible after the price moved, marked stale.
 */
export function standingApproval(rows: readonly ApprovalRequestRow[], target: ApprovalTarget, key: string | null): { row: ApprovalRequestRow; stale: boolean } | null {
  const live = rows.filter((r) => r.kind === APPROVAL_TARGETS[target] && ["pending", "approved", "rejected"].includes(r.status)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (target === "drawings") { const row = live.find((r) => r.proposed_value === key); return row ? { row, stale: false } : null; }
  const row = live[0];
  return row ? { row, stale: row.proposed_value !== key } : null;
}

export function approvalView(found: { row: ApprovalRequestRow; stale: boolean } | null, nameOf: (id: string | null) => string | null, userId: string): ApprovalView | null {
  if (!found) return null;
  const r = found.row;
  return {
    id: r.id, status: r.status as ApprovalView["status"], who: r.decided_name ?? nameOf(r.status === "pending" ? r.asked_of : r.decided_by ?? r.asked_of) ?? "A colleague",
    requestedBy: nameOf(r.requested_by), at: r.status === "pending" ? r.created_at : r.decided_on ?? r.decided_at,
    via: r.decided_via && r.decided_via in VIA_LABEL ? VIA_LABEL[r.decided_via as Via] : null, recordedBy: r.recorded_by ? nameOf(r.recorded_by) ?? "a colleague" : null,
    note: r.reason, comment: r.decision_comment, proof: !!r.proof_path, stale: found.stale, mine: r.status === "pending" && r.asked_of === userId,
  };
}

/** Why the next step (push to the ERP, use the price) waits; null = it may go on. No approval asked is never a reason. */
export function approvalBlock(v: Pick<ApprovalView, "status" | "who" | "stale"> | null): string | null {
  if (!v) return null;
  if (v.status === "pending") return `Waiting for ${v.who} to approve.`;
  if (v.status === "rejected" && !v.stale) return `Rejected by ${v.who}.`;
  return null;
}

export function approvalChip(v: Pick<ApprovalView, "status" | "who" | "stale"> | null): { label: string; tone: "green" | "amber" | "red" } | null {
  if (!v) return null;
  if (v.status === "pending") return { label: `Waiting for ${v.who}`, tone: "amber" };
  if (v.stale) return { label: "Changed since approval", tone: "amber" };
  return v.status === "approved" ? { label: `Approved by ${v.who}`, tone: "green" } : { label: `Rejected by ${v.who}`, tone: "red" };
}

// ── What a person sends ──────────────────────────────────────────────────────────────────────────────────────────

const clean = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
export const cleanNote = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, 1000) : null);

export type RecordInput = { member_id: string | null; name: string | null; via: (typeof RECORD_VIAS)[number]; on: string; answer: "approved" | "rejected"; comment: string | null };

/** Checks "Record approval": whose answer (a colleague, or a name typed), how it came, when (never in the future), and why when it is a no. */
export function recordInput(b: Record<string, unknown>, today: string): { ok: true; value: RecordInput } | { ok: false; error: string } {
  const member = typeof b.member_id === "string" && b.member_id ? b.member_id : null;
  const name = member ? null : clean(b.name, 80);
  if (!member && !name) return { ok: false, error: "Say who gave the answer" };
  if (!RECORD_VIAS.includes(b.via as (typeof RECORD_VIAS)[number])) return { ok: false, error: "Say how the answer came" };
  const on = typeof b.on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.on) && !Number.isNaN(Date.parse(b.on)) ? b.on : null;
  if (!on) return { ok: false, error: "Enter the date of the answer" };
  if (on > today) return { ok: false, error: "The date of the answer is in the future" };
  const answer = b.answer === "rejected" ? "rejected" : "approved";
  const comment = cleanNote(b.comment);
  if (answer === "rejected" && !comment) return { ok: false, error: "Say what has to change" };
  return { ok: true, value: { member_id: member, name, via: b.via as RecordInput["via"], on, answer, comment } };
}

export const PROOF_MAX_BYTES = 4 * 1024 * 1024;
/** What a proof file really is, from its first bytes: a PDF, a PNG or a JPG. Anything else is refused. */
export function proofType(head: Uint8Array): { ext: "pdf" | "png" | "jpg"; mime: string } | null {
  const at = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (at(0x25, 0x50, 0x44, 0x46)) return { ext: "pdf", mime: "application/pdf" };
  if (at(0x89, 0x50, 0x4e, 0x47)) return { ext: "png", mime: "image/png" };
  if (at(0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  return null;
}
