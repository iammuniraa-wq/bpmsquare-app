import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { cleanConfig } from "@/lib/elementItems/config";
import { loadRules } from "@/lib/elementItems/server";

// The rules that turn a released drawing element into a finished item and its bill of materials (docs/design/pcbs-element-items-2026-12-07.md).
// They are edited on the project's Items tab, not on a Settings page, so this route only carries them: one place per setting.
// GET  -> the rule set in force (the workspace's saved copy, else its extension's starting set) and which of the two it is.
// PUT  { config } -> checks every field (cleanConfig) and keeps it in tenants.config.element_items. { reset: true } drops the saved copy so the
//        starting set applies again. Workspace admins only, in both directions, and only where the drawing register is on.

async function gate() {
  let ctx;
  try { ctx = await requireTenantUser(); } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { error: NextResponse.json({ error: err.message ?? "Unauthorized" }, { status: err.status ?? 401 }) };
  }
  if (ctx.role !== "admin") return { error: NextResponse.json({ error: "Only a workspace admin can change the rules" }, { status: 403 }) };
  if (!(await tenantHasFeature(ctx.supabase, ctx.tenantId, "drawing_register"))) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { tenantId: ctx.tenantId };
}

export async function GET() {
  const g = await gate();
  if (g.error) return g.error;
  const rules = await loadRules(createAdminSupabase(), g.tenantId);
  return NextResponse.json({ config: rules.config, source: rules.source });
}

export async function PUT(request: NextRequest) {
  const g = await gate();
  if (g.error) return g.error;
  const body = (await request.json().catch(() => null)) as { config?: unknown; reset?: boolean } | null;
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const admin = createAdminSupabase();
  const { data: current, error: readErr } = await admin.from("tenants").select("config").eq("id", g.tenantId).single();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  const merged: Record<string, unknown> = { ...((current?.config as Record<string, unknown> | null) ?? {}) };
  if (body.reset === true) delete merged.element_items;
  else {
    const cleaned = cleanConfig(body.config);
    if (!cleaned.ok) return NextResponse.json({ error: cleaned.error }, { status: 422 });
    merged.element_items = cleaned.config;
  }
  const { error } = await admin.from("tenants").update({ config: merged }).eq("id", g.tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rules = await loadRules(admin, g.tenantId);
  return NextResponse.json({ ok: true, config: rules.config, source: rules.source });
}
