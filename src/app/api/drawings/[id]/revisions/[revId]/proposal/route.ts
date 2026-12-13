import { NextResponse, type NextRequest } from "next/server";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadProposal } from "@/lib/drawings/proposalStore";
import { noteManualRead } from "@/lib/cad/autoReadServer";
import { editProposal, isDxfName, isPdfName, listProducts, loadCadMapping, proposeProduct } from "@/lib/cad/proposalServer";
import type { ProposalAnswer } from "@/lib/cad/view";
import { revisionLocked } from "@/lib/drawings/foStateServer";

// The Review view of a PDF sheet or a DXF (docs/design/pcbs-cad-extraction.md section 5).
// GET   -> this revision's proposed product and the proposed products of the same project or tender.
// POST  -> read the sheet (and the product's rebar drawing) and propose the product; { ai: true } also asks the model for what the text did not give.
// PATCH -> one change by a person ({ path, value }) or the acceptance of the product ({ accept }). Logged.
// The revision is loaded for THIS workspace first (openRevision, 404 otherwise). A workspace whose extension has no reading rules gets a plain 404, so
// the view does not exist for it. Writes need editing rights on the register and a draft revision. While migration 0269 is pending GET answers
// { available: false } and the writes say so. Nothing is sent to the ERP from here.

type Ctx = { params: Promise<{ id: string; revId: string }> };

// A large DXF (20+ MB) takes longer than the default to read.
export const maxDuration = 300;

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId, canEdit } = opened.req;
  const cfg = await loadCadMapping(admin, tenantId);
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const base = { canRun: canEdit, draft: opened.revision.status === "draft", pdf: isPdfName(opened.revision.file_name), file: isPdfName(opened.revision.file_name) ? "pdf" as const : isDxfName(opened.revision.file_name) ? "dxf" as const : null, thisDrawing: opened.drawing.id };
  const loaded = await loadProposal(admin, tenantId, opened.revision.id);
  if (loaded.kind === "pending") return NextResponse.json({ ...base, available: false, proposal: null, products: [] } satisfies ProposalAnswer);
  const products = await listProducts(opened.req, opened.drawing);
  const locked = await revisionLocked(admin, tenantId, opened.revision.id);
  return NextResponse.json({ ...base, locked, available: true, proposal: loaded.kind === "ok" ? loaded.stored.proposal : null, products } satisfies ProposalAnswer);
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  const cfg = await loadCadMapping(opened.req.admin, opened.req.tenantId);
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await jsonBody(request)) ?? {};
  const done = await proposeProduct(opened.req, opened.drawing, opened.revision, cfg, { ai: body.ai === true, force: body.force === true });
  await noteManualRead(opened.req, opened.revision, done.ok ? { ok: true, lines: done.proposal.lines.length } : { ok: false, error: done.error });
  if (!done.ok) return failResponse(done);
  return NextResponse.json({ proposal: done.proposal }, { status: 201 });
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  const cfg = await loadCadMapping(opened.req.admin, opened.req.tenantId);
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Send the change as JSON" }, { status: 400 });
  const done = await editProposal(opened.req, opened.drawing, opened.revision, cfg, body);
  if (!done.ok) return failResponse(done);
  return NextResponse.json({ proposal: done.proposal });
}
