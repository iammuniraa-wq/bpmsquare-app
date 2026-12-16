import { NextResponse, type NextRequest } from "next/server";
import { cleanCurrency, cleanDate, cleanMoney, cleanName, createProject, loadTenderSource, projectNameFromDeal } from "@/lib/contractProjects/create";
import { listProjects } from "@/lib/contractProjects/list";
import { loadRevision, openProjectRequest, type ProjectCtx } from "@/lib/contractProjects/server";
import { fillFromTender } from "@/lib/contractProjects/allocationServer";
import type { ProjectRow } from "@/lib/contractProjects/types";
import { canUseQuoteSource, loadQuoteSource, type QuoteSourceRequest } from "@/lib/contractProjects/fromQuote";
import { getTenant, tenantHasFeature } from "@/lib/tenant";
import { resolveCurrency } from "@/lib/currency";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { finishFlowProject } from "@/lib/contractProjects/afterCreate";

// Contract projects (docs/design/gcc-tender-deals.md section 15, migration 0226). Behind the platform-admin flag `contract_projects`:
// a workspace without it gets a 404 and nothing is read. Making one from a tender also needs `gcc_tender`; from a quote, the module of that quote.
//
// GET  /api/contract-projects?status=&q=&sort=&dir=&page=&page_size=
//        -> { rows: [{ id, ref, name, status, account_id, account_name, contract_value, currency, budget_total, budget_state,
//                      margin_pct, planned_end, updated_at }], total, counts, page, page_size, pages, needsDatabaseUpdate? }
//      Header fields and totals only; the budget lines are on /api/contract-projects/[id]/budget.
// POST /api/contract-projects
//        { opportunity_id }                                  from an AWARDED tender of this workspace: one project per tender (409 otherwise)
//        { standard_quote_id | quotation_id | estimate_id, name?, manager_id?, planned_start? }   from an ACCEPTED standard quote, a WON quotation, or
//                                                            the standard quote made from an estimate: one project per quote (409 { already_exists, project_id }).
//                                                            On the drawings flow also d365_project_id: the answer then carries { drawings, d365_error }.
//                                                            503 { needsDatabaseUpdate } while migration 0248 is pending (nothing is made).
//        { name, account_id?, contract_value?, currency?, planned_start?, planned_end?, manager_id? }   by hand
//      Every foreign id is verified against this workspace. -> 201 { id, ref, revision_id, unmapped_codes?, skipped?, budget_note?, filled?: { lines, total }, wbs?: { items, lines, split, unassigned, pending, text } }
//      A tender gives the contract lines, and the draft baseline then takes the costs RECORDED on that tender (the same copy as "Fill from
//      tender costs": the winning bid's cost, else the BOQ rows). No cost is guessed: a line with no recorded cost stays not allocated.

/**
 * The costs recorded on the tender, copied into the new draft baseline (KAMCO run, 2026-11-19: a project from a costed tender opened with a
 * budget of 0 and nothing pointed at the button). Best effort: the project is already made, so a failure here leaves it as it was (lines
 * not allocated, the button on the Budget tab still there) and is never the request's failure.
 */
async function fillNewProject(req: ProjectCtx, project: ProjectRow, revisionId: string): Promise<{ lines: number; total: number } | null> {
  try {
    const revision = await loadRevision(req.admin, req.tenantId, project.id, revisionId);
    if (!revision || revision.status !== "draft") return null;
    const done = await fillFromTender({ req, project }, revision, false);
    return done.ok && done.filled > 0 ? { lines: done.filled, total: done.total } : null;
  } catch (e) {
    console.error("[contract-projects] tender costs not copied on create", (e as Error).message);
    return null;
  }
}

function quoteSourceOf(body: Record<string, unknown>): QuoteSourceRequest | null {
  const pick = (v: unknown) => (typeof v === "string" && v ? v : null);
  if (pick(body.standard_quote_id)) return { type: "standard_quote", id: pick(body.standard_quote_id) as string };
  if (pick(body.quotation_id)) return { type: "quotation", id: pick(body.quotation_id) as string };
  if (pick(body.estimate_id)) return { type: "estimate", id: pick(body.estimate_id) as string };
  return null;
}

export async function GET(request: NextRequest) {
  const gate = await openProjectRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const sp = new URL(request.url).searchParams;
  const out = await listProjects(gate.req.admin, gate.req.tenantId, {
    status: sp.get("status"), q: sp.get("q"), sort: sp.get("sort"), dir: sp.get("dir"),
    page: Number(sp.get("page")) || 1, pageSize: Number(sp.get("page_size")) || 25,
  });
  return NextResponse.json({
    rows: out.rows, total: out.total, counts: out.counts, page: out.page, page_size: out.pageSize, pages: Math.max(1, Math.ceil(out.total / out.pageSize)),
    ...(out.pending ? { needsDatabaseUpdate: true } : {}),
  });
}

