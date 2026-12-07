import { NextResponse, type NextRequest } from "next/server";
import { failResponse } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { autoReadState } from "@/lib/cad/autoReadServer";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import type { AutoReadAnswer } from "@/lib/cad/autoRead";

// GET -> where the background read of this revision's sheet stands: { available, state } with state null when nothing was read automatically.
// A workspace without the reading rules gets a plain 404 (the view does not exist for it); while migration 0274 is pending { available: false }.
// Read only: a read started by hand goes through the proposal route.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId } = opened.req;
  if (!(await loadCadMapping(admin, tenantId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json((await autoReadState(opened.req, opened.revision.id)) satisfies AutoReadAnswer);
}
