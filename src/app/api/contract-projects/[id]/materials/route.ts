import { NextResponse, type NextRequest } from "next/server";
import { openProjectRequest } from "@/lib/contractProjects/server";
import { issuedResponse } from "@/lib/logistics/issuedServer";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openProjectRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return issuedResponse("project", (await params).id);
}
