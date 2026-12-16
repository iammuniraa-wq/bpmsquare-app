import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { loadProject, needsUpdate, openProjectRequest, UUID_RE } from "@/lib/contractProjects/server";
import { lookupD365Projects, verifyD365Project } from "@/lib/contractProjects/d365Link";
import { createD365Project, createPlan } from "@/lib/contractProjects/d365CreateServer";

// The link between a contract project and a Dynamics 365 project (contract_projects.erp_id / erp_system).
// GET ?q=  -> { available, linked: {id}|null, canLink, projects[] }: a live, searchable list of the D365 projects, through the workspace's own connection.
// PUT { project_id: string | null } -> links (the id is checked against D365 first) or unlinks. A workspace admin or the project's manager only; the
//          change is logged. One D365 project belongs to one contract project of the workspace.
// GET ?plan=1 -> what creating the project in D365 would send (numbers, customer, the drawings still to go). Reads BPMSquare only.
// POST { project_no, contract_no } -> creates the customer (when D365 has none), the project contract and the project in D365, and links it.
//          The same people who may link. { ok, erp_id, steps } or { error, steps }: pressing again goes on where it stopped.
// The workspace always comes from the session. The D365 project number is never taken on trust.

export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

async function open(id: string) {
  if (!UUID_RE.test(id)) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const gate = await openProjectRequest();
  if (!gate.ok) return { error: NextResponse.json({ error: gate.error }, { status: gate.status }) } as const;
  const found = await loadProject(gate.req.admin, gate.req.tenantId, id);
  if (found.kind === "pending") return { error: NextResponse.json({ error: needsUpdate().error, needsDatabaseUpdate: true }, { status: 503 }) } as const;
  if (found.kind !== "ok") return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const canLink = gate.req.canEdit && (gate.req.role === "admin" || found.project.manager_id === gate.req.userId);
  return { req: gate.req, project: found.project, canLink } as const;
}

export async function GET(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const o = await open(id);
  if ("error" in o) return o.error;
  const linked = o.project.erp_id ? { id: o.project.erp_id } : null;
  if (!o.canLink) return NextResponse.json({ available: true, linked, canLink: false, projects: [] });
  if (new URL(request.url).searchParams.get("plan") === "1") return NextResponse.json(await createPlan(o.req, o.project));
  const r = await lookupD365Projects(o.req.admin, o.req.tenantId, new URL(request.url).searchParams.get("q") ?? "");
  if (!r.ok) return NextResponse.json({ available: true, linked, canLink: true, projects: [], error: r.error });
  if (!r.available) return NextResponse.json({ available: false, linked, canLink: true, projects: [], reason: r.reason });
  return NextResponse.json({ available: true, linked, canLink: true, projects: r.projects, capped: r.capped });
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const o = await open(id);
  if ("error" in o) return o.error;
  if (!o.canLink) return NextResponse.json({ error: "Only a workspace admin or the project manager can link a Dynamics 365 project" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { project_id?: unknown } | null;
  if (!body || !("project_id" in body)) return NextResponse.json({ error: "Send project_id" }, { status: 400 });
  const { admin, supabase, tenantId } = o.req;
  let erpId: string | null = null;
  if (body.project_id !== null && body.project_id !== "") {
    if (typeof body.project_id !== "string") return NextResponse.json({ error: "project_id must be text" }, { status: 422 });
    const v = await verifyD365Project(admin, tenantId, body.project_id.trim());
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: v.status });
    if (!v.project) return NextResponse.json({ error: "Dynamics 365 has no project with that number" }, { status: 404 });
    erpId = v.project.id;
    const { data: taken } = await admin.from("contract_projects").select("id, ref, name").eq("tenant_id", tenantId).eq("erp_id", erpId).neq("id", id).limit(1).maybeSingle();
    if (taken) return NextResponse.json({ error: `That Dynamics 365 project is already linked to ${(taken as { ref: string | null; name: string }).ref ?? (taken as { name: string }).name}` }, { status: 409 });
  }
  if ((o.project.erp_id ?? null) === erpId) return NextResponse.json({ ok: true, linked: erpId ? { id: erpId } : null });
  const { error } = await admin.from("contract_projects").update({ erp_id: erpId, erp_system: erpId ? "dynamics365" : null, updated_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "contract_projects", objectId: id, objectLabel: `${o.project.ref ?? ""} ${o.project.name}`.trim(), action: "update", actorId: user?.id, actorEmail: user?.email,
    changes: [{ field: "Dynamics 365 project", from: o.project.erp_id ?? null, to: erpId }],
  });
  return NextResponse.json({ ok: true, linked: erpId ? { id: erpId } : null });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const o = await open(id);
  if ("error" in o) return o.error;
  if (!o.canLink) return NextResponse.json({ error: "Only a workspace admin or the project manager can create the project in Dynamics 365" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { project_no?: unknown; contract_no?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Send project_no and contract_no" }, { status: 400 });
  const user = await getAuthUser();
  const r = await createD365Project(o.req, o.project, body, { id: o.req.userId, email: user?.email ?? null });
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error, steps: r.steps ?? [] }, { status: r.status });
}
