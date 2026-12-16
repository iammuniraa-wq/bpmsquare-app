import { NextResponse, type NextRequest } from "next/server";
import { failResponse } from "@/lib/drawings/http";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { loadLinesOfProject } from "@/lib/contractProjects/flowServer";
import { getTenant } from "@/lib/tenant";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import { ensureDefaultType, listTypes, openDrawingRequest, UUID_RE } from "@/lib/drawings/server";

// GET /api/drawings/options[?opportunity_id=]  what the new-drawing form offers: the active drawing types, the tenders and projects of this
// workspace to file the drawing under, and (once a tender is chosen) that tender's buildings (its WBS items). Every list is tenant-scoped and
// capped; a table that does not exist yet (tender edition off, WBS pending) simply gives an empty list.

export async function GET(request: NextRequest) {
  const gate = await openDrawingRequest();
  if (!gate.ok) return failResponse(gate);
  const { admin, tenantId } = gate.req;
  await ensureDefaultType(admin, tenantId);
  const { rows: types } = await listTypes(admin, tenantId);

  const { data: tenderRows } = await admin.from("opportunity_tenders").select("opportunity_id").eq("tenant_id", tenantId).limit(500);
  const oppIds = ((tenderRows ?? []) as { opportunity_id: string }[]).map((r) => r.opportunity_id);
  const { data: opps } = oppIds.length ? await admin.from("opportunities").select("id, ref, title").eq("tenant_id", tenantId).in("id", oppIds).order("created_at", { ascending: false }).limit(500) : { data: [] };
  const oppId = request.nextUrl.searchParams.get("opportunity_id");
  // The project flow files a drawing on any open deal, not only on a tender, and on a line of the project's own BOQ.
  const flow = isDrawingsFlow((await getTenant())?.config);
  const { data: deals } = flow ? await admin.from("opportunities").select("id, ref, title").eq("tenant_id", tenantId).eq("outcome", "open").order("created_at", { ascending: false }).limit(500) : { data: null };
  const own = flow && oppId && UUID_RE.test(oppId) ? (await admin.from("opportunities").select("id, ref, title").eq("id", oppId).eq("tenant_id", tenantId).limit(1)).data : null;
  const listed = flow ? [...new Map([...(deals ?? []), ...(opps ?? []), ...(own ?? [])].map((o) => [(o as { id: string }).id, o])).values()] : opps ?? [];
  const projectId = request.nextUrl.searchParams.get("project_id");
  const boqLines = flow && projectId ? (await loadLinesOfProject(admin, tenantId, projectId)).map((l) => ({ id: l.id, label: `${l.no}. ${l.text}`.slice(0, 120) })) : [];
  const { data: projects } = await admin.from("contract_projects").select("id, ref, name").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(500);

  let buildings: { id: string; label: string }[] = [];
  if (oppId && UUID_RE.test(oppId)) {
    const { data } = await admin.from("tender_wbs_items").select("id, code, name").eq("tenant_id", tenantId).eq("opportunity_id", oppId).order("sort_order", { ascending: true }).limit(500);
    buildings = ((data ?? []) as { id: string; code: string; name: string }[]).map((b) => ({ id: b.id, label: `${b.code} ${b.name}`.trim() }));
  }
  // The workspace's rule for reading a drawing number out of a file name: with it the form can pair several dropped sheets. Null: one file at a time.
  const cfg = await loadCadMapping(admin, tenantId);
  return NextResponse.json({
    sheetNumbers: cfg ? cfg.numbers : null,
    types: types.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, numbering_pattern: t.numbering_pattern })),
    tenders: (listed as { id: string; ref: string | null; title: string }[]).map((o) => ({ id: o.id, label: `${o.ref ?? ""} ${o.title}`.trim() })),
    projects: ((projects ?? []) as { id: string; ref: string | null; name: string }[]).map((p) => ({ id: p.id, label: `${p.ref ?? ""} ${p.name}`.trim() })),
    buildings,
    ...(flow ? { flow: true, boq_lines: boqLines } : {}),
  });
}
