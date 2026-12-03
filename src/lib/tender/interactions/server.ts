import "server-only";
import { getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { decrypt, decryptContact, encrypt } from "@/lib/encryption";
import { loadActorNames } from "@/lib/actorNames";
import { logChange } from "@/lib/changeLog";
import { EMAIL_COLUMNS, hiddenEmailIds, isMissingRelation, toEmail } from "@/lib/inbox/server";
import { isMissingSchema } from "../server";
import type { TenderDealRequest } from "../dealAccess";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutputRules";
import { plainTextToHtml } from "@/lib/email/plainTextHtml";
import type { Contact } from "@/lib/types";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import { SEND_CHANNEL_LABEL, SEND_DOCUMENT_LABEL, type EmailDocument } from "../bids/rules";
import { listSends, recordSend, PENDING_SENDS } from "../bids/sends";
import { currentSnapshot, listBidVersions } from "../bids/server";
import { exportAnswerSheet, exportPriced } from "../boq/server";
import { defaultMailer, loadNotifyTenant, sendTenderMailDetailed, tenderFrom, type NotifyTenant, type TenderMailAttachment } from "../notify";
import { bidEmailDraft, defaultSubject, excerpt, linkSends, mergeTimeline, messageToText, readToText, suggestRecipients, type BidDraft, type ComposeInput, type EmailPreview, type InteractionsData, type RawEntry } from "./rules";

// Server side of the Interactions tab (migration 0241, KAMCO feedback slice 11). Every query is tenant-scoped on the admin client and
// every source tolerates its table being missing (the tab then shows what it can). Mail is private correspondence: an Inbox message is
// drawn with its text only to a person who may open its channel; everyone who may open the tender sees who wrote, when and the subject,
// exactly as the "From email" block of any record does.

/** An email written here is shown whole behind "Show more"; only a very long one is cut. */
const MESSAGE_TEXT_CHARS = 6_000;

export const PENDING_MESSAGES = "Sending from here needs a database update (migration 0241). Ask your administrator to apply it.";

type MessageRow = { id: string; sent_at: string; sent_by: string | null; to_text: string; subject: string; body: string | null; redirected: boolean | null };
type SourceRow = { source_email_id: string | null; from_address: string | null; from_name: string | null; subject: string | null; summary: string | null; received_at: string | null; created_at: string };

const personOf = (name: string | null, address: string | null) => (name && address ? `${name} <${address}>` : name ?? address ?? null);
const safeDecrypt = (v: string | null) => { try { return decrypt(v); } catch { return null; } };

type DealContact = { name: string | null; email: string | null };

async function loadDealContact(req: TenderDealRequest): Promise<DealContact> {
  const { admin, tenantId, opp } = req;
  if (!opp.contact_id) return { name: null, email: null };
  const { data } = await admin.from("contacts").select("*").eq("id", opp.contact_id).eq("tenant_id", tenantId).maybeSingle();
  if (!data) return { name: null, email: null };
  try {
    const c = decryptContact(data as Contact);
    return { name: c.name ?? null, email: c.email ?? null };
  } catch { return { name: null, email: null }; }
}

/** The latest submitted version, and whether the lines (which the attached files are built from) still add up to it. */
async function bidState(req: TenderDealRequest) {
  const { admin, tenantId, opp } = req;
  const { versions } = await listBidVersions(admin, tenantId, opp.id);
  const latest = versions[0] ?? null;
  if (!latest) return null;
  // A version with no lines is a technical-only bid: there is no total to compare or to quote.
  if (latest.line_count === 0) return { latest, changed: false };
  const now = await currentSnapshot(admin, tenantId, opp.id);
  return { latest, changed: Math.abs(now.total - latest.total) >= 0.005 };
}

async function loadBidDraft(req: TenderDealRequest, contact: DealContact): Promise<BidDraft | null> {
  const state = await bidState(req);
  if (!state) return null;
  const { admin, tenantId, userId, opp, tender } = req;
  const [tenant, names] = await Promise.all([loadNotifyTenant(admin, tenantId), loadActorNames(admin, tenantId, [userId])]);
  // A deal may carry no currency of its own: the workspace's is what every screen shows, so the email says the same.
  const cur = resolveCurrency({ currency: state.latest.currency || opp.currency || tenant?.config?.currency });
  const total = formatMoney(state.latest.total, cur, { minimumFractionDigits: cur.decimals, maximumFractionDigits: cur.decimals });
  const draft = bidEmailDraft({
    reference: tender.tender_no ?? opp.ref ?? null, title: opp.title, contactName: contact.name, versionNo: state.latest.version_no,
    totalText: state.changed || state.latest.line_count === 0 ? null : total, senderName: names.get(userId) ?? null, companyName: tenant?.name ?? "",
  });
  return { version_no: state.latest.version_no, ...draft, changed_since: state.changed };
}

export async function loadInteractions(req: TenderDealRequest): Promise<InteractionsData> {
  const { admin, supabase, tenantId, userId, role, opp, tender } = req;
  const parts: RawEntry[] = [];
  const inboxOn = await tenantHasFeature(supabase, tenantId, "inbox");

  // Emails written on this tab.
  let messagesPending = false;
  const msg = await admin.from("tender_client_messages").select("id, sent_at, sent_by, to_text, subject, body, redirected").eq("tenant_id", tenantId).eq("opportunity_id", opp.id).order("sent_at", { ascending: false }).limit(200);
  if (msg.error) messagesPending = isMissingSchema(msg.error);
  const messages = msg.error ? [] : ((msg.data ?? []) as MessageRow[]);

  // What went to the client as documents.
  const sends = await listSends(admin, tenantId, opp.id);

  // The Inbox: the email the tender came from, and the mail it filed under the tender.
  let sources: SourceRow[] = [];
  let mails: Record<string, unknown>[] = [];
  if (inboxOn) {
    const [src, mail] = await Promise.all([
      admin.from("record_sources").select("source_email_id, from_address, from_name, subject, summary, received_at, created_at").eq("tenant_id", tenantId).eq("object_type", "opportunities").eq("object_id", opp.id).limit(20),
      admin.from("inbound_emails").select(EMAIL_COLUMNS).eq("tenant_id", tenantId).eq("linked_object_type", "opportunities").eq("linked_object_id", opp.id).order("received_at", { ascending: false }).limit(200),
    ]);
    if (src.error) { if (!isMissingRelation(src.error)) console.error("[tender] interactions sources", src.error.message); } else sources = (src.data ?? []) as SourceRow[];
    if (mail.error) { if (!isMissingRelation(mail.error)) console.error("[tender] interactions mail", mail.error.message); } else mails = (mail.data ?? []) as Record<string, unknown>[];
  }

  const names = await loadActorNames(admin, tenantId, [...messages.map((m) => m.sent_by), ...mails.map((m) => (m.created_by as string | null) ?? null)]);
  const hidden = mails.length ? await hiddenEmailIds(admin, tenantId, userId, role === "admin", mails.map((m) => m.id as string)) : new Set<string>();

  const linked = linkSends(messages, sends.rows);
  for (const m of messages) {
    const sentTo = readToText(m.to_text);
    const files = linked.files.get(m.id);
    parts.push({
      key: `msg:${m.id}`, kind: "message", direction: "out", at: m.sent_at, who: m.sent_by ? names.get(m.sent_by) ?? null : null, to: sentTo.to, subject: m.subject,
      text: excerpt(safeDecrypt(m.body), MESSAGE_TEXT_CHARS), inbox_id: null, redirected: m.redirected === true || sentTo.redirected,
      attachments: files?.attachments, version_no: files?.version_no ?? null,
    });
  }
  for (const s of linked.alone) {
    const sentTo = readToText(s.to_text);
    parts.push({
      key: `send:${s.id}`, kind: "document", direction: "out", at: s.sent_at, who: s.sent_by_name, to: sentTo.to,
      subject: `${SEND_DOCUMENT_LABEL[s.document]} · ${SEND_CHANNEL_LABEL[s.channel].toLowerCase()}`,
      text: s.note, inbox_id: null, redirected: sentTo.redirected, attachments: [SEND_DOCUMENT_LABEL[s.document]], version_no: s.version_no,
    });
  }
  for (const raw of mails) {
    const e = toEmail(raw, true);
    const canOpen = !hidden.has(e.id);
    const incoming = e.direction === "in";
    parts.push({
      key: `mail:${e.id}`, kind: incoming ? "received" : "reply", direction: e.direction, at: e.received_at,
      who: incoming ? personOf(e.from_name, e.from_address) : (e.created_by ? names.get(e.created_by) ?? null : null),
      to: e.to_addresses.length ? e.to_addresses.join(", ") : null, subject: e.subject || null,
      text: canOpen ? excerpt(e.body_text ?? e.snippet) : null, inbox_id: canOpen ? e.id : null, redirected: e.send_status === "redirected", mail_id: e.id,
    });
  }
  for (const r of sources) {
    parts.push({
      key: `src:${r.source_email_id ?? r.created_at}`, kind: "source", direction: "in", at: r.received_at ?? r.created_at, who: personOf(r.from_name, r.from_address),
      to: null, subject: r.subject, text: excerpt(safeDecrypt(r.summary)), inbox_id: null, redirected: false, source_email_id: r.source_email_id,
    });
  }

  const entries = mergeTimeline(parts);
  const contact = await loadDealContact(req);
  const suggested = [...new Set([...(contact.email ? [contact.email.trim().toLowerCase()] : []), ...suggestRecipients(entries)])].slice(0, 6);
  return {
    entries, suggested, subject: defaultSubject(entries, tender.tender_no ?? null, opp.title),
    messagesPending, mailReady: !!defaultMailer() && !messagesPending, inbox: inboxOn, bid: await loadBidDraft(req, contact),
  };
}

type Prepared = { tenant: NotifyTenant; attachments: TenderMailAttachment[]; unpriced: number };

/** The tender's own files, built by the same writers as the downloads (the selling rate and amount only: no cost, no markup). */
async function prepare(req: TenderDealRequest, documents: readonly EmailDocument[]): Promise<({ ok: true } & Prepared) | { ok: false; status: number; error: string }> {
  const { admin, tenantId, opp } = req;
  // Both tables are checked BEFORE anything is sent, so a message or a file that went is never left off the timeline.
  const ready = await admin.from("tender_client_messages").select("id").eq("tenant_id", tenantId).eq("opportunity_id", opp.id).limit(1);
  if (ready.error) return isMissingSchema(ready.error) ? { ok: false, status: 503, error: PENDING_MESSAGES } : { ok: false, status: 500, error: ready.error.message };
  if (documents.length > 0 && (await listSends(admin, tenantId, opp.id)).pending) return { ok: false, status: 503, error: PENDING_SENDS };
  const tenant = await loadNotifyTenant(admin, tenantId);
  if (!tenant) return { ok: false, status: 404, error: "Not found" };
  const attachments: TenderMailAttachment[] = [];
  let unpriced = 0;
  for (const document of documents) {
    const file = document === "priced_boq" ? await exportPriced(req) : await exportAnswerSheet(req);
    if (!file.ok) return { ok: false, status: file.status, error: `${SEND_DOCUMENT_LABEL[document]}: ${file.error}` };
    attachments.push({ filename: file.fileName, content: file.buffer });
    unpriced = Math.max(unpriced, file.unpriced);
  }
  return { ok: true, tenant, attachments, unpriced };
}

/** The email exactly as it will go, without sending or recording anything. */
export async function previewClientMessage(req: TenderDealRequest, input: ComposeInput): Promise<{ ok: true; preview: EmailPreview } | { ok: false; status: number; error: string }> {
  const made = await prepare(req, input.documents);
  if (!made.ok) return made;
  const routed = resolveOutbound(emailOutputFor({ is_demo: made.tenant.is_demo, config: made.tenant.config }), { to: [input.to], subject: input.subject, text: input.body });
  if (!routed.ok) return { ok: false, status: 409, error: routed.error };
  const warnings: string[] = [];
  if (made.unpriced > 0) warnings.push(`${made.unpriced} line${made.unpriced === 1 ? " has" : "s have"} no rate and will be blank in the attached file.`);
  if (input.documents.length > 0) {
    const state = await bidState(req);
    if (!state) warnings.push("No bid version has been submitted. The attached file has the prices as they are now.");
    else if (state.changed) warnings.push(`The prices changed after version ${state.latest.version_no} was submitted. The attached file has the prices as they are now.`);
  }
  return {
    ok: true,
    preview: {
      from: tenderFrom(made.tenant), to: input.to, subject: input.subject, html: plainTextToHtml(input.body),
      attachments: made.attachments.map((a) => ({ name: a.filename, bytes: a.content.length })),
      redirected_to: routed.email.redirected ? routed.email.to.join(", ") : null, warnings,
    },
  };
}

/** Sends one email to the client through the tender (resolveOutbound inside), keeps it on the timeline and writes the change log. */
export async function sendClientMessage(req: TenderDealRequest, input: ComposeInput): Promise<{ ok: true; redirected: boolean; intended: string[] } | { ok: false; status: number; error: string }> {
  const { admin, supabase, tenantId, userId, opp } = req;
  const mailer = defaultMailer();
  if (!mailer) return { ok: false, status: 503, error: "Email is not set up on this server" };
  const made = await prepare(req, input.documents);
  if (!made.ok) return made;
  // Read before the send, so nothing that can fail stands between the send and its records.
  const state = input.documents.length > 0 ? await bidState(req) : null;
  const versionNo = state && !state.changed ? state.latest.version_no : null;

  const user = await getAuthUser();
  const result = await sendTenderMailDetailed(admin, made.tenant, {
    to: [input.to], subject: input.subject, text: input.body, dealId: opp.id, dealLabel: `${opp.ref ?? ""} ${opp.title}`.trim(),
    actorId: user?.id ?? userId, actorEmail: user?.email, ...(made.attachments.length ? { attachments: made.attachments } : {}),
  }, mailer);
  if (!result.ok) return { ok: false, status: result.stage === "route" ? 409 : 502, error: result.error };

  const toText = messageToText(result);
  const sentAt = new Date().toISOString();
  const { error } = await admin.from("tender_client_messages").insert({
    tenant_id: tenantId, opportunity_id: opp.id, sent_at: sentAt, sent_by: userId, to_text: toText, subject: input.subject, body: encrypt(input.body), redirected: result.redirected,
  });
  if (error) return { ok: false, status: 500, error: `The email went, but it could not be kept on the timeline: ${error.message}` };

  for (const document of input.documents) {
    const saved = await recordSend(req, { channel: "email", document, to_text: toText, note: null, version_no: versionNo }, { sentAt });
    if (!saved.ok) return { ok: false, status: saved.status, error: `The email went, but it could not be recorded under Sent to client: ${saved.error}` };
  }

  await logChange(supabase, {
    tenantId, objectType: "opportunity_tenders", objectId: opp.id, objectLabel: `${opp.ref ?? ""} ${opp.title}`.trim(), action: "update",
    actorId: user?.id ?? userId, actorEmail: user?.email,
    changes: [{ field: "Email to client", from: null, to: `${input.subject} · ${toText}`.slice(0, 300) }],
  });
  return { ok: true, redirected: result.redirected, intended: result.intended };
}
