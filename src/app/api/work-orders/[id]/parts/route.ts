import type { NextRequest } from "next/server";
import { issuedResponse } from "@/lib/logistics/issuedServer";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return issuedResponse("work_order", (await params).id);
}
