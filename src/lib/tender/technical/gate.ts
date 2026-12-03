import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantHasFeature } from "@/lib/tenant";
import { getAuthUser } from "@/lib/supabase-server";
import { logChange, type ChangeEntry } from "@/lib/changeLog";
import { openTenderDealRequest, type Failure, type TenderDealRequest } from "@/lib/tender/dealAccess";
import { isMissingSchema } from "@/lib/tender/server";
import { submissionCheck } from "./rules";
import type { BidAction, BidFile, BidSetup, Requirement } from "./types";

// The one door for every technical-bid route: the tender door (flags gcc_tender + pipeline, the caller's workcenter, a tender deal of THIS
// workspace) plus the technical_bid module. The workspace always comes from the session.

export const PENDING_TECHNICAL = "The technical bid needs a database update (migration 0264). Ask your administrator to apply it.";
export { isMissingSchema };

export async function openBidRequest(opportunityId: string, write: boolean): Promise<{ ok: true; req: TenderDealRequest } | ({ ok: false } & Failure)> {
  const opened = await openTenderDealRequest(opportunityId, write);
  if (!opened.ok) return opened;
  if (!(await tenantHasFeature(opened.req.supabase, opened.req.tenantId, "technical_bid"))) return { ok: false, status: 404, error: "Not found" };
  return opened;
}

/** Change history sits on the deal (like the WBS), so the history panel and the "tenders" feed scope cover it. Never put an internal amount in `field` names other than register_amount. */
export async function logBidChange(req: TenderDealRequest, changes: ChangeEntry[]): Promise<void> {
  if (!changes.length) return;
  const user = await getAuthUser();
  await logChange(req.supabase, {
    tenantId: req.tenantId,
    objectType: "opportunity_tenders",
    objectId: req.opp.id,
    objectLabel: `${req.opp.ref} ${req.opp.title}`,
    action: "update",
    actorId: req.userId,
    actorEmail: user?.email ?? null,
    changes,
  });
}

export const SETUP_COLUMNS = "opportunity_id, ask, size, pass_mark, supervision_people, ai_reading, ai_allowed_by, ai_allowed_at, files_checked_by, files_checked_at, override_reason, override_by, override_at, technical_result, technical_result_at";

export async function loadSetup(admin: SupabaseClient, tenantId: string, opportunityId: string): Promise<{ setup: BidSetup | null; pending: boolean; failed?: boolean }> {
  const { data, error } = await admin.from("tender_bid_setup").select(SETUP_COLUMNS).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).maybeSingle();
  if (error) return { setup: null, pending: isMissingSchema(error), failed: !isMissingSchema(error) };
  if (!data) return { setup: null, pending: false };
  const row = data as unknown as BidSetup;
  return { setup: { ...row, pass_mark: row.pass_mark == null ? null : Number(row.pass_mark) }, pending: false };
}

/** A bid with a technical part only carries no priced lines: it is submitted without them and records no money. */
export async function isTechnicalOnly(admin: SupabaseClient, tenantId: string, opportunityId: string): Promise<boolean> {
  if (!(await tenantHasFeature(admin, tenantId, "technical_bid"))) return false;
  return (await loadSetup(admin, tenantId, opportunityId)).setup?.ask === "technical";
}

/**
 * Why this tender may not be marked as sent yet, or null. Call it from every route that sends or marks a bid, AFTER its own gate.
 * A workspace without the module, a tender with no technical part and a database without 0264 all answer null without further queries.
 */
export async function technicalSubmitProblem(admin: SupabaseClient, tenantId: string, opportunityId: string): Promise<string | null> {
  if (!(await tenantHasFeature(admin, tenantId, "technical_bid"))) return null;
  const unchecked = "The technical bid could not be checked. Try again.";
  const { setup, failed } = await loadSetup(admin, tenantId, opportunityId);
  // A failed read must not open the door; only "not there" (no row, or migration pending) does.
  if (failed) return unchecked;
  if (!setup || setup.ask === "commercial") return null;
  const read = async <T>(table: string, columns: string): Promise<T[] | null> => {
    const { data, error } = await admin.from(table).select(columns).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).limit(1000);
    return error ? null : (data as unknown as T[]);
  };
  const [requirements, files, actions] = await Promise.all([
    read<Requirement>("tender_requirements", "id, title, points, mandatory, status, due_date"),
    read<BidFile>("tender_bid_files", "id, kind, state, created_at"),
    read<BidAction>("tender_bid_actions", "id, status"),
  ]);
  if (!requirements || !files || !actions) return unchecked;
  const check = submissionCheck({ setup, requirements: requirements.map((r) => ({ ...r, points: Number(r.points) })), files, actions });
  if (!check.blocked) return null;
  return `The technical bid is not ready: ${check.blockers.map((b) => b.title.toLowerCase()).join("; ")}. Clear these on the Submission tab, or record why you are sending anyway.`;
}
