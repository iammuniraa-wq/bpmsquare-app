import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, type ChangeEntry } from "@/lib/changeLog";
import { parseTemplateDef } from "@/lib/quality/template";
import { parseTemplateHead } from "@/lib/quality/writes";
import { answer, failureResponse, loadOne, log, notFoundResponse, openQualityRequest, refuse, TEMPLATE_COLS, writeFailed } from "@/lib/quality/server";
import type { QualityTemplate } from "@/lib/types";

// GET   /api/quality/templates/[id]
// PATCH /api/quality/templates/[id]   { name?, code?, stage?, product_group?, definition?, active? }   workspace admin only; a new definition
//       is a new version. There is no delete: a template is switched off.

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  try {
    const t = await loadOne<QualityTemplate>(gate.req.admin, gate.req.tenantId, "quality_templates", TEMPLATE_COLS, (await params).id);
    return t ? NextResponse.json({ template: t, canEdit: gate.req.role === "admin" }) : notFoundResponse();
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true, admin: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const head = parseTemplateHead(body, { partial: true });
  if (!head.ok) return refuse(head.error);
  try {
    const before = await loadOne<QualityTemplate>(req.admin, req.tenantId, "quality_templates", TEMPLATE_COLS, id);
    if (!before) return notFoundResponse();
    const patch: Record<string, unknown> = { ...head.value };
    const changes: ChangeEntry[] = diffForLog("quality_templates", before as unknown as Record<string, unknown>, head.value);
    const raw = (body as { definition?: unknown }).definition;
    if (raw !== undefined) {
      const def = parseTemplateDef(raw);
      if (!def.ok) return refuse(def.error);
      const old = parseTemplateDef(before.definition);
      if (!old.ok || JSON.stringify(old.value) !== JSON.stringify(def.value)) {
        patch.definition = def.value;
        patch.version = before.version + 1;
        changes.push({ field: "Version", from: before.version, to: before.version + 1 });
      }
    }
    if (Object.keys(patch).length === 0) return NextResponse.json({ template: before });
    patch.updated_at = new Date().toISOString();
    const { data, error } = await req.admin.from("quality_templates").update(patch).eq("id", id).eq("tenant_id", req.tenantId).select(TEMPLATE_COLS).maybeSingle();
    if (error?.code === "23505") return refuse("A template with that name already exists", 409);
    if (error) return writeFailed(error, "template");
    if (!data) return notFoundResponse();
    if (changes.length) await log(req, "quality_templates", id, (data as { name: string }).name, "update", changes);
    return NextResponse.json({ template: data });
  } catch (e) {
    return failureResponse(e);
  }
}
