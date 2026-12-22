import { NextResponse, type NextRequest } from "next/server";
import type { ChangeEntry } from "@/lib/changeLog";
import { loadActorNames } from "@/lib/actorNames";
import { cleanChain, cleanCodes, cleanList, resolveQualitySettings } from "@/lib/quality/settings";
import { answer, failureResponse, loadQualitySettings, log, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";
import { QUALITY_STAGES, type QualitySettings } from "@/lib/quality/types";

// GET   /api/quality/settings   the settings in force (any viewer); a workspace admin also gets the members, for the approval steps.
// PATCH /api/quality/settings   { stages?, holdOnFailedTest?, ncrChain?, rfiCodes?, departments?, causes? }   workspace admin only; a key left
//       out is kept. Stored in tenants.config.quality beside the rest of the configuration, which is never touched.

const LABEL: Record<keyof QualitySettings, string> = {
  stages: "Stages in use", holdOnFailedTest: "Hold pieces when a test fails", ncrChain: "NCR approval steps",
  rfiCodes: "Customer answer codes", departments: "Departments", causes: "Causes",
};

export async function GET() {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, role } = gate.req;
  try {
    const { settings } = await loadQualitySettings(admin, tenantId);
    if (role !== "admin") return NextResponse.json({ settings, members: [] });
    const { data } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).limit(500);
    const ids = ((data ?? []) as { user_id: string }[]).map((m) => m.user_id);
    const names = await loadActorNames(admin, tenantId, ids);
    const members = ids.map((id) => ({ user_id: id, name: names.get(id) ?? `User ${id.slice(0, 6)}` })).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ settings, members });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest) {
  const gate = await openQualityRequest({ admin: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return refuse("Invalid body", 400);
  const next: Partial<QualitySettings> = {};
  if ("stages" in body) {
    if (!Array.isArray(body.stages)) return refuse("Stages are a list");
    next.stages = QUALITY_STAGES.filter((s) => s === "other" || (body.stages as unknown[]).includes(s));
  }
  if ("holdOnFailedTest" in body) next.holdOnFailedTest = body.holdOnFailedTest === true;
  if ("ncrChain" in body) {
    const chain = cleanChain(body.ncrChain);
    if (!chain) return refuse("At most 6 approval steps, each with a name");
    next.ncrChain = chain;
  }
  if ("rfiCodes" in body) {
    const codes = cleanCodes(body.rfiCodes);
    if (!codes) return refuse("1 to 6 answer codes, each with its own code and a label");
    next.rfiCodes = codes;
  }
  for (const key of ["departments", "causes"] as const) {
    if (!(key in body)) continue;
    const list = cleanList(body[key]);
    if (!list) return refuse("At most 30 entries");
    next[key] = list;
  }
  if (Object.keys(next).length === 0) return refuse("Nothing to save", 400);
  try {
    const ids = [...new Set((next.ncrChain ?? []).flatMap((c) => c.user_ids ?? []))];
    if (ids.length) {
      const { data } = await req.admin.from("tenant_users").select("user_id").eq("tenant_id", req.tenantId).in("user_id", ids);
      if ((data ?? []).length !== ids.length) return refuse("One of the people is not a member of this workspace");
    }
    const { config, raw } = await loadQualitySettings(req.admin, req.tenantId);
    const before = resolveQualitySettings(raw);
    const merged = { ...raw, ...next };
    const { error } = await req.admin.from("tenants").update({ config: { ...config, quality: merged } }).eq("id", req.tenantId);
    if (error) return writeFailed(error, "settings");
    const after = resolveQualitySettings(merged);
    const changes: ChangeEntry[] = (Object.keys(next) as (keyof QualitySettings)[])
      .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
      .map((k) => ({ field: LABEL[k], from: before[k], to: after[k] }));
    if (changes.length) await log(req, "tenants", req.tenantId, "Quality settings", "update", changes);
    return NextResponse.json({ settings: after });
  } catch (e) {
    return failureResponse(e);
  }
}
