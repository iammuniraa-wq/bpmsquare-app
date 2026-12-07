import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import { askStructuredMetered, AiError } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { convertFile } from "@/lib/estimator/intakeFiles/convert";
import { INTAKE_LIMITS } from "@/lib/estimator/intakeFiles/kinds";
import { AI_SHEET_SCHEMA, AI_SHEET_SYSTEM, aiSheetPrompt, parseAiSheet, type AiSheetParsed } from "./sheetAi";

// The one place a sheet is sent to the model: the same metered helper as every other AI surface (the key comes from the environment, the call is
// counted against the workspace's monthly allowance). Only on request, or when the text of the sheet is missing entirely. Server only.

export type SheetAiOutcome = { ok: true; parsed: AiSheetParsed } | { ok: false; status: number; error: string };

export async function readSheetWithAi(ctx: { tenantId: string; userId: string | null }, file: { name: string; bytes: Uint8Array }, misses: readonly string[], pageText: readonly string[] | null): Promise<SheetAiOutcome> {
  if (file.bytes.byteLength > INTAKE_LIMITS.maxTotalBytes) return { ok: false, status: 422, error: "The sheet is too large to read with the model (10 MB)" };
  const c = await convertFile(file.name, "pdf", file.bytes);
  if (!c.ok) return { ok: false, status: 422, error: c.note };
  const { data } = await createAdminSupabase().from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
  const cfg = (data?.config ?? {}) as { ai_assistant?: { monthly_token_budget?: unknown } };
  try {
    const raw = await askStructuredMetered({
      tenantId: ctx.tenantId, userId: ctx.userId, surface: "drawing_elements", budget: resolveMonthlyBudget(cfg.ai_assistant?.monthly_token_budget),
      system: AI_SHEET_SYSTEM, prompt: aiSheetPrompt(misses), schema: AI_SHEET_SCHEMA as unknown as Record<string, unknown>, effort: "medium", maxTokens: 16000, extra: c.file.blocks,
    });
    return { ok: true, parsed: parseAiSheet(raw, pageText) };
  } catch (e) {
    if (e instanceof AiError) return { ok: false, status: e.status, error: e.message };
    throw e;
  }
}
