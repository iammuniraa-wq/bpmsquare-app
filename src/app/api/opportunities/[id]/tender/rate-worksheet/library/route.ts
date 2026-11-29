import { NextResponse, type NextRequest } from "next/server";
import { openWorksheetRequest, searchLibrary } from "@/lib/tender/rateWorksheet/server";

// Rate worksheet: the resource library is this workspace's Products catalogue. GET ?q=text -> { available, items: [{ id, name, uom,
// rate, group }] }. The rate is the product's cost, which is internal: the caller must be able to create estimates (the same people
// who see costs on an estimate), so this opens in write mode.

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openWorksheetRequest(id, "write");
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return NextResponse.json(await searchLibrary(gate.req, req.nextUrl.searchParams.get("q") ?? ""));
}
