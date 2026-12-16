import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnStoragePath } from "@/lib/storagePath";
import { logChange } from "@/lib/changeLog";
import { ROUTES, tenantOrigin } from "@/lib/constants";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutputRules";
import { logEmail } from "@/lib/emailLog";
import { DRAWING_FILE_BUCKET } from "@/lib/drawings/files";
import { namesFor } from "@/lib/drawings/server";
import { isMissingSchema } from "@/lib/tender/server";
import { defaultMailer, displayName, loadNotifyTenant, memberEmails, type TenderMailer } from "@/lib/tender/notify";
import {
  APPROVAL_TARGETS, approvalBlock, approvalView, cleanNote, priceKey, proofType, PROOF_MAX_BYTES, standingApproval,
  type ApprovalRequestRow, type ApprovalTarget, type ApprovalView, type RecordInput,
} from "./rules";

// Reads and writes of the optional approval of a drawing revision or an estimate's price (approval_requests, migrations 0221 and 0280). Every
// query names the tenant on the service-role client: the table has a select-only member policy, so nobody can approve through PostgREST.

export const APPROVAL_MIGRATION = "supabase/migrations/0280_project_flow_approvals.sql";
const COLS = "id, object_type, object_id, kind, proposed_value, reason, requested_by, status, asked_of, decided_by, decided_at, decision_comment, decided_name, decided_via, decided_on, recorded_by, proof_path, proof_name, created_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Actor = { id: string; email: string | null };
export type Fail = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Fail => ({ ok: false, status, error });
const PENDING = fail(503, "Approvals need a database update (migration 0280). Ask your administrator to apply it.");

/** The record an approval is about, as it is now: its name, and the value the approval is tied to (null = nothing to approve yet). */
export type Target = { type: ApprovalTarget; id: string; label: string; title: string; key: string | null; revision: { id: string; rev_label: string; file_path: string | null; file_name: string | null } | null; projectId: string | null; projectName: string | null; price: { price: number; cost: number | null; margin: number | null } | null };

