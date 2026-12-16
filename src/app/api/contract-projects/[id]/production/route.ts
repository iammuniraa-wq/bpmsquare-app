import { NextResponse, type NextRequest } from "next/server";
import { loadProject, openProjectRequest, UUID_RE } from "@/lib/contractProjects/server";
import { projectProduction, refreshProjectProduction } from "@/lib/contractProjects/productionServer";

// The production orders of a contract project. GET -> the stored copy. POST -> reads this project's orders from D365 now, then answers the same.
// Anyone who may open the project may read and refresh them: it changes nothing in D365. The workspace always comes from the session.
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

async function open(id: string) {
  if (!UUID_RE.test(id)) return null;
  const gate = await openProjectRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const found = await loadProject(gate.req.admin, gate.req.tenantId, id);
  return found.kind === "ok" ? { req: gate.req, project: found.project } : null;
}
const missing = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(_request: NextRequest, { params }: Ctx) {
  const o = await open((await params).id);
  if (!o) return missing();
  if (o instanceof NextResponse) return o;
  return NextResponse.json(await projectProduction(o.req.admin, o.req.tenantId, o.project));
}

export async function POST(_request: NextRequest, { params }: Ctx) {
  const o = await open((await params).id);
  if (!o) return missing();
  if (o instanceof NextResponse) return o;
  const r = await refreshProjectProduction(o.req.admin, o.req.tenantId, o.project);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ...(await projectProduction(o.req.admin, o.req.tenantId, o.project)), found: r.found });
}
