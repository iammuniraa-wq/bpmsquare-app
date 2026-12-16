import { NextResponse, type NextRequest } from "next/server";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadProposal } from "@/lib/drawings/proposalStore";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import { sendSelection } from "@/lib/cad/productServer";
import { checkItemPush, sendItemPush } from "@/lib/connectors/d365/itemPush/server";
import { erpNumbersOf } from "@/lib/connectors/d365/itemPush/compare";
import { flagOn } from "@/lib/middleware/ops";
import { refreshFoState } from "@/lib/drawings/foStateServer";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { requirementAfterPush } from "@/lib/contractProjects/itemRequirementsServer";
import { getTenant } from "@/lib/tenant";

// Check and Send of ONE product to Finance & Operations, through the existing item push (docs/design/pcbs-cad-extraction.md section 12, slice 4).
// POST { mode: "check" | "send" }
//   check -> { ok:true, result } reads F&O, writes nothing; each row carries the BOM lines that would be sent beside the lines F&O holds.
//   send  -> { ok:true, result, item_number, bom_id }; or { ok:false, headline, fix }.
// The push is given the one product of THIS drawing and an allow-list of its ticked components: a line that is not ticked is never read by the push,
// whatever else the product's stored bill of materials holds. A workspace admin of a workspace with the integration middleware only (the same gate as
// the push itself). A product whose lines no longer match the ticks is refused: accept and create again first.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true, admin: true });
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId, userId } = opened.req;
  const cfg = await loadCadMapping(admin, tenantId);
  if (!cfg || !(await flagOn(admin, tenantId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await jsonBody(request);
  if (body?.mode !== "check" && body?.mode !== "send") return NextResponse.json({ ok: false, headline: "mode must be check or send.", fix: null }, { status: 422 });

  const loaded = await loadProposal(admin, tenantId, opened.revision.id);
  if (loaded.kind !== "ok") return NextResponse.json({ ok: false, headline: "There is no proposal on this revision.", fix: "Read the sheet first." }, { status: 404 });
  const proposal = loaded.stored.proposal;
  if (!proposal.accepted) return NextResponse.json({ ok: false, headline: "The product is not accepted yet.", fix: "Use Accept and create first." }, { status: 409 });
  const sel = await sendSelection(admin, tenantId, opened.drawing, proposal);
  if (!sel.ok) return NextResponse.json({ ok: false, headline: sel.error, fix: null }, { status: 409 });
  if (!sel.inSync) return NextResponse.json({ ok: false, headline: "The ticks changed after the product was made.", fix: "Use Accept and create again, then send." }, { status: 409 });

  const selection = { product_ids: [sel.productId], bom_allow: { [sel.productId]: sel.allow } };
  if (body.mode === "check") {
    const r = await checkItemPush(admin, tenantId, { ...selection, detail: true });
    return NextResponse.json(r, { status: r.ok ? 200 : r.status });
  }
  const r = await sendItemPush(admin, tenantId, userId, selection);
  if (!r.ok) return NextResponse.json(r, { status: r.status });
  // What D365 says about the new draft BOM: waiting for approval, normally. A failed read does not undo the send; the Send tab has Refresh.
  const fo = await refreshFoState(admin, tenantId, { drawingId: opened.drawing.id, revisionId: opened.revision.id, productId: sel.productId, sku: proposal.base }).catch(() => null);
  // The project flow: a pushed item is at once a line of the project's item requirements. A failure here does not undo the push.
  const projectId = opened.drawing.project_id;
  const requirement = r.result.ok && projectId && isDrawingsFlow((await getTenant())?.config)
    ? await requirementAfterPush(admin, tenantId, projectId, userId, { sku: proposal.base, drawingId: opened.drawing.id, revisionId: opened.revision.id }).catch(() => "none" as const)
    : null;
  return NextResponse.json({ requirement, ...r, ...erpNumbersOf(r.result.steps, proposal.base), fo: fo && fo.ok ? fo.row : null });
}
