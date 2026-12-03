import { NextResponse, NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { deleteFile, fileLink, updateFile } from "@/lib/tender/technical/files";

// GET    /api/opportunities/[id]/technical/files/[fid] -- 303 to a 60 second link (a download unless it is a PDF or a picture).
// PATCH  { doc_type?, addendum_no?, requirement_id? }
// DELETE -- removes the record and the stored file.

type Context = { params: Promise<{ id: string; fid: string }> };

export async function GET(_req: NextRequest, { params }: Context) {
  const { id, fid } = await params;
  const gate = await openBidRequest(id, false);
  if (!gate.ok) return refused(gate);
  const link = await fileLink(gate.req, fid);
  if (!link.ok) return refused(link);
  return NextResponse.redirect(link.url, { status: 303, headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const { id, fid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await updateFile(gate.req, fid, await request.json().catch(() => null)));
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id, fid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await deleteFile(gate.req, fid));
}
