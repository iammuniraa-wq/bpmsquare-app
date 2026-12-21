import type { ItemPushConfig } from "@/lib/connectors/d365/itemPush/types";

// Item requirements of a contract project (the demand for a made item that D365 turns into a production order): the pure half. Table and Bay are
// fields a person fills in per line; D365's OData does not offer them yet, so they are sent only when the connection's field map names a field
// for them. No value is ever invented: an empty Table or Bay is simply not sent.

export type RequirementStatus = "draft" | "sent" | "failed";

export type RequirementLine = {
  id: string;
  project_id: string;
  sku: string;
  qty: number;
  unit: string | null;
  plan_date: string | null;
  table_ref: string | null;
  bay_ref: string | null;
  status: RequirementStatus;
  fo_key: string | null;
  fo_state: string | null;
  fo_state_at: string | null;
  message: string | null;
  sent_at: string | null;
  drawing_id: string | null;
  revision_id: string | null;
  /** Written from the production plan (0288): the plan keeps it up to date until it is sent. */
  from_plan?: boolean;
};

export const TABLE_BAY_NOT_SENT = "Not sent yet: D365 does not offer these fields to other systems. Enter them in D365 after the push.";
const MAX_QTY = 1_000_000;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9 ._\-/]{0,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Does the connection send the line's Table and Bay? Only when its item requirement field map holds a field for the placeholder. */
export function tableBaySent(cfg: Pick<ItemPushConfig, "entities">): { table: boolean; bay: boolean } {
  const templates = Object.values(cfg.entities.item_requirement.field_map).join(" ");
  return { table: templates.includes("{table}"), bay: templates.includes("{bay}") };
}

/** Why item requirements cannot be sent at all, or null. */
export function requirementHold(cfg: Pick<ItemPushConfig, "entities" | "requirement_needs">): string | null {
  const sent = tableBaySent(cfg);
  return cfg.requirement_needs.some((k) => !sent[k]) ? "D365 needs Table and Bay on every line and does not accept them from outside yet. Plan these items in D365; their production orders show on the Production tab." : null;
}

/** What D365 insists on that this line does not have yet, in words; null = it can go. */
export function lineMissing(l: Pick<RequirementLine, "table_ref" | "bay_ref">, needs: readonly string[]): string | null {
  const gone = [needs.includes("table") && !l.table_ref ? "a table" : null, needs.includes("bay") && !l.bay_ref ? "a bay" : null].filter(Boolean);
  return gone.length ? `Needs ${gone.join(" and ")} first.` : null;
}

export type LineInput = { qty?: number; plan_date?: string | null; table_ref?: string | null; bay_ref?: string | null };

/** What a person may change on a draft line, checked. Returns the columns to write, or the sentence to show. */
export function cleanLineInput(raw: Record<string, unknown>): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const patch: Record<string, unknown> = {};
  if ("qty" in raw) {
    const n = typeof raw.qty === "number" ? raw.qty : Number(raw.qty);
    if (!Number.isFinite(n) || n <= 0 || n > MAX_QTY) return { ok: false, error: "Enter a quantity above zero." };
    patch.qty = Math.round(n * 1000) / 1000;
  }
  if ("plan_date" in raw) {
    if (raw.plan_date === null || raw.plan_date === "") patch.plan_date = null;
    else if (typeof raw.plan_date !== "string" || !DATE_RE.test(raw.plan_date) || Number.isNaN(Date.parse(raw.plan_date))) return { ok: false, error: "The plan date must be YYYY-MM-DD." };
    else patch.plan_date = raw.plan_date;
  }
  for (const k of ["table_ref", "bay_ref"] as const) {
    if (!(k in raw)) continue;
    const v = raw[k];
    if (v === null || v === "") patch[k] = null;
    else if (typeof v !== "string" || !REF_RE.test(v.trim())) return { ok: false, error: `${k === "table_ref" ? "Table" : "Bay"} uses letters, digits and . _ - / only, up to 40 characters.` };
    else patch[k] = v.trim();
  }
  return { ok: true, patch };
}

/** The template values of one requirement. An empty plan date, Table or Bay leaves its field out. */
export function requirementVars(a: { projectErpId: string; itemNumber: string; qty: number; unit: string | null; planDate: string | null; table: string | null; bay: string | null }) {
  return { project_id: a.projectErpId, item_number: a.itemNumber, qty: a.qty, uom: a.unit, plan_date: a.planDate, table: a.table, bay: a.bay };
}

/** A line the user may still change. */
export const editable = (l: Pick<RequirementLine, "status">): boolean => l.status !== "sent";

/** The words under a sent line: what D365 holds, or that nothing was read yet. */
export function stateText(l: Pick<RequirementLine, "status" | "fo_state" | "message">): string {
  if (l.status === "failed") return l.message ?? "The send failed.";
  if (l.status === "sent") return l.fo_state ?? "Sent. Press Refresh to read it back.";
  return "";
}
