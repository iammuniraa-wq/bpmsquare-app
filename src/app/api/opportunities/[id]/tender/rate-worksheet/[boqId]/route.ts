import { NextResponse, type NextRequest } from "next/server";
import { openWorksheetRequest, saveWorksheet, worksheetState, type SaveBody } from "@/lib/tender/rateWorksheet/server";

// Rate worksheet of one BOQ line (docs/design/rate-worksheet.md).
//
// GET                                         the line, its saved worksheet (rows per one BOQ unit) and how it stands against the line
// PUT { rows, overhead_pct, updated_at? }     save. The first save makes the estimate; nothing is priced. A worksheet that already
//                                             prices the line is then shown as changed, to re-price on purpose.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; boqId: string }> }) {
  const { id, boqId } = await params;
  const gate = await openWorksheetRequest(id, "view");
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const out = await worksheetState(gate.req, boqId);
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out.state);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string; boqId: string }> }) {
  const { id, boqId } = await params;
  const gate = await openWorksheetRequest(id, "write");
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = (await req.json().catch(() => null)) as SaveBody | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A JSON body is required" }, { status: 422 });
  const out = await saveWorksheet(gate.req, boqId, body);
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out.state, { status: out.created ? 201 : 200 });
}
