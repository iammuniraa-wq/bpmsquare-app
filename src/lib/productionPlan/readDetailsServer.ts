import "server-only";
import { askStructuredMetered, AiError } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { classifyFile } from "@/lib/estimator/intakeFiles/kinds";
import { convertFile } from "@/lib/estimator/intakeFiles/convert";
import { pathBelongsTo } from "@/lib/drawings/files";
import { readStoredFile } from "@/lib/drawings/storage";
import { loadReleasedElements } from "@/lib/drawings/released";
import { logChange, diffForLog } from "@/lib/changeLog";
import { loadItemDetails, loadPlanItems, detailRowOf, UUID_RE, type PlanCtx } from "./server";
import { mergeRead, parseDetails, READ_SCHEMA, READ_SYSTEM, readPrompt, type ReadFields, type ReadOutcome } from "./readDetails";
import { readDxf } from "@/lib/cad/dxf";
import { analyseDxf, autoChoice, chooseFromModel, DXF_SCHEMA, DXF_SYSTEM, dxfPrompt, outcomeOf, type DxfDim } from "./dxfDetails";

// POST /api/production-plan/items/[id]/read: the model reads one element's size, openings and strands from the stored file of its RELEASED drawing revision.
// A value a person set is never replaced; every other field of the row stays as it was. Nothing outside production_item_details changes.

export type ReadItemOutcome = { ok: true; found: string[]; notes: string[] } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): ReadItemOutcome => ({ ok: false, status, error });

export async function readItemFromDrawing(ctx: PlanCtx, itemId: string, actorEmail: string | null): Promise<ReadItemOutcome> {
  if (!UUID_RE.test(itemId)) return fail(404, "Item not found");
  const { admin, tenantId, userId } = ctx;
  const [item] = await loadPlanItems(admin, tenantId, userId, { itemIds: [itemId] });
  if (!item) return fail(404, "Item not found");
  if (item.lock || !item.drawing_id) return fail(422, `${item.sku} has no released drawing to read yet.`);

  let query = admin.from("drawing_revisions").select("id, drawing_id, file_path, file_name, file_type").eq("tenant_id", tenantId).eq("drawing_id", item.drawing_id).eq("status", "released");
  if (item.rev_label) query = query.eq("rev_label", item.rev_label);
  const { data: revs } = await query.order("rev_no", { ascending: false }).limit(1);
  const rev = (revs?.[0] ?? null) as { id: string; drawing_id: string; file_path: string | null; file_name: string | null; file_type: string | null } | null;
  if (!rev?.file_path || !pathBelongsTo(rev.file_path, tenantId, rev.drawing_id, rev.id)) return fail(422, "The released drawing has no stored file to read.");
  const name = rev.file_name ?? "drawing";
  const kind = classifyFile(name, rev.file_type);
  if (kind === "other") return fail(422, /\.dwg$/i.test(name) ? "This drawing is a DWG, which is not read here. Save it as DXF or PDF." : "This kind of drawing file is not read here. Upload a DXF, a PDF or a picture of the drawing.");

  const stored = await readStoredFile(admin, rev.file_path);
  if (!stored.ok) return fail(502, "The drawing file could not be read just now. Try again.");
  const converted = kind === "dxf" ? null : await convertFile(name, kind, stored.bytes);
  if (converted && !converted.ok) return fail(422, converted.note);

  const { data: el } = await admin.from("element_items").select("element_code").eq("id", item.id).eq("tenant_id", tenantId).maybeSingle();
  const code = (el as { element_code?: string | null } | null)?.element_code ?? item.sku;
  const released = await loadReleasedElements(admin, { tenantId, drawingId: item.drawing_id });
  const area = released.rows.find((r) => r.element_code === code && r.revision_id === rev.id)?.area_m2 ?? null;

  const { data: t } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  const cfg = (t?.config ?? {}) as { ai_assistant?: { monthly_token_budget?: unknown } };
  const existingMap = await loadItemDetails(admin, tenantId, [item.id]);
  const row = existingMap.get(item.id);
  const have = row ? detailRowOf(row) : null;
  const budget = resolveMonthlyBudget(cfg.ai_assistant?.monthly_token_budget);

  let parsed: ReadOutcome;
  try {
    if (kind === "dxf") {
      const dxf = readDxf(stored.bytes);
      if (!dxf.ok) return fail(422, dxf.message);
      const dims: DxfDim[] = dxf.items.filter((i) => i.group === "dimension" && typeof i.value.measured === "number")
        .map((i) => ({ measured: i.value.measured as number, p1: Array.isArray(i.value.p1) ? (i.value.p1 as [number, number]) : undefined, p2: Array.isArray(i.value.p2) ? (i.value.p2 as [number, number]) : undefined }));
      const a = analyseDxf(dxf.drawing, dims, { area_m2: area, board: item.board });
      if (a.candidates.length === 0) return fail(422, `I could not find the outline of ${item.sku} in this DXF.`);
      const sure = autoChoice(a);
      if (sure) parsed = outcomeOf(a, sure);
      else {
        const raw = await askStructuredMetered({
          tenantId, userId, surface: "production_plan_read", budget, system: DXF_SYSTEM, prompt: dxfPrompt(a, code), schema: DXF_SCHEMA as unknown as Record<string, unknown>, effort: "low", maxTokens: 800,
        });
        parsed = chooseFromModel(raw, a);
      }
    } else {
      const raw = await askStructuredMetered({
        tenantId, userId, surface: "production_plan_read", budget, system: READ_SYSTEM, prompt: readPrompt(code), schema: READ_SCHEMA as unknown as Record<string, unknown>, effort: "medium", maxTokens: 2500, extra: converted!.ok ? converted!.file.blocks : [],
      });
      parsed = parseDetails(raw, { board: item.board, area_m2: area, have: { width_mm: have?.width_mm ?? item.shape.width_mm, height_mm: have?.height_mm ?? item.shape.height_mm } });
    }
  } catch (e) {
    if (e instanceof AiError) return fail(e.status, e.message);
    throw e;
  }
  const write = mergeRead(parsed.fields, have ? { fields: have as unknown as Record<string, unknown>, sources: have.sources } : null);
  if (write.written.length === 0) {
    const why = write.keptUser.length ? "Everything it found was already set by a person, so nothing was changed." : `I could not read a size, openings or strands for ${item.sku} from its drawing.`;
    return fail(422, [why, ...parsed.notes].join(" "));
  }

  const { error } = await admin.from("production_item_details").upsert(
    { tenant_id: tenantId, element_item_id: item.id, ...write.patch, sources: write.sources, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: "element_item_id" },
  );
  if (error) return fail(500, "The reading could not be saved. Try again.");

  const before: Record<string, unknown> = { ...(have ?? {}) };
  await logChange(ctx.supabase, {
    tenantId, objectType: "production_plan", objectId: item.id, objectLabel: item.sku, action: row ? "update" : "create", actorId: userId, actorEmail,
    changes: diffForLog("production_plan", before, { ...(write.patch as Record<string, unknown>), read_from: `${name} (AI)` }),
  });
  const found: string[] = parsed.found.filter((w) => write.written.some((k) => ({ width_mm: "width", height_mm: "height", thickness_mm: "thickness", strands: "strands", openings: "openings", side: "side" } as Record<keyof ReadFields, string>)[k] === w));
  return { ok: true, found, notes: parsed.notes };
}
