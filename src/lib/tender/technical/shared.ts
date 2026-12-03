import "server-only";
import type { ChangeEntry } from "@/lib/changeLog";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { isMissingSchema, PENDING_TECHNICAL } from "./gate";
import { isUuid } from "./parse";

// What every technical-bid write shares. The workspace and the deal of each query come from the opened request (openBidRequest), never
// from a body, and a child row is reached only by id AND deal AND workspace.

export type BidFailure = { status: number; error: string };
export type BidResult<T = object> = ({ ok: true } & T) | ({ ok: false } & BidFailure);

export const fail = (status: number, error: string): { ok: false } & BidFailure => ({ ok: false, status, error });
export const notFound = (what: string) => fail(404, `${what} not found`);

/** A database answer that is an error, as the status the screen should get. */
export function dbFail(error: { code?: string; message: string } | null | undefined): { ok: false } & BidFailure {
  if (isMissingSchema(error)) return fail(503, PENDING_TECHNICAL);
  if (error?.code === "23514") return fail(422, "A value is out of range");
  console.error("[technical bid] database error", error?.message);
  return fail(500, "The change could not be saved");
}

export type BidTable = "tender_requirements" | "tender_bid_files" | "tender_bid_actions" | "tender_schedule_activities" | "tender_bid_register";

/** Only the deal owner or a workspace admin may allow AI reading, override the submission block or record the technical result. */
export const mayGovern = (req: Pick<TenderDealRequest, "role" | "userId" | "opp">): boolean => req.role === "admin" || (!!req.opp.owner_id && req.opp.owner_id === req.userId);

export async function countRows(req: TenderDealRequest, table: BidTable): Promise<BidResult<{ count: number }>> {
  const { count, error } = await req.admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id);
  return error ? dbFail(error) : { ok: true, count: count ?? 0 };
}

export async function loadRow<T>(req: TenderDealRequest, table: BidTable, columns: string, id: unknown, what: string): Promise<BidResult<{ row: T }>> {
  if (!isUuid(id)) return notFound(what);
  const { data, error } = await req.admin.from(table).select(columns).eq("id", id).eq("opportunity_id", req.opp.id).eq("tenant_id", req.tenantId).maybeSingle();
  if (error) return dbFail(error);
  return data ? { ok: true, row: data as unknown as T } : notFound(what);
}

export async function updateRow<T>(req: TenderDealRequest, table: BidTable, columns: string, id: string, patch: Record<string, unknown>, what: string): Promise<BidResult<{ row: T }>> {
  const { data, error } = await req.admin.from(table).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).eq("opportunity_id", req.opp.id).eq("tenant_id", req.tenantId).select(columns).maybeSingle();
  if (error) return dbFail(error);
  return data ? { ok: true, row: data as unknown as T } : notFound(what);
}

export async function deleteRow(req: TenderDealRequest, table: BidTable, id: string): Promise<BidResult> {
  const { error } = await req.admin.from(table).delete().eq("id", id).eq("opportunity_id", req.opp.id).eq("tenant_id", req.tenantId);
  return error ? dbFail(error) : { ok: true };
}

export async function nextSortOrder(req: TenderDealRequest, table: Exclude<BidTable, "tender_bid_files" | "tender_bid_actions">): Promise<number> {
  const { data } = await req.admin.from(table).select("sort_order").eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id).order("sort_order", { ascending: false }).limit(1);
  const top = (data as { sort_order: number }[] | null)?.[0]?.sort_order;
  return typeof top === "number" ? Math.min(top + 1, 1_000_000) : 0;
}

/** An owner named in a request must be a member of THIS workspace. */
export async function ownerProblem(req: TenderDealRequest, ownerIds: readonly (string | null | undefined)[]): Promise<BidFailure | null> {
  const wanted = [...new Set(ownerIds.filter((x): x is string => !!x))];
  if (wanted.length === 0) return null;
  const { data, error } = await req.admin.from("tenant_users").select("user_id").eq("tenant_id", req.tenantId).in("user_id", wanted);
  if (error) return dbFail(error);
  const found = new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id));
  return wanted.every((id) => found.has(id)) ? null : { status: 422, error: "The owner must be a member of this workspace" };
}

export const clip = (v: unknown): unknown => (typeof v === "string" && v.length > 120 ? `${v.slice(0, 117)}...` : v);
export const shortTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 57)}...` : title);

/** The changes of a patch against the row it patches; `labels` names each field the history shows, a field without one is not logged. */
export function patchChanges(before: Record<string, unknown>, patch: Record<string, unknown>, labels: Record<string, string>, subject: string): ChangeEntry[] {
  return Object.entries(patch)
    .filter(([key, to]) => labels[key] && (before[key] ?? null) !== (to ?? null))
    .map(([key, to]) => ({ field: `${subject} ${labels[key]}`, from: clip(before[key] ?? null), to: clip(to ?? null) }));
}

/** Of a patch, only what differs from the row (a numeric column read back as text compares as a number). */
export function onlyChanged(before: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).filter(([key, to]) => {
    const from = before[key] ?? null;
    if (typeof to === "number" && from !== null) return Number(from) !== to;
    return from !== (to ?? null);
  }));
}