export async function loadTarget(admin: SupabaseClient, tenantId: string, type: ApprovalTarget, id: string): Promise<Target | null> {
  if (!UUID.test(id)) return null;
  if (type === "drawings") {
    const { data } = await admin.from("drawings").select("id, drawing_no, title, project_id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
    const d = data as { id: string; drawing_no: string; title: string; project_id: string | null } | null;
    if (!d) return null;
    const { data: revs } = await admin.from("drawing_revisions").select("id, rev_label, file_path, file_name, status").eq("tenant_id", tenantId).eq("drawing_id", id).neq("status", "superseded").order("rev_no", { ascending: false }).limit(1);
    const r = ((revs ?? []) as { id: string; rev_label: string; file_path: string | null; file_name: string | null }[])[0] ?? null;
    let projectName: string | null = null;
    if (d.project_id) {
      const { data: p } = await admin.from("contract_projects").select("name").eq("id", d.project_id).eq("tenant_id", tenantId).maybeSingle();
      projectName = (p as { name: string } | null)?.name ?? null;
    }
    return { type, id, label: d.drawing_no, title: d.title, key: r?.file_path ? r.id : null, revision: r, projectId: d.project_id, projectName, price: null };
  }
  const { data } = await admin.from("estimates").select("id, ref, name, totals").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  const e = data as { id: string; ref: string | null; name: string; totals: { price?: number; cost_total?: number; margin_pct?: number } | null } | null;
  if (!e) return null;
  const price = typeof e.totals?.price === "number" ? e.totals.price : null;
  return { type, id, label: e.ref ?? e.name, title: e.name, key: priceKey(price), revision: null, projectId: null, projectName: null, price: price === null ? null : { price, cost: e.totals?.cost_total ?? null, margin: e.totals?.margin_pct ?? null } };
}

async function rowsOf(admin: SupabaseClient, tenantId: string, type: ApprovalTarget, ids: readonly string[]): Promise<{ pending: boolean; rows: ApprovalRequestRow[] }> {
  if (ids.length === 0) return { pending: false, rows: [] };
  const { data, error } = await admin.from("approval_requests").select(COLS).eq("tenant_id", tenantId).eq("object_type", type).eq("kind", APPROVAL_TARGETS[type]).in("object_id", [...ids]).order("created_at", { ascending: false }).limit(1000);
  if (error) return { pending: isMissingSchema(error), rows: [] };
  return { pending: false, rows: (data ?? []) as unknown as ApprovalRequestRow[] };
}

const people = (r: ApprovalRequestRow | undefined) => (r ? [r.requested_by, r.asked_of, r.decided_by, r.recorded_by] : []);

/** The approvals of several records at once, keyed by record id; `keys` gives what each record is now (its revision, its price). */
export async function loadApprovals(admin: SupabaseClient, tenantId: string, type: ApprovalTarget, keys: ReadonlyMap<string, string | null>, userId: string): Promise<{ available: boolean; views: Map<string, ApprovalView> }> {
  const { pending, rows } = await rowsOf(admin, tenantId, type, [...keys.keys()]);
  if (pending) return { available: false, views: new Map() };
  const found = new Map([...keys].map(([id, key]) => [id, standingApproval(rows.filter((r) => r.object_id === id), type, key)]));
  const names = await namesFor(admin, tenantId, [...found.values()].flatMap((f) => people(f?.row)));
  const views = new Map<string, ApprovalView>();
  for (const [id, f] of found) { const v = approvalView(f, (u) => (u ? names.get(u) ?? null : null), userId); if (v) views.set(id, v); }
  return { available: true, views };
}

export async function loadRequest(admin: SupabaseClient, tenantId: string, id: string): Promise<ApprovalRequestRow | null> {
  if (!UUID.test(id)) return null;
  const { data } = await admin.from("approval_requests").select(COLS).eq("id", id).eq("tenant_id", tenantId).in("object_type", Object.keys(APPROVAL_TARGETS)).maybeSingle();
  const r = data as unknown as ApprovalRequestRow | null;
  return r && r.kind === APPROVAL_TARGETS[r.object_type as ApprovalTarget] ? r : null;
}

/**
 * Why a push to the ERP must wait: the newest approval of a revision these products came from is open or was a no. Checked inside the push itself,
 * so no other screen can go around it. Nothing to say while 0280 is pending or when nobody was asked.
 */
export async function pushApprovalBlock(admin: SupabaseClient, tenantId: string, productIds: readonly string[]): Promise<string | null> {
  if (productIds.length === 0) return null;
  const { data: open, error } = await admin.from("approval_requests").select(COLS).eq("tenant_id", tenantId).eq("object_type", "drawings").eq("kind", APPROVAL_TARGETS.drawings).in("status", ["pending", "approved", "rejected"]).order("created_at", { ascending: false }).limit(1000);
  if (error || !open?.length) return null;
  const { data: items } = await admin.from("element_items").select("product_id, sku, drawing_id, revision_id").eq("tenant_id", tenantId).in("product_id", [...productIds]);
  for (const i of (items ?? []) as { sku: string; drawing_id: string | null; revision_id: string | null }[]) {
    if (!i.drawing_id) continue;
    const s = standingApproval((open as unknown as ApprovalRequestRow[]).filter((r) => r.object_id === i.drawing_id), "drawings", i.revision_id);
    if (s?.row.status === "pending") return `${i.sku} waits for an approval that was asked for. Record the answer on the drawing first.`;
    if (s?.row.status === "rejected") return `${i.sku} was rejected. Make a new revision of the drawing first.`;
  }
  return null;
}

/** An approval is about the file that was looked at: once one was asked or given, that revision's file stays. Null = the file may change. */
export async function approvalFreezesFile(admin: SupabaseClient, tenantId: string, drawingId: string, revisionId: string): Promise<string | null> {
  const { rows } = await rowsOf(admin, tenantId, "drawings", [drawingId]);
  const found = standingApproval(rows, "drawings", revisionId);
  if (!found) return null;
  return found.row.status === "pending" ? "This revision waits for an approval. Withdraw the request to change its file" : `This revision was ${found.row.status}. Make a new revision to change the file`;
}

/** Why an estimate's price may not be used yet (a quote, a deal line); null = go on. */
export async function estimateApprovalBlock(admin: SupabaseClient, tenantId: string, estimateId: string, price: number | null): Promise<string | null> {
  const { views } = await loadApprovals(admin, tenantId, "estimates", new Map([[estimateId, priceKey(price)]]), "");
  return approvalBlock(views.get(estimateId) ?? null);
}

// ── Writes ───────────────────────────────────────────────────────────────────────────────────────────────────────

async function memberInTenant(admin: SupabaseClient, tenantId: string, userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  const { data } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
  return !!data;
}
const nothingYet = (t: Target) => fail(409, t.type === "drawings" ? "Upload the drawing's file first. There is nothing to approve yet." : "Price the estimate first. There is nothing to approve yet.");
const named = (t: Target) => (t.type === "drawings" ? `${t.label} Rev. ${t.revision?.rev_label ?? ""}`.trim() : t.label);

const log = (session: SupabaseClient, tenantId: string, t: Target, actor: Actor, field: string, to: string | null) =>
  logChange(session, { tenantId, objectType: t.type, objectId: t.id, objectLabel: `${t.label} ${t.title}`.trim(), action: "update", actorId: actor.id, actorEmail: actor.email ?? undefined, changes: [{ field, from: null, to }] });

export async function askApproval(admin: SupabaseClient, session: SupabaseClient, tenantId: string, actor: Actor, t: Target, body: Record<string, unknown>): Promise<{ ok: true; id: string; told: boolean } | Fail> {
  if (!t.key) return nothingYet(t);
  const who = typeof body.asked_of === "string" ? body.asked_of : "";
  if (!(await memberInTenant(admin, tenantId, who))) return fail(422, "Choose who approves");
  if (who === actor.id) return fail(422, "Choose someone else, or use Record approval for your own");
  const note = cleanNote(body.note);
  const { data, error } = await admin.from("approval_requests").insert({
    tenant_id: tenantId, object_type: t.type, object_id: t.id, kind: APPROVAL_TARGETS[t.type], proposed_value: t.key, reason: note, requested_by: actor.id, asked_of: who, status: "pending",
  }).select("id").single();
  if (error || !data) return isMissingSchema(error) ? PENDING : error?.code === "23505" ? fail(409, "An approval is already waiting. Record its answer or withdraw it first") : fail(500, "The request could not be saved");
  const id = (data as { id: string }).id;
  const names = await namesFor(admin, tenantId, [who, actor.id]);
  await log(session, tenantId, t, actor, `Approval asked for ${named(t)}`, names.get(who) ?? "a colleague");
  const told = await tell(admin, tenantId, actor, t, who, {
    subject: `Please approve ${named(t)}`,
    text: [`${names.get(actor.id) ?? "A colleague"} asks you to approve ${named(t)}, ${t.title}.`, note, "Open it to approve or reject:"].filter(Boolean).join("\n\n"), path: ROUTES.approval(id),
  });
  return { ok: true, id, told };
}

/** Writes down an answer that came outside the app. It closes the request that is waiting, when there is one. */
export async function recordApproval(admin: SupabaseClient, session: SupabaseClient, tenantId: string, actor: Actor, t: Target, v: RecordInput, proof: { name: string; bytes: Uint8Array } | null): Promise<{ ok: true; id: string } | Fail> {
  if (!t.key) return nothingYet(t);
  if (v.member_id && !(await memberInTenant(admin, tenantId, v.member_id))) return fail(422, "That person is not in this workspace");
  const { pending, rows } = await rowsOf(admin, tenantId, t.type, [t.id]);
  if (pending) return PENDING;
  // One request can be open per record. An open one about an older revision or price is closed as withdrawn, never answered by this.
  const open = rows.find((r) => r.status === "pending");
  const same = open && open.proposed_value === t.key ? open : null;

  let stored: { path: string; name: string } | null = null;
  if (proof) {
    if (proof.bytes.byteLength > PROOF_MAX_BYTES) return fail(422, "The proof is larger than 4 MB");
    const kind = proofType(proof.bytes.subarray(0, 8));
    if (!kind) return fail(422, "The proof must be a PDF, a PNG or a JPG");
    const path = `${tenantId}/approvals/${randomUUID()}.${kind.ext}`;
    const up = await admin.storage.from(DRAWING_FILE_BUCKET).upload(path, proof.bytes, { contentType: kind.mime });
    if (up.error) return fail(502, "The proof could not be stored. Try again, or save without it");
    stored = { path, name: proof.name.replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(0, 120) || `proof.${kind.ext}` };
  }
  const undo = async () => { if (stored) await admin.storage.from(DRAWING_FILE_BUCKET).remove([stored.path]); };
  const names = await namesFor(admin, tenantId, [v.member_id]);
  const who = v.name ?? (v.member_id ? names.get(v.member_id) : null) ?? "A colleague";
  const answer = {
    status: v.answer, decided_by: v.member_id, decided_name: who, decided_via: v.via, decided_on: v.on, decided_at: new Date().toISOString(),
    decision_comment: v.comment, recorded_by: actor.id, proof_path: stored?.path ?? null, proof_name: stored?.name ?? null,
  };
  let id: string;
  if (same) {
    const { data, error } = await admin.from("approval_requests").update(answer).eq("id", same.id).eq("tenant_id", tenantId).eq("status", "pending").select("id");
    if (error || !data?.length) { await undo(); return fail(409, "It was answered a moment ago. Reload and look again"); }
    id = same.id;
  } else {
    if (open) await admin.from("approval_requests").update({ status: "cancelled" }).eq("id", open.id).eq("tenant_id", tenantId).eq("status", "pending");
    const { data, error } = await admin.from("approval_requests").insert({
      tenant_id: tenantId, object_type: t.type, object_id: t.id, kind: APPROVAL_TARGETS[t.type], proposed_value: t.key, requested_by: actor.id, ...answer,
    }).select("id").single();
    if (error || !data) { await undo(); return isMissingSchema(error) ? PENDING : fail(500, "The approval could not be saved"); }
    id = (data as { id: string }).id;
  }
  await log(session, tenantId, t, actor, `${named(t)} ${v.answer} by ${who}, recorded`, v.comment ?? (v.via === "in_person" ? "in person" : v.via));
  return { ok: true, id };
}

export async function withdrawApproval(admin: SupabaseClient, session: SupabaseClient, tenantId: string, actor: Actor, t: Target): Promise<{ ok: true } | Fail> {
  const { data, error } = await admin.from("approval_requests").update({ status: "cancelled" }).eq("tenant_id", tenantId).eq("object_type", t.type).eq("object_id", t.id).eq("kind", APPROVAL_TARGETS[t.type]).eq("status", "pending").select("id");
  if (error) return fail(500, "The request could not be withdrawn");
  if (!data?.length) return fail(409, "Nothing is waiting any more");
  await log(session, tenantId, t, actor, "Approval request withdrawn", null);
  return { ok: true };
}

/** The asked person's own answer. Only that person, only while it waits, and only for what they were asked about. */
export async function decideApproval(admin: SupabaseClient, session: SupabaseClient, tenantId: string, actor: Actor, id: string, body: Record<string, unknown>): Promise<{ ok: true; told: boolean } | Fail> {
  const r = await loadRequest(admin, tenantId, id);
  if (!r || r.asked_of !== actor.id) return fail(404, "Not found");
  if (r.status !== "pending") return fail(409, "This was already answered or withdrawn");
  const answer = body.decision;
  if (answer !== "approved" && answer !== "rejected") return fail(400, "Approve or reject");
  const comment = cleanNote(body.comment);
  if (answer === "rejected" && !comment) return fail(422, "Say what has to change");
  const t = await loadTarget(admin, tenantId, r.object_type as ApprovalTarget, r.object_id);
  if (!t) return fail(404, "Not found");
  if (t.key !== r.proposed_value) return fail(409, t.type === "drawings" ? "A newer revision was made since you were asked. Ask the sender to send that one" : "The price changed since you were asked. Ask the sender to send it again");
  const { data, error } = await admin.from("approval_requests").update({ status: answer, decided_by: actor.id, decided_at: new Date().toISOString(), decided_via: "app", decision_comment: comment }).eq("id", id).eq("tenant_id", tenantId).eq("status", "pending").select("id");
  if (error) return fail(500, "The answer could not be saved");
  if (!data?.length) return fail(409, "This was already answered or withdrawn");
  const names = await namesFor(admin, tenantId, [actor.id]);
  const who = names.get(actor.id) ?? "A colleague";
  await log(session, tenantId, t, actor, `${named(t)} ${answer} by ${who}`, comment);
  const told = await tell(admin, tenantId, actor, t, r.requested_by, {
    subject: `${named(t)} was ${answer}`, text: [`${who} ${answer} ${named(t)}, ${t.title}.`, comment, "Open it:"].filter(Boolean).join("\n\n"), path: t.type === "drawings" ? ROUTES.drawing(t.id) : ROUTES.estimate(t.id),
  });
  return { ok: true, told };
}

/**
 * Tells one colleague, by e-mail (resolveOutbound: a demo workspace never reaches a real person) and in the inbox (a comment on the record that
 * mentions them). Best effort: an approval is never lost because a message failed. True when the e-mail went.
 */
async function tell(admin: SupabaseClient, tenantId: string, actor: Actor, t: Target, to: string, m: { subject: string; text: string; path: string }, mailer: TenderMailer | null = defaultMailer()): Promise<boolean> {
  try {
    const [tenant, [person]] = await Promise.all([loadNotifyTenant(admin, tenantId), memberEmails(admin, tenantId, [to])]);
    if (!tenant || !person) return false;
    const { error: noteError } = await admin.from("record_comments").insert({ tenant_id: tenantId, object_type: t.type, object_id: t.id, author_id: actor.id, author_email: actor.email, body: m.text.split("\n\n").slice(0, -1).join(" ").slice(0, 2000), mentions: [person.email.toLowerCase()] });
    if (noteError && !isMissingSchema(noteError)) console.error("[approvals] inbox note failed", noteError.message);
    const record = (status: "sent" | "failed", addr: string[], error?: string, subject = m.subject) => logEmail(admin, { tenantId, kind: "tender", toEmail: addr.join(", "), subject, status, error: error ?? null, relatedObjectType: t.type, relatedObjectId: t.id, relatedObjectLabel: t.label, actorId: actor.id, actorEmail: actor.email });
    const routed = resolveOutbound(emailOutputFor({ is_demo: tenant.is_demo, config: tenant.config }), { to: [person.email], subject: m.subject, text: `${m.text}\n${tenantOrigin(tenant.custom_domain)}${m.path}` });
    if (!routed.ok) { await record("failed", [person.email], routed.error); return false; }
    if (!mailer) { await record("failed", routed.email.to, "Email sending isn't configured (missing RESEND_API_KEY)."); return false; }
    const from = `${displayName(tenant.name)} <${(tenant.slug || "projects").toLowerCase().replace(/[^a-z0-9._-]/g, "") || "projects"}@${process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com"}>`;
    const sent = await mailer.send({ from, to: routed.email.to, subject: routed.email.subject, text: routed.email.text });
    await record(sent.error ? "failed" : "sent", routed.email.to, sent.error ?? undefined, routed.email.subject);
    return !sent.error;
  } catch (e) {
    console.error("[approvals] notification failed", (e as Error).message);
    return false;
  }
}

/** A five-minute link to the proof, or to the drawing the request is about. Opens in the browser only when it is a PDF or a picture. */
export async function approvalFileUrl(admin: SupabaseClient, tenantId: string, r: ApprovalRequestRow, t: Target, what: "proof" | "record"): Promise<{ url: string; inline: boolean } | null> {
  const path = what === "proof" ? r.proof_path : t.revision?.id === r.proposed_value ? t.revision.file_path : null;
  if (!isOwnStoragePath(path, tenantId)) return null;
  const name = (what === "proof" ? r.proof_name : t.revision?.file_name) ?? "file";
  const inline = /\.(pdf|png|jpe?g)$/i.test(path);
  const { data, error } = await admin.storage.from(DRAWING_FILE_BUCKET).createSignedUrl(path, 300, inline ? undefined : { download: name });
  return error || !data?.signedUrl ? null : { url: data.signedUrl, inline };
}
