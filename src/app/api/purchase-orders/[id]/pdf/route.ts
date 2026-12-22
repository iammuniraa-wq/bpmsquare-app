import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getTenant } from "@/lib/tenant";
import { renderPurchaseOrderPdf } from "@/lib/purchaseOrders/printServer";
import { PdfBusyError } from "@/lib/pdf/renderPdf";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/purchase-orders/[id]/pdf -> the printed order. Shown in the browser; ?download=1 saves it.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
  try {
    const doc = await renderPurchaseOrderPdf(supabase, tenant, id);
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const how = req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new NextResponse(new Uint8Array(doc.pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `${how}; filename="${doc.filename}"` },
    });
  } catch (e) {
    if (e instanceof PdfBusyError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("purchase order pdf failed", e);
    return NextResponse.json({ error: "PDF generation failed" }, { status: 500 });
  }
}
