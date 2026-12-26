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

export async function aiEnabled(s: Session): Promise<boolean> {
  const { data } = await s.db.from("tenants").select("features").eq("id", s.tenantId).maybeSingle();
  return (data?.features as Record<string, unknown> | null)?.ai_assistant === true;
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

// ---- large files ----------------------------------------------------------------------------------------------------------------------
// A request body above 4.5 MB is refused by the host, so a big document goes from the browser straight to a private bucket (a signed upload
// URL) and the server reads it back by path. Every path starts with this workspace's id and the project's id; nothing outside that folder is
// ever read or removed. The bucket is made by supabase/migrations/0285_migration_files_bucket.sql.

export const STAGING_BUCKET = "migration-files";
const storageName = (i: number, name: string): string => `${globalThis.crypto.randomUUID().slice(0, 8)}-${String(i + 1).padStart(2, "0")}-${name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-60) || "file"}`;
const stagingFolder = (tenantId: string, projectId: string): string => `${tenantId}/${projectId}/`;
const insideFolder = (tenantId: string, projectId: string, path: string): boolean => path.startsWith(stagingFolder(tenantId, projectId)) && !path.includes("..") && !path.slice(stagingFolder(tenantId, projectId).length).includes("/");

export async function stagingPrepare(s: { db: SupabaseClient; tenantId: string }, projectId: string, names: string[]): Promise<{ path: string; token: string }[]> {
  const store = s.db.storage.from(STAGING_BUCKET);
  const out: { path: string; token: string }[] = [];
  for (let i = 0; i < names.length; i++) {
    const path = stagingFolder(s.tenantId, projectId) + storageName(i, names[i]);
    const { data, error } = await store.createSignedUploadUrl(path);
    if (error || !data) throw new HostError("Large files cannot be sent yet: the storage for them is not set up (database update 0285 is missing).", 503);
    out.push({ path, token: data.token });
  }
  return out;
}

export async function stagingFetch(s: { db: SupabaseClient; tenantId: string }, projectId: string, path: string): Promise<Uint8Array> {
  if (!insideFolder(s.tenantId, projectId, path)) throw new HostError("That file does not belong to this migration", 400);
  const { data, error } = await s.db.storage.from(STAGING_BUCKET).download(path);
  if (error || !data) throw new HostError("The file did not arrive. Send it again.", 404);
  return new Uint8Array(await data.arrayBuffer());
}

export async function stagingPut(s: { db: SupabaseClient; tenantId: string }, projectId: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = stagingFolder(s.tenantId, projectId) + storageName(0, name);
  const { error } = await s.db.storage.from(STAGING_BUCKET).upload(path, bytes, { contentType: "application/octet-stream" });
  if (error) throw new HostError("The file could not be kept", 503);
  return path;
}

export async function stagingRemove(s: { db: SupabaseClient; tenantId: string }, projectId: string, path: string): Promise<void> {
  if (!insideFolder(s.tenantId, projectId, path)) return;
  await s.db.storage.from(STAGING_BUCKET).remove([path]);
}
