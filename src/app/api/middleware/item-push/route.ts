import { NextResponse, type NextRequest } from "next/server";
import { guard, jsonBody } from "../_guard";
import { checkItemPush, readItemPushSettings, saveItemPushSettings, sendItemPush } from "@/lib/connectors/d365/itemPush/server";

// POST { mode: "check" | "send", project_id?: uuid, product_ids?: uuid[] }
//   check -> { ok:true, result: CheckResult }   reads F&O, writes nothing
//   send  -> { ok:true, result: SendResult }    creates what is missing, once; or { ok:false, headline, fix }
// GET  -> the push settings in force. PUT { settings } -> save the connection's own settings (null clears them).
// The workspace comes from the session; a project or product id is looked up inside it, so another workspace's id matches nothing.
export const maxDuration = 300;

export async function GET() {
  const g = await guard();
  if (!g.ok) return g.res;
  const r = await readItemPushSettings(g.ctx.admin, g.ctx.tenantId);
  return NextResponse.json(r, { status: r.ok ? 200 : r.status });
}

export async function PUT(req: NextRequest) {
  const g = await guard();
  if (!g.ok) return g.res;
  const body = await jsonBody<{ settings?: unknown }>(req);
  const r = await saveItemPushSettings(g.ctx.admin, g.ctx.tenantId, body.settings ?? null);
  return NextResponse.json(r, { status: r.ok ? 200 : r.status });
}

export async function POST(req: NextRequest) {
  const g = await guard();
  if (!g.ok) return g.res;
  const body = await jsonBody<{ mode?: string; project_id?: string; product_ids?: unknown }>(req);
  const sel = {
    project_id: typeof body.project_id === "string" ? body.project_id : undefined,
    product_ids: Array.isArray(body.product_ids) ? body.product_ids.filter((x): x is string => typeof x === "string").slice(0, 1000) : undefined,
  };
  if (body.mode === "check") {
    const r = await checkItemPush(g.ctx.admin, g.ctx.tenantId, sel);
    return NextResponse.json(r, { status: r.ok ? 200 : r.status });
  }
  if (body.mode === "send") {
    const r = await sendItemPush(g.ctx.admin, g.ctx.tenantId, g.ctx.userId, sel);
    return NextResponse.json(r, { status: r.ok ? 200 : r.status });
  }
  return NextResponse.json({ ok: false, headline: "mode must be check or send.", fix: null }, { status: 422 });
}
