import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/inbox/server";
import { poAccess } from "@/lib/sales/customerPoAccess";
import { acceptedPoFile, loadPos, recordCustomerPo } from "@/lib/sales/customerPoServer";
import { PO_FILE_EXT, PO_FILE_MAX_BYTES, parsePoInput } from "@/lib/sales/customerPo";
import { loadOpportunity } from "@/lib/sales/opportunityServer";

// GET  /api/opportunities/[id]/po  the customer POs recorded on this deal (newest first).
// POST /api/opportunities/[id]/po  multipart or JSON: po_number, po_date?, po_value?, note?, standard_quote_id?, file?
//      Records the PO and marks the deal awarded through its existing won flow (an already closed deal is not reopened).
// Behind the Pipeline module and the Pipeline workcenter. The deal and the quote are checked against THIS workspace.

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await poAccess(false);
    const { id } = await params;
    if (!UUID.test(id) || !(await loadOpportunity(ctx.admin, ctx.tenantId, id))) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    const { rows, pending } = await loadPos(ctx.admin, ctx.tenantId, id);
    return NextResponse.json({ pending, pos: rows });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await poAccess(true);
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: "Deal not found" }, { status: 404 });

    let fields: Record<string, unknown>;
    let upload: File | null = null;
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const f = form.get("file");
      upload = f instanceof File && f.size > 0 ? f : null;
    } else {
      fields = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    }

    const parsed = parsePoInput(fields);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
    const quoteId = typeof fields.standard_quote_id === "string" && fields.standard_quote_id ? fields.standard_quote_id : null;
    if (quoteId && !UUID.test(quoteId)) return NextResponse.json({ error: "Quote not found" }, { status: 404 });

    if (upload) {
      if (upload.size > PO_FILE_MAX_BYTES) return NextResponse.json({ error: "The file is too large (15 MB at most)." }, { status: 422 });
      if (!acceptedPoFile(upload.name)) return NextResponse.json({ error: `That file type is not accepted. Allowed: ${PO_FILE_EXT.join(", ")}.` }, { status: 422 });
    }

    const r = await recordCustomerPo(ctx.admin, {
      tenantId: ctx.tenantId, features: ctx.features, config: ctx.config, opportunityId: id, quoteId, input: parsed.value,
      file: upload ? { kind: "upload", buffer: Buffer.from(await upload.arrayBuffer()), name: upload.name, mime: upload.type || null, size: upload.size } : null,
      actor: { id: ctx.userId, email: ctx.email },
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true, po: r.po, award: r.award }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
