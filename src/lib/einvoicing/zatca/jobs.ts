import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES, tenantOrigin } from "@/lib/constants";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutputRules";
import { logEmail } from "@/lib/emailLog";
import { logChange } from "@/lib/changeLog";
import { defaultMailer, displayName, loadNotifyTenant, memberEmails, type TenderMailer } from "@/lib/tender/notify";
import { isSchemaPending } from "@/lib/marketing/pending";
import { submitDocument } from "./submit";
import { DOCUMENTS, SupabaseZatcaStore, UNITS, UNIT_PUBLIC_COLUMNS } from "./supabaseStore";
import { daysLeft, dueExpiryAlert } from "./units";
import type { UnitRow } from "./types";

// The two ZATCA jobs (design 10.3). Both run per workspace through runPerTenant; every query below carries
// .eq("tenant_id", tenantId) on the service-role client. Emails go to the workspace's admins through resolveOutbound
// (a demo workspace is redirect-only) and are logged in email_log.

export const DEADLINE_ALERT_MS = 6 * 60 * 60 * 1000;
const BATCH = 40;

/** Workspaces with a connected unit: the only ones either job looks at. */
export async function zatcaTenants(admin: SupabaseClient): Promise<{ pending: boolean; ids: string[] }> {
  const { data, error } = await admin.from(UNITS).select("tenant_id").eq("is_current", true).eq("step", "done").neq("status", "disconnected").limit(5000);
  if (error) return { pending: isSchemaPending(error), ids: [] };
  return { pending: false, ids: [...new Set(((data ?? []) as { tenant_id: string }[]).map((r) => r.tenant_id))] };
}

async function adminEmails(admin: SupabaseClient, tenantId: string): Promise<string[]> {
  const { data } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).eq("role", "admin");
  return (await memberEmails(admin, tenantId, ((data ?? []) as { user_id: string }[]).map((r) => r.user_id))).map((m) => m.email);
}

async function mailAdmins(admin: SupabaseClient, tenantId: string, msg: { subject: string; text: string; relatedId: string; label: string }, mailer: TenderMailer | null): Promise<boolean> {
  const t = await loadNotifyTenant(admin, tenantId);
  const to = await adminEmails(admin, tenantId);
  if (!t || to.length === 0) return false;
  const routed = resolveOutbound(emailOutputFor({ is_demo: t.is_demo, config: t.config }), { to, subject: msg.subject, text: msg.text });
  const log = (status: "sent" | "failed", toEmail: string, error?: string) => logEmail(admin, {
    tenantId, kind: "invoice", toEmail, subject: msg.subject, status, error, relatedObjectType: "einvoice_unit", relatedObjectId: msg.relatedId, relatedObjectLabel: msg.label,
  });
  if (!routed.ok) { await log("failed", to.join(", "), routed.error); return false; }
  if (!mailer) { await log("failed", to.join(", "), "Email sending isn't configured (missing RESEND_API_KEY)."); return false; }
  const from = `${displayName(t.name)} <${(t.slug || "invoices").toLowerCase().replace(/[^a-z0-9._-]/g, "") || "invoices"}@${process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com"}>`;
  let error: string | null = null;
  try {
    error = (await mailer.send({ from, to: routed.email.to, subject: routed.email.subject, text: routed.email.text })).error ?? null;
  } catch (e) {
    error = (e as Error).message;
  }
  await log(error ? "failed" : "sent", routed.email.to.join(", "), error ?? undefined);
  return !error;
}

const pageLink = async (admin: SupabaseClient, tenantId: string) => `${tenantOrigin((await loadNotifyTenant(admin, tenantId))?.custom_domain ?? null)}${ROUTES.settingsMiddleware}?connector=zatca`;

export type QueueRun = { sent: number; accepted: number; rejected: number; waiting: number; failed: number; alerts: number };

