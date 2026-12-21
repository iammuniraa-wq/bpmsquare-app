import { NextResponse, type NextRequest } from "next/server";
import { failureResponse, loadBoard, openPlanRequest } from "@/lib/productionPlan/server";
import { LIST_LIMITS, parseList } from "@/lib/productionPlan/importList";
import { readGrid } from "@/lib/drawings/schedule";

// POST multipart { file } (.xlsx or .csv, up to 5 MB and 5,000 rows) -> { rows, matched, unmatched, columns }. Reads the list and says which item each row is.
// Nothing is stored: the screen turns the rows into suggestions a person accepts. Only cell values are read, never formulas.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Attach an Excel (.xlsx) or CSV file" }, { status: 400 });
  if (!/\.(xlsx|csv)$/i.test(file.name)) return NextResponse.json({ error: "The list must be an Excel (.xlsx) or CSV file" }, { status: 422 });
  if (file.size > LIST_LIMITS.maxBytes) return NextResponse.json({ error: "The file is larger than 5 MB" }, { status: 422 });

  const grid = await readGrid(file.name, new Uint8Array(await file.arrayBuffer()));
  if (!grid.ok) return NextResponse.json({ error: "This file could not be read. Save it as .xlsx or .csv and try again." }, { status: 422 });

  try {
    const board = await loadBoard(gate.req);
    if (board.pending) return NextResponse.json({ error: "A database update is needed before the production plan can be used. Ask your administrator to apply it.", needsDatabaseUpdate: true }, { status: 503 });
    const out = parseList(grid.grid.rows, board.items, board.today);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: 422 });
    return NextResponse.json({ rows: out.rows, matched: out.matched, unmatched: out.unmatched, columns: out.columns });
  } catch (e) {
    return failureResponse(e);
  }
}
