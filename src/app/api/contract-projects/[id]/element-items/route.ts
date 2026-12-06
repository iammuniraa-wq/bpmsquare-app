import { NextResponse, type NextRequest } from "next/server";
import { loadProject, openProjectRequest, UUID_RE } from "@/lib/contractProjects/server";
import { tenantHasFeature } from "@/lib/tenant";
import { getAuthUser } from "@/lib/supabase-server";
import { applyPlan, buildPreview, loadProjectElements, loadRules, planItems } from "@/lib/elementItems/server";
import type { Unavailable } from "@/lib/elementItems/view";

// GET  /api/contract-projects/[id]/element-items
//        -> the preview: what "Create items and BOM" WOULD do for the released drawing elements of this project (and of the tender it was made
//           from). Changes nothing. { available: false, reason, message } when the workspace has no rules, the drawing register is not on, or a
//           database update is pending; never a crash.
// POST /api/contract-projects/[id]/element-items
//        -> writes it: one finished item per element number (found by item number first, so pressing again changes nothing that is already right),
//           its bill of materials against the raw materials already in BPMSquare, and the route proposal kept beside the item.
//           Needs the edit grant on Contract Projects.
// Behind contract_projects and drawing_register; a project of another workspace is a 404. The rules are the workspace's own (Settings are not
// involved: an admin edits them on this tab).

type Ctx = { params: Promise<{ id: string }> };

const gone = (reason: Unavailable["reason"], message: string): Unavailable => ({ available: false, reason, message });

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openProjectRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { admin, supabase, tenantId } = gate.req;
  if (!(await tenantHasFeature(supabase, tenantId, "drawing_register"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const found = await loadProject(admin, tenantId, id);
  if (found.kind === "pending") return NextResponse.json(gone("pending", "Contract projects need a database update. Ask your administrator to apply it."));
  if (found.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });

  const rules = await loadRules(admin, tenantId);
  if (!rules.config) return NextResponse.json(gone("no_rules", "This workspace has no element rules yet."));
  const { rows, pending } = await loadProjectElements(admin, tenantId, found.project);
  if (pending) return NextResponse.json(gone("pending", "The drawing register needs a database update. Ask your administrator to apply it."));
  if (rows.length === 0) return NextResponse.json(gone("no_drawings", "No released drawing with elements is filed under this project or its tender yet."));

  const plan = await planItems(admin, tenantId, rules.config, rows);
  return NextResponse.json({ ...buildPreview(plan, { source: rules.source, config: rules.config }), canEdit: gate.req.canEdit, isAdmin: gate.req.role === "admin", config: gate.req.role === "admin" ? rules.config : undefined });
}

export async function POST(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openProjectRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  if (!(await tenantHasFeature(supabase, tenantId, "drawing_register"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const found = await loadProject(admin, tenantId, id);
  if (found.kind === "pending") return NextResponse.json({ error: "Contract projects need a database update. Ask your administrator to apply it." }, { status: 503 });
  if (found.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (found.project.status === "closed") return NextResponse.json({ error: "This project is closed" }, { status: 409 });

  const rules = await loadRules(admin, tenantId);
  if (!rules.config) return NextResponse.json({ error: "This workspace has no element rules yet" }, { status: 422 });
  const { rows, pending } = await loadProjectElements(admin, tenantId, found.project);
  if (pending) return NextResponse.json({ error: "The drawing register needs a database update. Ask your administrator to apply it." }, { status: 503 });
  if (rows.length === 0) return NextResponse.json({ error: "No released drawing with elements is filed under this project yet" }, { status: 422 });

  const plan = await planItems(admin, tenantId, rules.config, rows);
  const actorEmail = (await getAuthUser())?.email ?? null;
  const result = await applyPlan(admin, tenantId, plan, { projectId: id, actorId: userId, actorEmail, linkTablePending: plan.link_table_pending });
  return NextResponse.json({ result, pending_links: plan.link_table_pending });
}
