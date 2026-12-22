import { NextResponse, type NextRequest } from "next/server";
import { insertWithMasterRef } from "@/lib/masterRef";
import { nextStep } from "@/lib/quality/ncr";
import { isUuid, parseNcrCreate } from "@/lib/quality/writes";
import {
  answer, failureResponse, insertSubjects, loadOne, loadSubjects, log, NCR_COLS, openQualityRequest, projectFor, readFailed, refuse, resolveSubjects, writeFailed,
} from "@/lib/quality/server";
import { NCR_STATUSES } from "@/lib/quality/types";
import type { QualityNcr } from "@/lib/types";

// GET  /api/quality/ncrs?status=&against=&cause=&project_id=&page=   50 a page, newest first. Cost is not in the list.
// POST /api/quality/ncrs   { title, description?, against_dept?, cause?, hold?, subjects?, check_id?, sample_id?, copy_file_ids?, ... }
//      `copy_file_ids` are photos of that check: the NCR gets its own row over the same stored picture.

const PAGE = 50;
const clean = (s: string) => s.replace(/[,()*\\%]/g, " ").trim().slice(0, 80);
const LIST = "id, ref, title, status, against_dept, cause, disposition, hold, project_id, project_label, approvals, created_at, closed_at";

export async function GET(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId } = gate.req;
  const sp = request.nextUrl.searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  try {
    let q = admin.from("quality_ncrs").select(LIST, { count: "exact" }).eq("tenant_id", tenantId);
    const status = NCR_STATUSES.find((s) => s === sp.get("status"));
    if (status) q = q.eq("status", status);
    const against = clean(sp.get("against") ?? "");
    if (against) q = q.ilike("against_dept", `%${against}%`);
    const cause = clean(sp.get("cause") ?? "");
    if (cause) q = q.ilike("cause", `%${cause}%`);
    if (isUuid(sp.get("project_id"))) q = q.eq("project_id", sp.get("project_id")!);
    const { data, error, count } = await q.order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (error) readFailed(error, "NCRs");
    const ncrs = ((data ?? []) as unknown as QualityNcr[]).map(({ approvals, ...n }) => ({
      ...n, waiting_on: n.status === "in_approval" ? nextStep(approvals ?? [])?.label ?? null : null,
    }));
    return NextResponse.json({ ncrs, total: count ?? ncrs.length, page, per: PAGE });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function POST(request: NextRequest) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { admin, tenantId } = req;
  const parsed = parseNcrCreate(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  const { subjects: inputs, copy_file_ids, ...input } = parsed.value;
  try {
    if (input.project_id && !(await projectFor(admin, tenantId, input.project_id))) return refuse("That project was not found");
    if (input.check_id && !(await loadOne(admin, tenantId, "quality_checks", "id", input.check_id))) return refuse("That check was not found");
    if (input.sample_id && !(await loadOne(admin, tenantId, "quality_test_samples", "id", input.sample_id))) return refuse("That sample was not found");
    const resolved = await resolveSubjects(admin, tenantId, inputs);
    if (!resolved.ok) return refuse(resolved.error);
    const projectId = input.project_id ?? resolved.value.project_id;
    const project = projectId ? await projectFor(admin, tenantId, projectId) : null;
    const record = {
      ...input, tenant_id: tenantId, project_id: project ? projectId : null, project_label: input.project_label ?? project?.label ?? null,
      status: "open", raised_by: req.userId,
    };
    const { data, error } = await insertWithMasterRef<QualityNcr>(admin, "quality_ncrs", tenantId, record, NCR_COLS);
    if (error || !data) return writeFailed(error, "NCR");
    const subjectError = await insertSubjects(admin, tenantId, "ncr", data.id, resolved.value.subjects);
    if (subjectError) {
      await admin.from("quality_ncrs").delete().eq("id", data.id).eq("tenant_id", tenantId);
      return writeFailed(subjectError, "NCR");
    }
    if (copy_file_ids.length && input.check_id) {
      // Only photos of that check, in this workspace; each is pointed at the NCR's own piece of the same name.
      const [source, checkSubjects, own] = await Promise.all([
        admin.from("quality_files").select("id, storage_path, kind, mime_type, size_bytes, item_id, subject_id").eq("tenant_id", tenantId).eq("owner_type", "check").eq("owner_id", input.check_id).eq("kind", "photo").in("id", copy_file_ids),
        loadSubjects(admin, tenantId, "check", [input.check_id]),
        loadSubjects(admin, tenantId, "ncr", [data.id]),
      ]);
      const rows = ((source.data ?? []) as { id: string; storage_path: string; kind: string; mime_type: string | null; size_bytes: number | null; item_id: string | null; subject_id: string | null }[]).map(({ id: _id, subject_id, ...f }) => {
        const label = checkSubjects.find((s) => s.id === subject_id)?.label;
        return { ...f, tenant_id: tenantId, owner_type: "ncr", owner_id: data.id, subject_id: own.find((s) => s.label === label)?.id ?? null, created_by: req.userId };
      });
      if (rows.length) {
        const copied = await admin.from("quality_files").insert(rows);
        if (copied.error) return writeFailed(copied.error, "photos of the NCR");
      }
    }
    await log(req, "quality_ncrs", data.id, data.ref ?? data.title, "create");
    return NextResponse.json({ ncr: { id: data.id, ref: data.ref } }, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}
