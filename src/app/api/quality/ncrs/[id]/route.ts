import { NextResponse, type NextRequest } from "next/server";
import { diffForLog } from "@/lib/changeLog";
import { mayDecide, nextStep } from "@/lib/quality/ncr";
import { loadNcr, ncrLabel, seesCost } from "@/lib/quality/ncrServer";
import { parseNcrPatch } from "@/lib/quality/writes";
import { answer, failureResponse, loadQualitySettings, log, notFoundResponse, openQualityRequest, refuse, signerNames, writeFailed } from "@/lib/quality/server";

// GET   /api/quality/ncrs/[id]   the NCR with its pieces, photos and source. Cost only for admins and step deciders.
// PATCH /api/quality/ncrs/[id]   while open: description, disposition, corrective action, cost, hold. The workspace's own fields at any time.

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { admin, tenantId } = req;
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr, subjects, files } = found;
    const [check, sample, settings] = await Promise.all([
      ncr.check_id ? admin.from("quality_checks").select("id, ref").eq("tenant_id", tenantId).eq("id", ncr.check_id).maybeSingle() : Promise.resolve({ data: null }),
      ncr.sample_id ? admin.from("quality_test_samples").select("id, ref").eq("tenant_id", tenantId).eq("id", ncr.sample_id).maybeSingle() : Promise.resolve({ data: null }),
      loadQualitySettings(admin, tenantId),
    ]);
    const cost = seesCost(req, ncr);
    const step = ncr.status === "in_approval" ? nextStep(ncr.approvals) : null;
    const signers = await signerNames(req, ncr.approvals ?? [], (a) => a.decided_by, (a) => a.decided_name);
    const shown = { ...ncr, approvals: (ncr.approvals ?? []).map((a, i) => ({ ...a, decided_name: signers[i] })) };
    return NextResponse.json({
      ncr: cost ? shown : { ...shown, cost_amount: null, cost_note: null },
      subjects, files, source: { check: check.data ?? null, sample: sample.data ?? null },
      departments: settings.settings.departments, causes: settings.settings.causes, chain: settings.settings.ncrChain.map((c) => c.label),
      seesCost: cost, mayDecide: !!step && req.canEdit && mayDecide(step, req.userId, req.role), canEdit: req.canEdit,
    });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const parsed = parseNcrPatch(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr } = found;
    const patch: Record<string, unknown> = { ...parsed.value };
    if (ncr.status !== "open" && Object.keys(patch).some((k) => k !== "custom_data")) return refuse("Only an open NCR is changed", 409);
    if (("cost_amount" in patch || "cost_note" in patch) && !seesCost(req, ncr)) return refuse("The cost is for a workspace admin or an approver", 403);
    if (patch.custom_data) patch.custom_data = { ...(ncr.custom_data ?? {}), ...(patch.custom_data as object) };
    if (!Object.keys(patch).length) return NextResponse.json({ ok: true });
    patch.updated_at = new Date().toISOString();
    let write = req.admin.from("quality_ncrs").update(patch).eq("id", ncr.id).eq("tenant_id", req.tenantId);
    if (ncr.status === "open") write = write.eq("status", "open");
    const { data, error } = await write.select("id").maybeSingle();
    if (error) return writeFailed(error, "NCR");
    if (!data) return refuse("The NCR changed meanwhile. Reload it.", 409);
    // The history says that the cost changed, never the figures: more people read it than may see them.
    const changes = diffForLog("quality_ncrs", ncr as unknown as Record<string, unknown>, parsed.value)
      .map((c) => (/cost/i.test(c.field) ? { ...c, from: null, to: null, redacted: true } : c));
    if (changes.length) await log(req, "quality_ncrs", ncr.id, ncrLabel(ncr), "update", changes);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
