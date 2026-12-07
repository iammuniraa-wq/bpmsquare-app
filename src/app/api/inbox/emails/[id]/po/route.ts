import { NextResponse, type NextRequest } from "next/server";
import { inboxAccess, errorResponse, loadEmailForViewer } from "@/lib/inbox/server";
import { finishConversion } from "@/lib/inbox/convert";
import { acceptedPoFile, recordCustomerPo } from "@/lib/sales/customerPoServer";
import { parsePoInput } from "@/lib/sales/customerPo";
import { canEditWorkcenter } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";

export const maxDuration = 60;

// POST /api/inbox/emails/[id]/po  { opportunity_id, po_number, po_date?, po_value?, note?, attachment_id? }
// "Attach as customer PO": the email is the customer's PO for a deal. Records the PO on that deal (and marks the deal
// awarded through its existing won flow), copies the chosen attachment as the PO file, and links the email to the deal
// when it is not already linked to something (the same step "Create from this email" ends with).
// The deal, the attachment and the email are all checked against THIS workspace and the person's channel team.

const UUID = /^[0-9a-f-]{36}$/i;
type Body = { opportunity_id?: unknown; attachment_id?: unknown } & Record<string, unknown>;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await inboxAccess(true);
    if (!ctx.features.pipeline || !canEditWorkcenter(ctx.perms, "pipeline")) return NextResponse.json({ error: "Your role cannot record a customer PO." }, { status: 403 });
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Body | null;
    if (!body) return NextResponse.json({ error: "Bad request" }, { status: 400 });

    const found = await loadEmailForViewer(ctx, id);
    if (!found) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const { email } = found;
    if (email.direction !== "in") return NextResponse.json({ error: "Only a customer's message can be a PO." }, { status: 422 });

    const oppId = typeof body.opportunity_id === "string" && UUID.test(body.opportunity_id) ? body.opportunity_id : null;
    if (!oppId) return NextResponse.json({ error: "Choose the deal this PO is for." }, { status: 422 });
    const parsed = parsePoInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });

    // The file: one of THIS email's own attachments, never a path from the request.
    let file: Parameters<typeof recordCustomerPo>[1]["file"] = null;
    if (typeof body.attachment_id === "string" && body.attachment_id) {
      if (!UUID.test(body.attachment_id)) return NextResponse.json({ error: "File not found" }, { status: 404 });
      const { data } = await ctx.admin.from("inbound_email_attachments").select("file_name, storage_path, mime_type, size_bytes")
        .eq("id", body.attachment_id).eq("email_id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
      const a = data as { file_name: string; storage_path: string; mime_type: string | null; size_bytes: number } | null;
      if (!a) return NextResponse.json({ error: "File not found" }, { status: 404 });
      if (!acceptedPoFile(a.file_name)) return NextResponse.json({ error: "That kind of file cannot be kept as a PO. Choose a PDF, image or document." }, { status: 422 });
      file = { kind: "copy", fromPath: a.storage_path, name: a.file_name, mime: a.mime_type, size: Number(a.size_bytes) };
    }

    const { data: tenantRow } = await ctx.admin.from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
    const r = await recordCustomerPo(ctx.admin, {
      tenantId: ctx.tenantId, features: ctx.features, config: (tenantRow?.config ?? {}) as Parameters<typeof recordCustomerPo>[1]["config"], opportunityId: oppId, input: parsed.value, file,
      sourceEmailId: id, actor: { id: ctx.userId, email: ctx.email },
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });

    // Link the email to the deal unless it already became something else (an enquiry that was already turned into a quote).
    let linked = false;
    if (!email.linked_object_id && !email.purged_at) {
      const { data: opp } = await ctx.admin.from("opportunities").select("ref, title, account_id").eq("id", oppId).eq("tenant_id", ctx.tenantId).maybeSingle();
      const o = opp as { ref: string | null; title: string; account_id: string | null } | null;
      const done = await finishConversion(ctx.admin, {
        tenantId: ctx.tenantId, emailId: id, objectType: "opportunities", objectId: oppId,
        objectLabel: `${o?.ref ?? ""} ${o?.title ?? ""}`.trim() || "Deal", accountId: o?.account_id ?? null, actor: { id: ctx.userId, email: ctx.email },
      });
      linked = done.ok;
    }
    return NextResponse.json({ ok: true, po: r.po, award: r.award, linked, href: ROUTES.pipelineDetail(oppId) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
