import "server-only";
import { askStructuredMetered, aiConfigured, AiError } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { decrypt, encrypt } from "@/lib/encryption";
import { isSchemaPending } from "@/lib/marketing/pending";
import type { TenantConfig } from "@/lib/constants";
import type { InboxCtx } from "./server";
import {
  SUMMARY_SYSTEM, isEmptySummary, normaliseSummary, parseStoredSummary, summaryPrompt, summarySchema, type EnquirySummary,
} from "./aiSummary";

// The AI summary of one enquiry email. It goes through askStructuredMetered (the product's one metered model call: the
// workspace's monthly allowance is checked first and an ai_usage_log row written after), runs ONCE per email, and the
// result is cached encrypted on the email (migration 0272). While 0272 is pending nothing here fails: the feature is
// simply not offered. The model has no tools; its answer is only ever shown to a person.

export const SUMMARY_SURFACE = "inbox_enquiry_summary";
/** How long a started summary holds the claim before another open may try again (a crashed request must not block it forever). */
export const CLAIM_SECONDS = 180;

export const summaryOffered = (ctx: Pick<InboxCtx, "features">): boolean => ctx.features.ai_assistant === true && aiConfigured();

export type StoredSummary = { summary: EnquirySummary; at: string };

/** The cached summary, or null (none yet, or the column is not there yet). Tenant-scoped. */
export async function loadCachedSummary(ctx: Pick<InboxCtx, "admin" | "tenantId">, emailId: string): Promise<{ stored: StoredSummary | null; pending: boolean }> {
  const { data, error } = await ctx.admin.from("inbound_emails").select("ai_summary, ai_summary_at").eq("id", emailId).eq("tenant_id", ctx.tenantId).maybeSingle();
  if (error) return { stored: null, pending: isSchemaPending(error) };
  const row = data as { ai_summary: string | null; ai_summary_at: string | null } | null;
  if (!row?.ai_summary) return { stored: null, pending: false };
  let plain: string | null = null;
  try { plain = decrypt(row.ai_summary); } catch { plain = null; }
  const summary = parseStoredSummary(plain);
  return { stored: summary ? { summary, at: row.ai_summary_at ?? new Date(0).toISOString() } : null, pending: false };
}

export type GenerateResult =
  | { ok: true; summary: EnquirySummary; at: string; cached: boolean }
  | { ok: false; error: string; status: number };

type EmailForSummary = { id: string; direction: "in" | "out"; purged_at: string | null; subject: string; from_name: string | null; from_address: string | null; body_text: string | null };

/** Make (or return) the summary for one email the caller may already see. Never throws; a failure is a result. */
export async function generateSummary(ctx: InboxCtx, email: EmailForSummary, opts: { now?: Date } = {}): Promise<GenerateResult> {
  if (email.direction !== "in") return { ok: false, error: "Only a customer's message is summarised.", status: 422 };
  if (email.purged_at || !email.body_text) return { ok: false, error: "The text of this email has been cleared.", status: 410 };
  if (!summaryOffered(ctx)) return { ok: false, error: "AI is not switched on for this workspace.", status: 403 };

  const cached = await loadCachedSummary(ctx, email.id);
  if (cached.pending) return { ok: false, error: "The AI summary needs a database update (migration 0272).", status: 503 };
  if (cached.stored) return { ok: true, ...cached.stored, cached: true };

  const now = opts.now ?? new Date();
  const stale = new Date(now.getTime() - CLAIM_SECONDS * 1000).toISOString();
  // One caller wins the right to pay for it; a second open at the same moment waits for the first one's result.
  const claim = await ctx.admin.from("inbound_emails").update({ ai_summary_at: now.toISOString() })
    .eq("id", email.id).eq("tenant_id", ctx.tenantId).is("ai_summary", null)
    .or(`ai_summary_at.is.null,ai_summary_at.lt.${stale}`).select("id");
  if (claim.error) return { ok: false, error: "Could not start the summary.", status: 500 };
  if (!claim.data || claim.data.length === 0) return { ok: false, error: "The summary is being made. Open the email again in a moment.", status: 409 };

  const release = () => ctx.admin.from("inbound_emails").update({ ai_summary_at: null }).eq("id", email.id).eq("tenant_id", ctx.tenantId).is("ai_summary", null);

  try {
    const { data: files } = await ctx.admin.from("inbound_email_attachments").select("file_name").eq("tenant_id", ctx.tenantId).eq("email_id", email.id).limit(10);
    const names = ((files ?? []) as { file_name: string }[]).map((f) => f.file_name);
    const { data: tenant } = await ctx.admin.from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
    const config = (tenant?.config ?? {}) as Partial<TenantConfig>;
    const raw = await askStructuredMetered({
      tenantId: ctx.tenantId, userId: ctx.userId, surface: SUMMARY_SURFACE,
      budget: resolveMonthlyBudget(config.ai_assistant?.monthly_token_budget),
      system: SUMMARY_SYSTEM, prompt: summaryPrompt(email, names), schema: summarySchema(), effort: "low", maxTokens: 1800,
    });
    const summary = normaliseSummary(raw);
    if (isEmptySummary(summary)) { await release(); return { ok: false, error: "There was nothing in this email to summarise.", status: 422 }; }
    const at = new Date().toISOString();
    const { error } = await ctx.admin.from("inbound_emails").update({ ai_summary: encrypt(JSON.stringify(summary)), ai_summary_at: at })
      .eq("id", email.id).eq("tenant_id", ctx.tenantId);
    if (error) { await release(); return { ok: false, error: "Could not save the summary.", status: 500 }; }
    return { ok: true, summary, at, cached: false };
  } catch (e) {
    await release();
    if (e instanceof AiError) return { ok: false, error: e.message, status: e.status };
    console.error("[inbox] enquiry summary failed", e instanceof Error ? e.message : e);
    return { ok: false, error: "The summary could not be made.", status: 502 };
  }
}
