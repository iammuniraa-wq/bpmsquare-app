// What D365 says about a drawing revision's item after it was sent: is its BOM (and route) approved and active, who has to act, and is the
// revision final (so it locks). Client-safe and pure; the read-back that fills it is foStateServer.ts. Anything waiting for a person is a
// chip with words, never a silent state.

export type FoStateRow = {
  drawing_id: string;
  revision_id: string;
  item_number: string | null;
  bom_id: string | null;
  bom_approved: boolean | null;
  bom_active: boolean | null;
  bom_approved_by: string | null;
  route_id: string | null;
  route_approved: boolean | null;
  route_active: boolean | null;
  route_approved_by: string | null;
  req_sent: number;
  locked_at: string | null;
  checked_at: string | null;
};

export type Chip = { tone: "green" | "amber" | "blue" | "red"; text: string; /** True when a person has to act. */ waiting: boolean };

export const LOCK_TEXT = "Locked: final in D365";
export const LOCK_REFUSAL = "This revision is final in D365 (the BOM is approved and active and the item requirement is sent). Make a new revision to change it.";

/** F&O answers a Yes/No field as "Yes", "No", true or false. */
export function yes(v: unknown): boolean | null {
  if (v === true || v === false) return v;
  if (typeof v === "string") { if (/^yes$/i.test(v.trim())) return true; if (/^no$/i.test(v.trim())) return false; }
  return null;
}

function partChip(part: "BOM" | "Route", id: string | null, approved: boolean | null, active: boolean | null, by: string | null): Chip | null {
  if (!id) return null;
  if (approved === null && active === null) return { tone: "blue", text: `${part} ${id}: approval state not read yet`, waiting: false };
  if (approved !== true) return { tone: "amber", text: `Waiting for approval in D365 (${part} ${id})`, waiting: true };
  const who = by ? `Approved by ${by}` : "Approved";
  if (active === true) return { tone: "green", text: `${who}, active`, waiting: false };
  return { tone: "amber", text: `${who}, not active yet in D365 (${part} ${id})`, waiting: true };
}

export const bomChip = (r: FoStateRow | null): Chip | null => (r ? partChip("BOM", r.bom_id, r.bom_approved, r.bom_active, r.bom_approved_by) : null);
export const routeChip = (r: FoStateRow | null): Chip | null => (r ? partChip("Route", r.route_id, r.route_approved, r.route_active, r.route_approved_by) : null);

/** Final = the BOM is approved and active in D365 and at least one item requirement of this item was sent. Only then a revision locks. */
export function isFinal(r: Pick<FoStateRow, "bom_approved" | "bom_active" | "req_sent"> | null): boolean {
  return !!r && r.bom_approved === true && r.bom_active === true && r.req_sent > 0;
}

export type ListStatus = "none" | "waiting" | "approved" | "final";

/** The one word of the drawing list: Waiting for approval beats everything, Final needs the requirement too. */
export function listStatus(r: FoStateRow | null): ListStatus {
  if (!r || !r.bom_id) return "none";
  if (r.locked_at || isFinal(r)) return "final";
  if (bomChip(r)?.waiting || routeChip(r)?.waiting) return "waiting";
  return r.bom_approved === true && r.bom_active === true ? "approved" : "none";
}

export const LIST_STATUS_LABEL: Record<ListStatus, string> = { none: "", waiting: "Waiting for approval", approved: "Approved in D365", final: "Final in D365" };
