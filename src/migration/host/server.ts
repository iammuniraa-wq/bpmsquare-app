import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { sealSecret, unsealSecret } from "@/lib/encryption";
import { fetchPublic } from "@/lib/net/safeHost";
import { cronSecretOk } from "@/lib/cronSecret";
import { logChange } from "@/lib/changeLog";
import { fetchAllRows } from "./rows";
import { AiError, askStructuredMetered } from "@/lib/ai/structured";
import { resolveMonthlyBudget } from "@/lib/ai/usageCap";

// The ONLY server file of the Migration product that knows BPMSquare. To lift the product out, rewrite this folder and nothing else.

export const FEATURE = "data_migration";
export type Session = { db: SupabaseClient; tenantId: string; userId: string };
export class HostError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "HostError";
  }
}

/** Service-role client. Every query on it names its tenant. */
export const serviceDb = (): SupabaseClient => createAdminSupabase();

export async function tenantHasMigration(db: SupabaseClient, tenantId: string): Promise<boolean> {
  const { data } = await db.from("tenants").select("features").eq("id", tenantId).maybeSingle();
  return (data?.features as Record<string, unknown> | null)?.[FEATURE] === true;
}

/** Admins of a workspace that has the module. 404 without it, so the module cannot be discovered. */
export async function requireMigrationAdmin(): Promise<Session> {
  let s: Awaited<ReturnType<typeof requireTenantUser>>;
  try {
    s = await requireTenantUser();
  } catch (e) {
    const x = e as { status?: number; message?: string };
    throw new HostError(x.message ?? "Unauthorized", x.status ?? 401);
  }
  const db = serviceDb();
  if (!(await tenantHasMigration(db, s.tenantId))) throw new HostError("Not found", 404);
  if (s.role !== "admin") throw new HostError("Only an admin can use Migration", 403);
  return { db, tenantId: s.tenantId, userId: s.userId };
}

export async function migrationTenants(db: SupabaseClient): Promise<string[]> {
  const rows = await fetchAllRows<{ id: string }>((from, to) => db.from("tenants").select("id").eq(`features->>${FEATURE}`, "true").order("id").range(from, to));
  return rows.map((r) => r.id);
}

/** The product's encryption keeps text as it is when no key is set. Here that would store a client's whole books readable, so it refuses. */
export function seal(text: string): string {
  if (!process.env.FIELD_ENCRYPTION_KEY) throw new HostError("Migration cannot store data: the encryption key of this server is not set", 503);
  return sealSecret(text) ?? "";
}
export function unseal(text: string): string {
  return unsealSecret(text) ?? "";
}

/** Every request to an address a user typed goes through this: https, public host only, no silent redirect to a private one. */
export const safeFetch = (url: string, init?: RequestInit): Promise<Response> => fetchPublic(url, init);
export const cronAllowed = (authorization: string | null): boolean => cronSecretOk(authorization, process.env.CRON_SECRET);

export async function audit(s: Session, p: { id: string; label: string; action: "create" | "update" | "delete"; note?: string }): Promise<void> {
  await logChange(s.db, {
    tenantId: s.tenantId, objectType: "migration", objectId: p.id, objectLabel: p.label, action: p.action, actorId: s.userId,
    changes: p.note ? [{ field: "Step", from: null, to: p.note }] : undefined,
  });
}

/** The workspace's AI, metered against its monthly allowance. Off when the workspace does not have the AI module. */
export async function askAi(s: Session, call: { system: string; prompt: string; schema: Record<string, unknown>; documents?: { pdfBase64: string }[] }): Promise<unknown> {
  const { data } = await s.db.from("tenants").select("features, config").eq("id", s.tenantId).maybeSingle();
  const features = (data?.features ?? {}) as Record<string, unknown>;
  if (features.ai_assistant !== true) throw new HostError("AI is switched off for this workspace", 403);
  const config = (data?.config ?? {}) as { ai_assistant?: { monthly_token_budget?: unknown } };
  try {
    return await askStructuredMetered({
      tenantId: s.tenantId, userId: s.userId, surface: "migration_mapping", budget: resolveMonthlyBudget(config.ai_assistant?.monthly_token_budget),
      system: call.system, prompt: call.prompt, schema: call.schema, effort: "medium", maxTokens: 16000, stream: true,
      extra: call.documents?.map((d) => ({ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: d.pdfBase64 } })),
    });
  } catch (e) {
    if (e instanceof AiError) throw new HostError(e.message, e.status);
    throw e;
  }
}
