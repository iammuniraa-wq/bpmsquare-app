import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantFeatures } from "@/lib/constants";
import { logChange } from "@/lib/changeLog";
import { isSchemaPending } from "@/lib/marketing/pending";
import { isOwnStoragePath } from "@/lib/storagePath";
import { ATTACHMENT_BUCKET } from "@/lib/inbox/server";
import { stagesForDeal } from "@/lib/tender/rules";
import { tenderForDeal } from "@/lib/tender/server";
import { closeOpportunityAsWon, type CloseDealResult } from "./closeDeal";
import { loadOpportunity } from "./opportunityServer";
import { poLine, PO_FILE_EXT, type CustomerPo, type PoInput } from "./customerPo";

// A customer PO marks the deal awarded. The award is the deal's EXISTING won flow (closeOpportunityAsWon): the same
// stage, outcome, change-history entry and events a rep or an accepted quote produces, so anything that listens for a
// won deal (an "award creates a project" middleware rule, the analytics) keeps working and nothing here changes a rule.
// A deal that is already won, lost or dropped is never reopened; the PO is still kept on it.
// Every query names the tenant; the deal and the quote are verified to be this workspace's before anything is written.

export const PO_COLUMNS = "id, opportunity_id, standard_quote_id, po_number, po_date, po_value, currency, note, file_name, storage_path, created_at";

type Row = Omit<CustomerPo, "has_file"> & { storage_path: string | null };
export const toPo = (r: Row): CustomerPo => {
  const { storage_path, ...rest } = r;
  return { ...rest, po_value: r.po_value === null || r.po_value === undefined ? null : Number(r.po_value), has_file: !!storage_path };
};

/** The POs on a deal, newest first. `pending` is true while migration 0272 has not been applied (the feature is hidden then). */
export async function loadPos(admin: SupabaseClient, tenantId: string, opportunityId: string): Promise<{ rows: CustomerPo[]; pending: boolean }> {
  const { data, error } = await admin.from("customer_pos").select(PO_COLUMNS).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).order("created_at", { ascending: false }).limit(50);
  if (error) {
    if (!isSchemaPending(error)) console.error("[customer_pos] read failed", error.message);
    return { rows: [], pending: isSchemaPending(error) };
  }
  return { rows: ((data ?? []) as Row[]).map(toPo), pending: false };
}

export type PoFile =
  | { kind: "upload"; buffer: Buffer; name: string; mime: string | null; size: number }
  | { kind: "copy"; fromPath: string; name: string; mime: string | null; size: number };

export const fileExt = (name: string): string => (name.split(".").pop() ?? "").toLowerCase();
export const acceptedPoFile = (name: string): boolean => (PO_FILE_EXT as readonly string[]).includes(fileExt(name));

export type RecordPoResult =
  | { ok: true; po: CustomerPo; award: CloseDealResult["status"]; line: string }
  | { ok: false; error: string; status: number };

export async function recordCustomerPo(admin: SupabaseClient, args: {
  tenantId: string;
  features: Partial<TenantFeatures> | null | undefined;
  config: Parameters<typeof stagesForDeal>[0];
  opportunityId: string;
  quoteId?: string | null;
  input: PoInput;
  file?: PoFile | null;
  sourceEmailId?: string | null;
  actor: { id: string | null; email: string | null };
}): Promise<RecordPoResult> {
  const { tenantId, opportunityId, input } = args;
  const opp = await loadOpportunity(admin, tenantId, opportunityId);
  if (!opp) return { ok: false, error: "Deal not found.", status: 404 };

  // The quote, when the PO was recorded from one, must be this deal's own quote in this workspace.
  let quoteRef: string | null = null;
  if (args.quoteId) {
    const { data: q } = await admin.from("standard_quotes").select("id, ref, opportunity_id").eq("id", args.quoteId).eq("tenant_id", tenantId).maybeSingle();
    const quote = q as { id: string; ref: string | null; opportunity_id: string | null } | null;
    if (!quote || quote.opportunity_id !== opportunityId) return { ok: false, error: "That quote is not on this deal.", status: 404 };
    quoteRef = quote.ref;
  }

  const poId = randomUUID();
  let storagePath: string | null = null;
  const file = args.file ?? null;
  if (file) {
    const ext = /^[a-z0-9]{1,10}$/.test(fileExt(file.name)) ? fileExt(file.name) : "bin";
    const to = `${tenantId}/records/customer_pos/${poId}/${randomUUID()}.${ext}`;
    const bucket = admin.storage.from(ATTACHMENT_BUCKET);
    if (file.kind === "upload") {
      const up = await bucket.upload(to, file.buffer, { contentType: file.mime ?? undefined, upsert: false });
      if (up.error) return { ok: false, error: "The PO file could not be stored.", status: 500 };
    } else {
      // The source must sit inside this workspace's own folder, whatever the row that named it says.
      if (!isOwnStoragePath(file.fromPath, tenantId)) return { ok: false, error: "That file is not available.", status: 404 };
      const cp = await bucket.copy(file.fromPath, to);
      if (cp.error) return { ok: false, error: "The PO file could not be copied.", status: 500 };
    }
    storagePath = to;
  }

  const currency = (opp as { currency?: string | null }).currency ?? null;
  const { data, error } = await admin.from("customer_pos").insert({
    id: poId, tenant_id: tenantId, opportunity_id: opportunityId, standard_quote_id: args.quoteId ?? null,
    po_number: input.po_number, po_date: input.po_date, po_value: input.po_value, currency, note: input.note,
    file_name: file ? file.name.slice(0, 200) : null, storage_path: storagePath, mime_type: file?.mime ?? null, size_bytes: file?.size ?? null,
    source_email_id: args.sourceEmailId ?? null, created_by: args.actor.id,
  }).select(PO_COLUMNS).single();
  if (error || !data) {
    if (storagePath) await admin.storage.from(ATTACHMENT_BUCKET).remove([storagePath]);
    if (error && isSchemaPending(error)) return { ok: false, error: "Customer PO needs a database update (migration 0272).", status: 503 };
    console.error("[customer_pos] insert failed", error?.message);
    return { ok: false, error: "The PO could not be saved.", status: 500 };
  }
  const po = toPo(data as Row);
  const line = poLine({ ...po, currency });

  const tender = await tenderForDeal(admin, tenantId, args.features, opportunityId);
  const stages = stagesForDeal(args.config, tender !== null);
  const award = (await closeOpportunityAsWon(admin, {
    tenantId, opportunityId, stages, actor: args.actor,
    reason: `Customer PO ${input.po_number} received${quoteRef ? ` (quote ${quoteRef})` : ""}`,
  })).status;

  const label = `${opp.ref ?? ""} ${opp.title}`.trim();
  await logChange(admin, {
    tenantId, objectType: "opportunities", objectId: opportunityId, objectLabel: label, action: "update",
    actorId: args.actor.id, actorEmail: args.actor.email, changes: [{ field: "Customer PO received", from: null, to: line }],
  });
  if (args.quoteId) {
    await logChange(admin, {
      tenantId, objectType: "standard_quotes", objectId: args.quoteId, objectLabel: quoteRef, action: "update",
      actorId: args.actor.id, actorEmail: args.actor.email, changes: [{ field: "Customer PO received", from: null, to: line }],
    });
  }
  return { ok: true, po, award, line };
}
