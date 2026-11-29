import { NextResponse, type NextRequest } from "next/server";
import { applyWorksheet, openWorksheetRequest } from "@/lib/tender/rateWorksheet/server";

// Rate worksheet: POST prices the BOQ line from its SAVED worksheet through the existing estimate link (the whole estimate spread over
// the BOQ quantity, at the BOQ line's own markup). The request carries no figure. A closed tender, a worksheet saved for another
// quantity and a line another estimate already prices are refused (409).

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string; boqId: string }> }) {
  const { id, boqId } = await params;
  const gate = await openWorksheetRequest(id, "write");
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const out = await applyWorksheet(gate.req, boqId);
  if (!out.ok) return NextResponse.json({ error: out.error, ...(out.extra ?? {}) }, { status: out.status });
  return NextResponse.json({ ok: true, cost: out.cost, rate: out.rate, state: out.state });
}
