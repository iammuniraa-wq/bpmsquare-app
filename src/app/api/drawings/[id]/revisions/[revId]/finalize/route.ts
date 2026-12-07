import { after, NextResponse, type NextRequest } from "next/server";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { finalizeUpload } from "@/lib/drawings/writes";
import { claimAutoRead, rereadMainOf, runAutoRead } from "@/lib/cad/autoReadServer";

// POST { name, sha256 } -> the revision with its file recorded: step 2 of attaching a file. The server reads the first bytes of what is in
// storage, decides what it really is (SVG and HTML are refused whatever the name), takes the size from storage, and keeps the fingerprint the
// browser computed. That fingerprint is checked again, against the stored bytes, when the revision is released.
// A PDF or DXF sheet is then read in the background (after the response; see autoReadServer.ts), so the engineer only reviews. That read can never fail this call.

export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  const body = (await jsonBody(request)) ?? {};
  const out = await finalizeUpload(opened.req, opened.drawing, opened.revision, body);
  if (!out.ok) return failResponse(out);
  const claim = await claimAutoRead(opened.req, opened.drawing, out.revision);
  if (claim) {
    try { after(() => runAutoRead(claim)); } catch { /* no request scope (a test); the row is shown as failed once stale and a person reads by hand */ }
  } else {
    // A rebar drawing or extra sheet landing after its main drawing was read: the main drawing's review is made again so it sees this sheet.
    try { after(() => rereadMainOf(opened.req, opened.drawing, out.revision)); } catch { /* as above */ }
  }
  return NextResponse.json(out.revision);
}
