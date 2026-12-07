import { NextResponse, type NextRequest } from "next/server";
import { failResponse } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadProposal } from "@/lib/drawings/proposalStore";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import { createProductFromProposal, productStateOf, sendSelection } from "@/lib/cad/productServer";
import { flagOn } from "@/lib/middleware/ops";
import { loadFoStates } from "@/lib/drawings/foStateServer";
import { readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import { loadD365 } from "@/lib/connectors/d365/server";
import type { ProductAnswer } from "@/lib/cad/view";

// The product made from an accepted proposal (docs/design/pcbs-cad-extraction.md section 12, slice 4).
// GET  -> the BPMSquare product of this drawing: its lines, whether the ticks and the product agree, what an earlier send recorded.
// POST -> "Accept and create": accepts the proposal when it is not, then creates or updates the ONE product of this drawing from the ticked values and
//         lines. Only ticked lines are written; the others are removed from the product. A draft revision with editing rights; nothing goes to the ERP.
// The revision is opened for THIS workspace first (404 otherwise); a workspace without reading rules gets 404.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId, role } = opened.req;
  const cfg = await loadCadMapping(admin, tenantId);
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const loaded = await loadProposal(admin, tenantId, opened.revision.id);
  if (loaded.kind !== "ok") return NextResponse.json({ canSend: false, product: null, erp_linked: false, sent: null, in_sync: false } satisfies ProductAnswer);
  const state = await productStateOf(opened.req, opened.drawing, loaded.stored.proposal.base);
  const sel = state.product ? await sendSelection(admin, tenantId, opened.drawing, loaded.stored.proposal) : null;
  const canSend = role === "admin" && (await flagOn(admin, tenantId));
  const states = state.sent ? await loadFoStates(admin, tenantId, { revisionIds: [opened.revision.id] }) : null;
  const settings = canSend && state.sent ? await readItemPushSettings(admin, tenantId) : null;
  const fo = states ? { row: states.rows[0] ?? null, approver: settings?.ok === true && settings.resolved.approval.approver.trim() !== "", canApprove: canSend, pending: states.pending } : null;
  const conn = state.sent ? await loadD365(admin, tenantId) : null;
  const d365 = conn ? { company: conn.cfg.company ?? null, url: /^https:\/\//i.test(conn.cfg.environment_url ?? "") ? conn.cfg.environment_url.replace(/\/+$/, "") : null } : null;
  return NextResponse.json({ canSend, ...state, in_sync: sel?.ok === true && sel.inSync, fo, d365 } satisfies ProductAnswer);
}

export async function POST(_request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  const cfg = await loadCadMapping(opened.req.admin, opened.req.tenantId);
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const done = await createProductFromProposal(opened.req, opened.drawing, opened.revision, cfg);
  if (!done.ok) return failResponse(done);
  return NextResponse.json({ outcome: done.outcome, proposal: done.proposal }, { status: done.outcome.created ? 201 : 200 });
}
