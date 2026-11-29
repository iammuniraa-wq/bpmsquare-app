import { NextResponse, type NextRequest } from "next/server";
import { listWorksheets, openWorksheetRequest, worksheetRows } from "@/lib/tender/rateWorksheet/server";

// Rate worksheet (docs/design/rate-worksheet.md): "Copy from another worksheet". Every route in this folder opens through
// openWorksheetRequest(): the platform-admin flag rate_worksheet, then the door of the tender estimate routes. Anything else is a 404.
//
// GET ?q=text&except=<estimate id>   the saved worksheets of this workspace, newest first
// GET ?from=<estimate id>            the rows of one of them, per unit (a worksheet of another workspace is a 404)

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openWorksheetRequest(id, "view");
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const from = req.nextUrl.searchParams.get("from");
  if (from) {
    const out = await worksheetRows(gate.req, from);
    if (!out) return NextResponse.json({ error: "Worksheet not found" }, { status: 404 });
    return NextResponse.json(out);
  }
  const items = await listWorksheets(gate.req, req.nextUrl.searchParams.get("q") ?? "", req.nextUrl.searchParams.get("except"));
  return NextResponse.json({ items });
}
