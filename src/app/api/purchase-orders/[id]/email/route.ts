import { NextResponse, type NextRequest } from "next/server";
import { Resend } from "resend";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getTenant } from "@/lib/tenant";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutput";
import { logEmail } from "@/lib/emailLog";
import { logChange } from "@/lib/changeLog";
import { renderPurchaseOrderPdf } from "@/lib/purchaseOrders/printServer";
import { PdfBusyError } from "@/lib/pdf/renderPdf";
import { poNumber } from "@/lib/pdf/purchaseOrder";
import { cleanFileName, extraFilesProblem } from "@/lib/purchaseOrders/emailAttachments";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/purchase-orders/[id]/email { email?, subject?, body? } -> the order PDF to the supplier (or the address given),
// routed by resolveOutbound (a demo workspace never reaches a real supplier). -> { ok, sentTo, redirected, intended }
// The same fields as multipart/form-data, plus up to five `files`, send those files beside the PDF (limits: emailAttachments.ts).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const gate = await assertObjectFeature(tenantId, "purchase_orders");
  if (gate) return gate;
  const tenant = await getTenant();
  if (!tenant || tenant.id !== tenantId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { id } = await params;

  const { data: head } = await supabase.from("purchase_orders").select("status").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!head) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (head.status === "cancelled") return NextResponse.json({ error: "A cancelled purchase order can't be sent." }, { status: 409 });
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ error: "Email sending isn't configured yet (missing RESEND_API_KEY)." }, { status: 500 });

  let body: { email?: unknown; subject?: unknown; body?: unknown } = {};
  let extras: { filename: string; content: Buffer }[] = [];
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "The form could not be read." }, { status: 400 });
    body = { email: form.get("email"), subject: form.get("subject"), body: form.get("body") };
    const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
    const problem = extraFilesProblem(files);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    extras = await Promise.all(files.map(async (f) => ({ filename: cleanFileName(f.name), content: Buffer.from(await f.arrayBuffer()) })));
  } else {
    body = (await req.json().catch(() => ({}))) as typeof body;
  }
  let doc;
  try {
    doc = await renderPurchaseOrderPdf(supabase, tenant, id);
  } catch (e) {
    if (e instanceof PdfBusyError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("purchase order email: pdf failed", e);
    return NextResponse.json({ error: "Failed to generate the purchase order PDF" }, { status: 502 });
  }
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const override = typeof body.email === "string" ? body.email.trim() : "";
  const recipient = override || doc.supplier?.email || "";
  if (!recipient) return NextResponse.json({ error: "No email address on file for this supplier." }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return NextResponse.json({ error: "That doesn't look like a valid email address." }, { status: 400 });

  const companyName = tenant.name || "our team";
  const number = poNumber(doc.po);
  const subject = typeof body.subject === "string" && body.subject.trim() ? body.subject.trim() : `Purchase order ${number} from ${companyName}`;
  const text = typeof body.body === "string" && body.body.trim()
    ? body.body
    : `Dear ${doc.supplier?.name ?? "Sir/Madam"},\n\nPlease find attached our purchase order ${number}.\n\nRegards,\n${companyName}`;

  const routed = resolveOutbound(emailOutputFor(tenant), { to: [recipient], subject, text });
  if (!routed.ok) return NextResponse.json({ error: routed.error }, { status: 400 });
  const mail = routed.email;

  const sendingDomain = process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com";
  const fromLocalPart = (tenant.slug || "orders").toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: `${companyName} <${fromLocalPart}@${sendingDomain}>`,
    to: mail.to,
    replyTo: tenant.company_info?.email || undefined,
    subject: mail.subject,
    text: mail.text,
    attachments: [{ filename: doc.filename, content: doc.pdf }, ...extras],
  });
  const sendError = result.error ?? null;

  const user = await getAuthUser();
  await logEmail(supabase, {
    tenantId, kind: "purchase_order", toEmail: mail.to.join(", "), subject: mail.subject, status: sendError ? "failed" : "sent", error: sendError?.message,
    relatedObjectType: "purchase_orders", relatedObjectId: id, relatedObjectLabel: doc.po.ref, actorId: user?.id, actorEmail: user?.email,
  });
  if (sendError) {
    console.error("[purchase-orders/email] send failed", sendError);
    return NextResponse.json({ error: "Failed to send email" }, { status: 502 });
  }
  await logChange(supabase, {
    tenantId, objectType: "purchase_orders", objectId: id, objectLabel: doc.po.ref, action: "update", actorId: user?.id, actorEmail: user?.email,
    changes: [
      { field: "Emailed", from: null, to: mail.redirected ? `${mail.to.join(", ")} (redirected; addressed to ${recipient})` : recipient },
      { field: "Attachments", from: null, to: [doc.filename, ...extras.map((x) => x.filename)].join(", ") },
    ],
  });

  return NextResponse.json({ ok: true, sentTo: mail.to.join(", "), redirected: mail.redirected, intended: recipient });
}
