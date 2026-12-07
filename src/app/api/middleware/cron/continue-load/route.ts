import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { createAdminSupabase } from "@/lib/supabase-server";
import { isReadbackKey } from "@/lib/connectors/d365/types";
import { runChunk, triggerNextChunk } from "@/lib/erpInsights/chainServer";

// POST { tenant_id, entity, n } -- the next chunk of a staged first load (production orders / item requirements). Called only by this app itself
// (resync route, or the previous chunk) with the cron secret; the tenant comes from that trusted call, never from a user session. It answers at once and
// does the read after the response, then starts the following chunk the same way until the load is done, fails, or stops moving.
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = (v: string) => createHash("sha256").update(v).digest();

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(auth), digest(`Bearer ${secret}`))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { tenant_id?: unknown; entity?: unknown; n?: unknown };
  if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id) || typeof body.entity !== "string" || !isReadbackKey(body.entity)) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const tenantId = body.tenant_id;
  const entity = body.entity;
  const n = typeof body.n === "number" && Number.isInteger(body.n) && body.n >= 0 ? body.n : 0;
  const origin = req.nextUrl.origin;
  after(async () => {
    const more = await runChunk(createAdminSupabase(), tenantId, entity, n + 1).catch(() => false);
    if (more) await triggerNextChunk(origin, tenantId, entity, n + 1);
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
}
