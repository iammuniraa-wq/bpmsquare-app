import "server-only";
import { logChange, logChangeBatch } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { verifyD365Project } from "./d365Link";
import { moveDealDrawings } from "./flowServer";
import type { ProjectCtx } from "./server";
import type { ProjectRow } from "./types";

// What happens right after a project is made from an awarded quote on the drawings flow: the deal's drawings move in, and the D365 project that was
// picked is linked. The project is already there, so a problem here is reported beside it and never undoes it.

export async function finishFlowProject(req: ProjectCtx, project: ProjectRow, opts: { opportunityId: string | null; d365ProjectId: string | null }): Promise<{ drawings: number; d365_error: string | null }> {
  const user = await getAuthUser();
  const label = `${project.ref ?? ""} ${project.name}`.trim();
  const moved = await moveDealDrawings(req.admin, req.tenantId, opts.opportunityId, project.id);
  if (moved.length) {
    await logChangeBatch(req.supabase, moved.map((d) => ({
      tenantId: req.tenantId, objectType: "drawings", objectId: d.id, objectLabel: `${d.drawing_no} ${d.title}`, action: "update" as const, actorId: user?.id, actorEmail: user?.email,
      changes: [{ field: "Project", from: null, to: label }],
    })));
  }
  return { drawings: moved.length, d365_error: opts.d365ProjectId ? await link(req, project, opts.d365ProjectId, label, user) : null };
}

async function link(req: ProjectCtx, project: ProjectRow, wanted: string, label: string, user: Awaited<ReturnType<typeof getAuthUser>>): Promise<string | null> {
  if (req.role !== "admin" && project.manager_id !== req.userId) return "Only a workspace admin or the project manager can link a D365 project.";
  const v = await verifyD365Project(req.admin, req.tenantId, wanted.trim());
  if (!v.ok) return v.error;
  if (!v.project) return "D365 has no project with that number.";
  const { data: taken } = await req.admin.from("contract_projects").select("ref, name").eq("tenant_id", req.tenantId).eq("erp_id", v.project.id).neq("id", project.id).limit(1).maybeSingle();
  if (taken) return `That D365 project is already linked to ${(taken as { ref: string | null; name: string }).ref ?? (taken as { name: string }).name}.`;
  const { error } = await req.admin.from("contract_projects").update({ erp_id: v.project.id, erp_system: "dynamics365", updated_at: new Date().toISOString() }).eq("id", project.id).eq("tenant_id", req.tenantId);
  if (error) return "The D365 project could not be linked.";
  await logChange(req.supabase, { tenantId: req.tenantId, objectType: "contract_projects", objectId: project.id, objectLabel: label, action: "update", actorId: user?.id, actorEmail: user?.email, changes: [{ field: "Dynamics 365 project", from: null, to: v.project.id }] });
  return null;
}
