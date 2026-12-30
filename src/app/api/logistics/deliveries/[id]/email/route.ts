import { NextResponse, type NextRequest } from "next/server";
import { Resend } from "resend";
import { getAuthUser } from "@/lib/supabase-server";
import { getTenant } from "@/lib/tenant";
import { logEmail } from "@/lib/emailLog";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutput";
import { logChange } from "@/lib/changeLog";
import { htmlToPdf } from "@/lib/pdf/htmlToPdf";
import { sheetHtml } from "@/lib/pdf/logistics/sheet";
import { decryptAccount, decryptContact } from "@/lib/encryption";
import { bad, guard } from "@/lib/logistics/server";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { deliverySheet } from "@/lib/logistics/deliverySheet";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { email? }: the delivery note (no prices) to the contact, else the customer, else the address given.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.status === "cancelled") return bad("A cancelled delivery can't be sent", 409);
  const tenant = await getTenant();
  if (!tenant) return bad("Not found", 404);
  if (!process.env.RESEND_API_KEY) return bad("Email sending isn't configured yet", 500);

  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const [{ data: account }, { data: contact }] = await Promise.all([
    row.account_id ? admin.from("accounts").select("*").eq("id", row.account_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.contact_id ? admin.from("contacts").select("*").eq("id", row.contact_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const typed = typeof body.email === "string" ? body.email.trim() : "";
  const recipient = typed || (contact ? decryptContact(contact).email : null) || (account ? decryptAccount(account).email : null);
  if (!recipient) return bad("No email address on file for this customer");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return bad("That doesn't look like an email address");

  const sheet = await deliverySheet(ctx, row, "note");
  let pdf: Buffer;
  try {
    pdf = await htmlToPdf(sheetHtml({ ...sheet, company: tenant.name }));
  } catch (e) {
    console.error("[deliveries/email] pdf", (e as Error).message);
    return bad("Could not make the PDF", 502);
  }
  const routed = resolveOutbound(emailOutputFor(tenant), {
    to: [recipient], subject: `Delivery note ${row.ref} from ${tenant.name}`, text: `Please find attached our delivery note ${row.ref}.\n\nRegards,\n${tenant.name}`,
  });
  if (!routed.ok) return bad(routed.error);
  const mail = routed.email;
  const domain = process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com";
  const from = (tenant.slug || "deliveries").toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: `${tenant.name} <${from}@${domain}>`, to: mail.to, replyTo: tenant.company_info?.email || undefined,
    subject: mail.subject, text: mail.text, attachments: [{ filename: `${row.ref}.pdf`, content: pdf }],
  });
  const user = await getAuthUser();
  await logEmail(admin, {
    tenantId, kind: "order", toEmail: mail.to.join(", "), subject: mail.subject, status: result.error ? "failed" : "sent", error: result.error?.message,
    relatedObjectType: "deliveries", relatedObjectId: row.id, relatedObjectLabel: row.ref, actorId: userId, actorEmail: user?.email,
  });
  if (result.error) {
    console.error("[deliveries/email] send failed", result.error);
    return bad("Failed to send email", 502);
  }
  await admin.from("deliveries").update({ sent_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId);
  await logChange(admin, {
    tenantId, objectType: "deliveries", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email,
    changes: [{ field: "Emailed", from: null, to: mail.redirected ? `${mail.to.join(", ")} (redirected; addressed to ${recipient})` : recipient }],
  });
  return NextResponse.json({ ok: true, sentTo: mail.to.join(", "), redirected: mail.redirected });
}
