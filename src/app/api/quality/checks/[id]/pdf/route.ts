import { NextResponse, type NextRequest } from "next/server";
import { printUrlToPdf } from "@/lib/pdf/printUrlToPdf";
import { rfiPrint } from "@/lib/quality/printData";
import { answer, failureResponse, notFoundResponse, openQualityRequest } from "@/lib/quality/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/quality/checks/[id]/pdf -> application/pdf of the Request for inspection. The record must be this workspace's before anything is rendered.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { id } = await params;
  try {
    const data = await rfiPrint(gate.req, id);
    if (!data) return notFoundResponse();
    const r = await printUrlToPdf(new URL(`/quality/checks/${id}/print`, new URL(req.url).origin).toString(), { cookie: req.headers.get("cookie") ?? "" });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const name = data.refNo.replace(/[^A-Za-z0-9._-]+/g, "-");
    return new NextResponse(new Uint8Array(r.pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"` } });
  } catch (e) {
    return failureResponse(e);
  }
}
