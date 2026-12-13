import { NextResponse, type NextRequest } from "next/server";
import { applyBoqLines, insertDwSource, openBoqRequest } from "@/lib/tender/boq/server";
import { cleanReviewedLines, toBoqLines, type LineLanguage } from "@/lib/tender/read/proposal";

// POST /api/opportunities/[id]/boq/read  { lines, language: "original"|"english", source_name? }
// Saves the BOQ lines a person checked after "Read tender package" as the deal's Bill of quantities. The lines go through the same
// applyBoqLines as an Excel upload (a second read updates by item number, priced lines are never silently removed); the source is a new
// version with no stored workbook, labelled "Read from documents". The deal is re-checked by openBoqRequest: a tender of THIS workspace and
// the caller's Pipeline edit grant; nothing about the deal is taken from the body.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBoqRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const reviewed = cleanReviewedLines(body.lines);
  if (!reviewed) return NextResponse.json({ error: "The lines could not be read. Read the documents again." }, { status: 400 });
  const language: LineLanguage = body.language === "english" ? "english" : "original";
  const lines = toBoqLines(reviewed, language);
  const name = typeof body.source_name === "string" && body.source_name.trim() ? body.source_name.trim().slice(0, 80) : "Tender documents";
  const src = await insertDwSource(gate.req, { fileName: `${name}.csv`, lineCount: lines.length, sheetName: "Read from documents" });
  if (!src.ok) return NextResponse.json({ error: src.error }, { status: src.status });
  const applied = await applyBoqLines(gate.req, lines, { id: src.sourceId, fileLabel: src.fileLabel, previous: src.previous, logField: "BOQ read from documents" });
  if (!applied.ok) return NextResponse.json({ error: applied.error }, { status: applied.status });
  return NextResponse.json(applied);
}
