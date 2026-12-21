import "server-only";
import { askStructuredMetered, AiError } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { ASK_SCHEMA, ASK_SYSTEM, askPrompt, localAsk, parseAsk } from "./ask";
import type { PlanCtx } from "./server";
import type { AskAnswer, PlanBoard } from "./types";

// The one place the Ask bar calls the model. It reads the board and answers; it never writes. The plain questions are answered from the board first.

export type AskOutcome = { ok: true; answer: AskAnswer } | { ok: false; status: number; error: string };

export async function askPlan(ctx: Pick<PlanCtx, "admin" | "tenantId" | "userId">, board: PlanBoard, question: string): Promise<AskOutcome> {
  const local = localAsk(question, { board });
  if (local) return { ok: true, answer: local };

  const { data } = await ctx.admin.from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
  const cfg = (data?.config ?? {}) as { ai_assistant?: { monthly_token_budget?: unknown } };
  try {
    const raw = await askStructuredMetered({
      tenantId: ctx.tenantId, userId: ctx.userId, surface: "production_plan_ask", budget: resolveMonthlyBudget(cfg.ai_assistant?.monthly_token_budget),
      system: ASK_SYSTEM, prompt: askPrompt({ board }, question), schema: ASK_SCHEMA as unknown as Record<string, unknown>, effort: "low", maxTokens: 1200,
    });
    return { ok: true, answer: parseAsk(raw, { board }) };
  } catch (e) {
    if (e instanceof AiError) return { ok: false, status: e.status, error: e.message };
    throw e;
  }
}
