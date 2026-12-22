import { NextResponse, type NextRequest } from "next/server";
import { signedLink } from "@/lib/quality/filesServer";
import { answer, notFoundResponse, openQualityRequest } from "@/lib/quality/server";

// GET /api/quality/files/[id]  -> 307 to a 60-second signed link. The file is looked up by id AND workspace, then its record: another
//     workspace's id is a plain 404.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const url = await signedLink(gate.req.admin, gate.req.tenantId, (await params).id);
  return url ? NextResponse.redirect(url, 307) : notFoundResponse();
}
