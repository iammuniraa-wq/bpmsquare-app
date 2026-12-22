import { NextResponse, type NextRequest } from "next/server";
import { insertWithMasterRef } from "@/lib/masterRef";
import { needsSubject, parseTemplateDef } from "@/lib/quality/template";
import { isUuid, parseCheckCreate } from "@/lib/quality/writes";
import {
  answer, CHECK_COLS, CHECK_LIST_COLS, failureResponse, insertSubjects, loadOne, loadSubjects, log, openQualityRequest, projectFor,
  readFailed, refuse, resolveSubjects, TEMPLATE_COLS, writeFailed,
} from "@/lib/quality/server";
import { CHECK_OUTCOMES, CHECK_STATUSES, QUALITY_STAGES, RFI_STATUSES } from "@/lib/quality/types";
import type { QualityCheck, QualityTemplate } from "@/lib/types";

// GET  /api/quality/checks?status=&stage=&outcome=&rfi=&project=&project_id=&q=&page=   50 a page, newest first, with the first two pieces.
// POST /api/quality/checks   { template_id, client_id?, check_date?, project_id?, project_label?, place_label?, bay_label?, source_ref?,
//      recheck_of?, subjects? }   a draft with the template's definition frozen into it. The same client_id twice gives the same check.

const PAGE = 50;
const clean = (s: string) => s.replace(/[,()*\\%]/g, " ").trim().slice(0, 80);

export async function GET(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId } = gate.req;
  const sp = request.nextUrl.searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  try {
    let q = admin.from("quality_checks").select(CHECK_LIST_COLS, { count: "exact" }).eq("tenant_id", tenantId);
    const status = CHECK_STATUSES.find((s) => s === sp.get("status"));
    const stage = QUALITY_STAGES.find((s) => s === sp.get("stage"));
    const outcome = CHECK_OUTCOMES.find((s) => s === sp.get("outcome"));
    const rfi = RFI_STATUSES.find((s) => s === sp.get("rfi"));
    if (status) q = q.eq("status", status);
    if (stage) q = q.eq("stage", stage);
    if (outcome) q = q.eq("outcome", outcome).neq("status", "cancelled");
    if (rfi) q = q.eq("rfi_status", rfi);
    if (isUuid(sp.get("project_id"))) q = q.eq("project_id", sp.get("project_id")!);
    const project = clean(sp.get("project") ?? "");
    if (project) q = q.ilike("project_label", `%${project}%`);
    const term = clean(sp.get("q") ?? "");
    if (term) {
      const hit = await admin.from("quality_subjects").select("owner_id").eq("tenant_id", tenantId).eq("owner_type", "check").ilike("label", `%${term}%`).limit(100);
      const ids = [...new Set((hit.data ?? []).map((r) => (r as { owner_id: string }).owner_id))];
      q = q.or(`ref.ilike.%${term}%,template_name.ilike.%${term}%,project_label.ilike.%${term}%${ids.length ? `,id.in.(${ids.join(",")})` : ""}`);
    }
    const { data, error, count } = await q.order("check_date", { ascending: false }).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (error) readFailed(error, "checks");
    const rows = (data ?? []) as unknown as { id: string }[];
    const subjects = await loadSubjects(admin, tenantId, "check", rows.map((r) => r.id));
    const checks = rows.map((r) => {
      const own = subjects.filter((s) => s.owner_id === r.id);
      return { ...r, pieces: own.slice(0, 2).map((s) => s.label), piece_count: own.length };
    });
    return NextResponse.json({ checks, total: count ?? checks.length, page, per: PAGE });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function POST(request: NextRequest) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { admin, tenantId } = req;
  const parsed = parseCheckCreate(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  const input = parsed.value;
  const existing = async () => {
    if (!input.client_id) return null;
    const { data } = await admin.from("quality_checks").select("id, ref").eq("tenant_id", tenantId).eq("client_id", input.client_id).maybeSingle();
    return data as { id: string; ref: string | null } | null;
  };
  try {
    const already = await existing();
    if (already) return NextResponse.json({ check: already });
    const template = await loadOne<QualityTemplate>(admin, tenantId, "quality_templates", TEMPLATE_COLS, input.template_id);
    if (!template || !template.active) return refuse("That template is not available");
    const def = parseTemplateDef(template.definition);
    if (!def.ok) return refuse(`The template needs a repair first: ${def.error}`);
    if (input.project_id && !(await projectFor(admin, tenantId, input.project_id))) return refuse("That project was not found");
    if (input.recheck_of && !(await loadOne(admin, tenantId, "quality_checks", "id", input.recheck_of))) return refuse("The check to repeat was not found");
    const resolved = await resolveSubjects(admin, tenantId, input.subjects);
    if (!resolved.ok) return refuse(resolved.error);
    const { subjects, fromPlan } = resolved.value;
    if (needsSubject(def.value) && subjects.length === 0) return refuse("Choose at least one piece: this template asks per piece");
    const projectId = input.project_id ?? (resolved.value.project_id && (await projectFor(admin, tenantId, resolved.value.project_id)) ? resolved.value.project_id : null);
    const project = projectId ? await projectFor(admin, tenantId, projectId) : null;
    const record = {
      tenant_id: tenantId, client_id: input.client_id, template_id: template.id, template_name: template.name, template_version: template.version,
      stage: template.stage, definition: def.value, check_date: input.check_date,
      project_id: projectId, project_label: input.project_label ?? project?.label ?? null,
      place_label: input.place_label ?? resolved.value.place_label, bay_label: input.bay_label ?? resolved.value.bay_label,
      source_type: input.recheck_of ? "recheck" : fromPlan ? "plan" : "manual", source_id: input.recheck_of, source_ref: input.source_ref,
      recheck_of: input.recheck_of, created_by: req.userId,
    };
    const { data, error } = await insertWithMasterRef<QualityCheck>(admin, "quality_checks", tenantId, record, CHECK_COLS);
    if (error?.code === "23505") {
      const twin = await existing();
      if (twin) return NextResponse.json({ check: twin });
    }
    if (error || !data) return writeFailed(error, "check");
    const subjectError = await insertSubjects(admin, tenantId, "check", data.id, subjects);
    if (subjectError) {
      await admin.from("quality_checks").delete().eq("id", data.id).eq("tenant_id", tenantId);
      return writeFailed(subjectError, "check");
    }
    await log(req, "quality_checks", data.id, data.ref ?? data.template_name, "create");
    return NextResponse.json({ check: { id: data.id, ref: data.ref } }, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}
