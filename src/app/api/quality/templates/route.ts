import { NextResponse, type NextRequest } from "next/server";
import { parseTemplateDef } from "@/lib/quality/template";
import { parseTemplateHead } from "@/lib/quality/writes";
import { answer, failureResponse, log, openQualityRequest, readFailed, refuse, TEMPLATE_COLS, writeFailed } from "@/lib/quality/server";

// GET  /api/quality/templates   every template, the ones switched on first.
// POST /api/quality/templates   { name, code?, stage, product_group?, definition }   workspace admin only.

export async function GET() {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, role } = gate.req;
  try {
    const { data, error } = await admin.from("quality_templates").select(TEMPLATE_COLS).eq("tenant_id", tenantId).order("active", { ascending: false }).order("name").limit(500);
    if (error) readFailed(error, "templates");
    return NextResponse.json({ templates: data ?? [], canEdit: role === "admin" });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function POST(request: NextRequest) {
  const gate = await openQualityRequest({ write: true, admin: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null);
  const head = parseTemplateHead(body);
  if (!head.ok) return refuse(head.error);
  const def = parseTemplateDef((body as { definition?: unknown }).definition);
  if (!def.ok) return refuse(def.error);
  const { data, error } = await req.admin.from("quality_templates")
    .insert({ ...head.value, definition: def.value, tenant_id: req.tenantId, created_by: req.userId }).select(TEMPLATE_COLS).single();
  if (error?.code === "23505") return refuse("A template with that name already exists", 409);
  if (error || !data) return writeFailed(error, "template");
  await log(req, "quality_templates", (data as { id: string }).id, head.value.name!, "create");
  return NextResponse.json({ template: data }, { status: 201 });
}
