import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import { askStructuredMetered, AiError } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { classifyFile, INTAKE_LIMITS } from "@/lib/estimator/intakeFiles/kinds";
import { convertFile, type AskBlock } from "@/lib/estimator/intakeFiles/convert";
import { AI_PROMPT, AI_SCHEMA, AI_SYSTEM, parseAiElements, type AiElementsResult } from "./aiElements";

// The one place the drawing register calls the model: same helper as every other AI surface (askStructuredMetered: the key comes from the
// environment, the call is counted against the workspace's monthly allowance and logged in ai_usage_log). Server only.

export type AiReadFile = { name: string; mime: string | null; bytes: Uint8Array };
export type AiReadOutcome = { ok: true; result: AiElementsResult; skipped: { name: string; reason: string }[] } | { ok: false; status: number; error: string };

export async function readElementsWithAi(ctx: { tenantId: string; userId: string | null }, files: readonly AiReadFile[]): Promise<AiReadOutcome> {
  if (files.length === 0) return { ok: false, status: 400, error: "Attach a file" };
  if (files.length > INTAKE_LIMITS.maxFiles) return { ok: false, status: 422, error: `At most ${INTAKE_LIMITS.maxFiles} files at a time` };
  if (files.reduce((t, f) => t + f.bytes.byteLength, 0) > INTAKE_LIMITS.maxTotalBytes) return { ok: false, status: 422, error: "The files are too large to read together (10 MB in all)" };

  const blocks: AskBlock[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const f of files) {
    const kind = classifyFile(f.name, f.mime);
    if (kind === "dxf" || kind === "other") { skipped.push({ name: f.name, reason: "This kind of file is not read here. Use a PDF, a photo, or a Word or Excel table." }); continue; }
    const c = await convertFile(f.name, kind, f.bytes);
    if (!c.ok) { skipped.push({ name: f.name, reason: c.note }); continue; }
    blocks.push(...c.file.blocks);
  }
  if (blocks.length === 0) return { ok: false, status: 422, error: skipped[0]?.reason ?? "Nothing could be read" };

  const { data } = await createAdminSupabase().from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
  const cfg = (data?.config ?? {}) as { ai_assistant?: { monthly_token_budget?: unknown } };
  try {
    const raw = await askStructuredMetered({
      tenantId: ctx.tenantId, userId: ctx.userId, surface: "drawing_elements", budget: resolveMonthlyBudget(cfg.ai_assistant?.monthly_token_budget),
      system: AI_SYSTEM, prompt: AI_PROMPT, schema: AI_SCHEMA as unknown as Record<string, unknown>, effort: "medium", maxTokens: 16000, extra: blocks,
    });
    return { ok: true, result: parseAiElements(raw), skipped };
  } catch (e) {
    if (e instanceof AiError) return { ok: false, status: e.status, error: e.message };
    throw e;
  }
}
