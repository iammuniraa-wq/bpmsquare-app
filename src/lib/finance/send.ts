import "server-only";
import { NextResponse } from "next/server";
import { Resend } from "resend";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTenant } from "@/lib/tenant";
import { logEmail } from "@/lib/emailLog";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutput";
import { logChange } from "@/lib/changeLog";
import { htmlToPdf } from "@/lib/pdf/htmlToPdf";
import { sheetHtml, type Sheet } from "@/lib/pdf/logistics/sheet";
import { decryptAccount } from "@/lib/encryption";
import { bad } from "./server";

// PDF and email for the finance papers (voucher, statement). Email goes through resolveOutbound so a demo workspace never
// reaches a real customer, is logged in the email log and in change history.

export async function sheetPdf(admin: SupabaseClient, tenantId: string, sheet: Omit<Sheet, "company">): Promise<Response> {
  const { data } = await admin.from("tenants").select("name").eq("id", tenantId).maybeSingle();
  try {
    const pdf = await htmlToPdf(sheetHtml({ ...sheet, company: (data as { name?: string } | null)?.name ?? "" }));
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sheet.ref.replace(/[^\w.-]+/g, "_")}.pdf"` } });
  } catch (e) {
    console.error("[finance pdf]", (e as Error).message);
    return bad("Could not make the PDF", 502);
  }
}

export async function emailSheet(admin: SupabaseClient, a: {
  tenantId: string; userId: string; email: string | null; accountId: string; typed: unknown; sheet: Omit<Sheet, "company">;
  /** The party is a supplier (a payment advice), so the address on file is the supplier's. */
  partyType?: "account" | "supplier";
  subject: string; text: string; objectType: string; objectId: string; objectLabel: string;
}): Promise<Response> {
  const tenant = await getTenant();
  if (!tenant) return bad("Not found", 404);
  if (!process.env.RESEND_API_KEY) return bad("Email sending isn't configured yet", 500);
  const typed = typeof a.typed === "string" ? a.typed.trim() : "";
  let onFile: string | null = null;
  if (!typed && a.partyType === "supplier") {
    const { data: sup } = await admin.from("suppliers").select("email").eq("id", a.accountId).eq("tenant_id", a.tenantId).maybeSingle();
    onFile = (sup as { email: string | null } | null)?.email ?? null;
  } else if (!typed) {
    const { data: account } = await admin.from("accounts").select("*").eq("id", a.accountId).eq("tenant_id", a.tenantId).maybeSingle();
    onFile = account ? decryptAccount(account).email : null;
  }
  const recipient = typed || onFile;
  if (!recipient) return bad(a.partyType === "supplier" ? "No email address on file for this supplier" : "No email address on file for this customer");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return bad("That doesn't look like an email address");
  let pdf: Buffer;
  try {
    pdf = await htmlToPdf(sheetHtml({ ...a.sheet, company: tenant.name }));
  } catch (e) {
    console.error("[finance email] pdf", (e as Error).message);
    return bad("Could not make the PDF", 502);
  }
  const routed = resolveOutbound(emailOutputFor(tenant), { to: [recipient], subject: `${a.subject} from ${tenant.name}`, text: `${a.text}\n\nRegards,\n${tenant.name}` });
  if (!routed.ok) return bad(routed.error);
  const mail = routed.email;
  const domain = process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com";
  const from = (tenant.slug || "finance").toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: `${tenant.name} <${from}@${domain}>`, to: mail.to, replyTo: tenant.company_info?.email || undefined,
    subject: mail.subject, text: mail.text, attachments: [{ filename: `${a.sheet.ref.replace(/[^\w.-]+/g, "_")}.pdf`, content: pdf }],
  });
  await logEmail(admin, {
    tenantId: a.tenantId, kind: "invoice", toEmail: mail.to.join(", "), subject: mail.subject, status: result.error ? "failed" : "sent", error: result.error?.message,
    relatedObjectType: a.objectType, relatedObjectId: a.objectId, relatedObjectLabel: a.objectLabel, actorId: a.userId, actorEmail: a.email ?? undefined,
  });
  if (result.error) {
    console.error("[finance email] send failed", result.error);
    return bad("Failed to send email", 502);
  }
  await logChange(admin, {
    tenantId: a.tenantId, objectType: a.objectType, objectId: a.objectId, objectLabel: a.objectLabel, action: "update", actorId: a.userId, actorEmail: a.email,
    changes: [{ field: "Emailed", from: null, to: mail.redirected ? `${mail.to.join(", ")} (redirected; addressed to ${recipient})` : recipient }],
  });
  return NextResponse.json({ ok: true, sentTo: mail.to.join(", "), redirected: mail.redirected });
}
