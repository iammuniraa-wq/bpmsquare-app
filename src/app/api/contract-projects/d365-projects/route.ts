import { NextResponse, type NextRequest } from "next/server";
import { openProjectRequest } from "@/lib/contractProjects/server";
import { lookupD365Projects } from "@/lib/contractProjects/d365Link";

// GET ?q=  the Dynamics 365 projects to choose from while a project is being created (there is no project id yet). The same live list, through the
// workspace's own connection, as /api/contract-projects/[id]/d365-project. { available, projects[], capped?, reason?, error? }
export async function GET(request: NextRequest) {
  const gate = await openProjectRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const r = await lookupD365Projects(gate.req.admin, gate.req.tenantId, new URL(request.url).searchParams.get("q") ?? "");
  if (!r.ok) return NextResponse.json({ available: true, projects: [], error: r.error });
  if (!r.available) return NextResponse.json({ available: false, projects: [], reason: r.reason });
  return NextResponse.json({ available: true, projects: r.projects, capped: r.capped });
}