export async function POST(request: NextRequest) {
  const gate = await openProjectRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { req } = gate;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const quoteReq = quoteSourceOf(body);
  if (quoteReq) {
    if (!(await canUseQuoteSource(req, quoteReq.type))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const src = await loadQuoteSource(req.admin, req.tenantId, quoteReq);
    if (!src.ok) return NextResponse.json({ error: src.error, ...(src.extra ?? {}) }, { status: src.status });
    const s = src.source;
    const manager = typeof body.manager_id === "string" && body.manager_id ? body.manager_id : null;
    const made = await createProject(req, {
      name: cleanName(body.name) ?? s.title, account_id: s.accountId, source_opportunity_id: s.opportunityId,
      source: { type: s.source.type, id: s.source.id, label: s.source.ref }, contract_value: s.contractValue, currency: s.currency,
      planned_start: cleanDate(body.planned_start), planned_end: cleanDate(body.planned_end), manager_id: manager, lines: s.lines, budget_note: s.budgetNote, buildingLabels: s.buildingLabels,
    });
    if (!made.ok) return NextResponse.json({ error: made.error, ...(made.extra ?? {}) }, { status: made.status });
    const flow = isDrawingsFlow((await getTenant())?.config)
      ? await finishFlowProject(req, made.project, { opportunityId: s.opportunityId, d365ProjectId: typeof body.d365_project_id === "string" && body.d365_project_id ? body.d365_project_id : null })
      : null;
    return NextResponse.json({ ...(flow ?? {}), id: made.project.id, ref: made.project.ref, revision_id: made.revisionId, source_type: s.source.type, lines: s.lines.length, skipped: s.skipped, budget_note: s.budgetNote }, { status: 201 });
  }

  if (typeof body.opportunity_id === "string" && body.opportunity_id) {
    if (!(await tenantHasFeature(req.supabase, req.tenantId, "gcc_tender"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const src = await loadTenderSource(req.admin, req.tenantId, body.opportunity_id);
    if (!src.ok) return NextResponse.json({ error: src.error }, { status: src.status });
    const s = src.source;
    const made = await createProject(req, {
      name: cleanName(body.name) ?? projectNameFromDeal(s.title), account_id: s.accountId, source_opportunity_id: body.opportunity_id,
      contract_value: s.contractValue, currency: s.currency, planned_start: null, planned_end: null, manager_id: null, lines: s.lines, budget_note: s.budgetNote,
    });
    if (!made.ok) return NextResponse.json({ error: made.error, ...(made.extra ?? {}) }, { status: made.status });
    const filled = await fillNewProject(req, made.project, made.revisionId);
    return NextResponse.json(
      {
        id: made.project.id, ref: made.project.ref, revision_id: made.revisionId, unmapped_codes: s.unmappedCodes, skipped: s.skipped, budget_note: s.budgetNote,
        ...(filled ? { filled } : {}),
        // The tender's WBS copied to the project; `pending` while migration 0243 is not applied (the project is made without one).
        wbs: made.wbs ? { items: made.wbs.items, lines: made.wbs.lines, split: made.wbs.split, unassigned: made.wbs.unassigned, pending: made.wbs.pending || made.wbs.failed, text: made.wbs.text } : null,
      },
      { status: 201 },
    );
  }

  const name = cleanName(body.name);
  if (!name) return NextResponse.json({ error: "Give the project a name" }, { status: 400 });
  const value = body.contract_value === undefined || body.contract_value === null || body.contract_value === "" ? 0 : cleanMoney(body.contract_value);
  if (value === null) return NextResponse.json({ error: "Contract value must be a number of 0 or more" }, { status: 422 });
  const tenant = await getTenant();
  const made = await createProject(req, {
    name, account_id: typeof body.account_id === "string" && body.account_id ? body.account_id : null, source_opportunity_id: null,
    contract_value: value, currency: cleanCurrency(body.currency) ?? resolveCurrency(tenant?.config).code,
    planned_start: cleanDate(body.planned_start), planned_end: cleanDate(body.planned_end),
    manager_id: typeof body.manager_id === "string" && body.manager_id ? body.manager_id : null, lines: [],
  });
  if (!made.ok) return NextResponse.json({ error: made.error, ...(made.extra ?? {}) }, { status: made.status });
  return NextResponse.json({ id: made.project.id, ref: made.project.ref, revision_id: made.revisionId }, { status: 201 });
}
