import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { loadEinvoiceTenant } from "@/lib/einvoicing/server";

// GET -> the invoice's ZATCA XML: ZATCA's cleared XML for a cleared standard invoice, our signed XML otherwise.
// Any member who can open the invoice may download it; 404 without e-invoicing or without a document.

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  let tenantId: string;
  try {
    const t = await requireTenantUser();
    tenantId = t.tenantId;
    if (!(await loadEinvoiceTenant(t.supabase, tenantId)).on) return NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return NextResponse.json({ error: err.message ?? "Unauthorized" }, { status: err.status ?? 401 });
  }
  const { id } = await params;
  const admin = createAdminSupabase();
  const { data: inv } = await admin.from("invoices").select("ref, einvoice_document_id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  const row = inv as { ref?: string; einvoice_document_id?: string | null } | null;
  if (!row?.einvoice_document_id) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: doc } = await admin.from("einvoice_documents").select("xml_signed, xml_cleared, environment").eq("id", row.einvoice_document_id).eq("tenant_id", tenantId).maybeSingle();
  const d = doc as { xml_signed?: string; xml_cleared?: string | null; environment?: string } | null;
  const xml = d?.xml_cleared ?? d?.xml_signed;
  if (!xml) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const name = `${(row.ref ?? "invoice").replace(/[^A-Za-z0-9._-]/g, "_")}${d?.environment === "production" ? "" : "-test"}.xml`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
