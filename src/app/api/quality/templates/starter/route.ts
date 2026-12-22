import { NextResponse, type NextRequest } from "next/server";
import { PRECAST_STARTER, starterRows } from "@/lib/quality/starter";
import { answer, failureResponse, loadQualitySettings, log, openQualityRequest, readFailed, refuse, writeFailed } from "@/lib/quality/server";

// POST /api/quality/templates/starter { set: "precast" }   workspace admin only. Adds the starter templates the workspace does not have yet and,
// when no NCR approval chain was ever saved, the starter chain. -> { added, skipped }

export async function POST(request: NextRequest) {
  const gate = await openQualityRequest({ write: true, admin: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as { set?: unknown } | null;
  if (body?.set !== "precast") return refuse("Unknown starter set");
  try {
    const { data, error } = await req.admin.from("quality_templates").select("starter_key").eq("tenant_id", req.tenantId).not("starter_key", "is", null);
    if (error) readFailed(error, "templates");
    const rows = starterRows(req.tenantId, req.userId, new Set((data ?? []).map((r) => (r as { starter_key: string }).starter_key)));
    let added = 0;
    for (const row of rows) {
      const ins = await req.admin.from("quality_templates").insert(row).select("id").single();
      // A template of the same name, or one added a moment ago: theirs stays.
      if (ins.error?.code === "23505") continue;
      if (ins.error || !ins.data) return writeFailed(ins.error, "template");
      added++;
      await log(req, "quality_templates", (ins.data as { id: string }).id, row.name, "create");
    }
    const { config, raw } = await loadQualitySettings(req.admin, req.tenantId);
    if (raw.ncrChain === undefined) {
      const upd = await req.admin.from("tenants").update({ config: { ...config, quality: { ...raw, ncrChain: PRECAST_STARTER.ncrChain } } }).eq("id", req.tenantId);
      if (upd.error) return writeFailed(upd.error, "approval steps");
      await log(req, "tenants", req.tenantId, "Quality settings", "update", [{ field: "NCR approval steps", from: null, to: PRECAST_STARTER.ncrChain.map((c) => c.label).join(", ") }]);
    }
    return NextResponse.json({ added, skipped: PRECAST_STARTER.templates.length - added });
  } catch (e) {
    return failureResponse(e);
  }
}