/** Every 5 minutes: due documents oldest counter first, then the 24-hour reporting guard. */
export async function runZatcaQueue(admin: SupabaseClient, tenantId: string, a: { deadline: number; now?: Date; mailer?: TenderMailer | null }): Promise<QueueRun> {
  const now = a.now ?? new Date();
  const out: QueueRun = { sent: 0, accepted: 0, rejected: 0, waiting: 0, failed: 0, alerts: 0 };
  const store = new SupabaseZatcaStore(admin, tenantId);
  const staleClaim = new Date(now.getTime() - 2 * 60_000).toISOString();
  const { data } = await admin.from(DOCUMENTS).select("id, next_attempt_at")
    .eq("tenant_id", tenantId)
    .or(`status.eq.prepared,and(status.eq.submitted,claimed_at.lt.${staleClaim})`)
    .order("icv", { ascending: true }).limit(BATCH);
  for (const d of (data ?? []) as { id: string; next_attempt_at: string | null }[]) {
    if (Date.now() > a.deadline) break;
    if (d.next_attempt_at && new Date(d.next_attempt_at) > now) continue;
    const r = await submitDocument(store, d.id, { now });
    if (r.status === "busy" || r.status === "skipped") continue;
    out.sent++;
    if (r.status === "cleared" || r.status === "reported") out.accepted++;
    else if (r.status === "rejected") out.rejected++;
    else if (r.status === "failed") out.failed++;
    else out.waiting++;
  }

  const soon = new Date(now.getTime() + DEADLINE_ALERT_MS).toISOString();
  const { data: due } = await admin.from(DOCUMENTS).select("id, invoice_id, deadline_at")
    .eq("tenant_id", tenantId).eq("flow", "reporting").in("status", ["prepared", "submitted", "failed"])
    .eq("deadline_alerted", false).lte("deadline_at", soon).limit(50);
  const rows = (due ?? []) as { id: string; invoice_id: string; deadline_at: string }[];
  if (rows.length > 0) {
    const { data: invs } = await admin.from("invoices").select("id, ref").eq("tenant_id", tenantId).in("id", rows.map((r) => r.invoice_id));
    const refs = ((invs ?? []) as { ref: string }[]).map((i) => i.ref).join(", ");
    const sent = await mailAdmins(admin, tenantId, {
      subject: `ZATCA: ${rows.length} simplified invoice(s) not reported yet`,
      text: `These invoices must be reported to ZATCA within 24 hours of issue and have not been accepted yet: ${refs}.\n\nOpen the ZATCA queue: ${await pageLink(admin, tenantId)}`,
      relatedId: rows[0].id, label: "ZATCA queue",
    }, a.mailer === undefined ? defaultMailer() : a.mailer);
    if (sent) {
      await admin.from(DOCUMENTS).update({ deadline_alerted: true }).eq("tenant_id", tenantId).in("id", rows.map((r) => r.id));
      out.alerts++;
    }
  }
  return out;
}

export type DailyRun = { checked: number; alerted: number; expired: number };

/** Daily: certificate expiry warnings at 30, 14, 7 and 0 days; an expired certificate stops the unit. */
export async function runZatcaDaily(admin: SupabaseClient, tenantId: string, a: { now?: Date; mailer?: TenderMailer | null } = {}): Promise<DailyRun> {
  const now = a.now ?? new Date();
  const out: DailyRun = { checked: 0, alerted: 0, expired: 0 };
  const { data } = await admin.from(UNITS).select(UNIT_PUBLIC_COLUMNS).eq("tenant_id", tenantId).eq("is_current", true).eq("step", "done").in("status", ["active", "error"]);
  for (const u of (data ?? []) as unknown as UnitRow[]) {
    out.checked++;
    const days = daysLeft(u.cert_not_after, now);
    const level = dueExpiryAlert(days, u.expiry_alerted);
    if (days != null && days < 0) {
      await admin.from(UNITS).update({ status: "expired", updated_at: now.toISOString() }).eq("id", u.id).eq("tenant_id", tenantId);
      await logChange(admin, { tenantId, objectType: "einvoice_unit", objectId: u.id, objectLabel: `${u.common_name ?? u.seller_key} (${u.environment})`, action: "update", via: "ZATCA job", changes: [{ field: "ZATCA", from: u.status, to: "Certificate expired" }] });
      out.expired++;
    }
    if (level == null) continue;
    const sent = await mailAdmins(admin, tenantId, {
      subject: level === 0 ? "ZATCA certificate expired" : `ZATCA certificate expires in ${days} day(s)`,
      text: `${level === 0 ? "The ZATCA certificate of" : "Renew the ZATCA certificate of"} ${u.common_name ?? "your unit"} (${u.environment}) ${level === 0 ? "has expired; invoices are not sent until it is renewed" : `before ${u.cert_not_after?.slice(0, 10)}`}. Renew it with a one-time code from Fatoora: ${await pageLink(admin, tenantId)}`,
      relatedId: u.id, label: u.common_name ?? u.seller_key,
    }, a.mailer === undefined ? defaultMailer() : a.mailer);
    if (sent) {
      await admin.from(UNITS).update({ expiry_alerted: level }).eq("id", u.id).eq("tenant_id", tenantId);
      out.alerted++;
    }
  }
  return out;
}
