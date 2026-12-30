import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { isSchemaPending } from "@/lib/marketing/pending";
import { firstFreeRef, nextSeqFromRefs } from "@/lib/refSeq";
import { parseLgError } from "./errors";
import { isStockController, readLogisticsSettings, type LogisticsSettings } from "./settings";

// Shared plumbing of /api/logistics/*. Reads use the session client (RLS is the backstop); every write uses the service
// role with an explicit tenant filter, because members have no write policy on any logistics table.

export const LOGISTICS_SQL = "supabase/migrations/0296, 0297 and 0298";

export type LgCtx = {
  supabase: SupabaseClient;
  admin: ReturnType<typeof createAdminSupabase>;
  tenantId: string;
  userId: string;
  role: "admin" | "member";
  settings: LogisticsSettings;
  controller: boolean;
};

export async function guard(object: string): Promise<LgCtx | NextResponse> {
  let ctx: Awaited<ReturnType<typeof requireTenantUser>>;
  try {
    ctx = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return NextResponse.json({ error: err.message ?? "Unauthorized" }, { status: err.status ?? 401 });
  }
  const gate = await assertObjectFeature(ctx.tenantId, object);
  if (gate) return gate as NextResponse;
  const admin = createAdminSupabase();
  const { data } = await admin.from("tenants").select("config").eq("id", ctx.tenantId).maybeSingle();
  const settings = readLogisticsSettings((data as { config?: Record<string, unknown> } | null)?.config as never);
  const role = ctx.role as "admin" | "member";
  return { supabase: ctx.supabase, admin, tenantId: ctx.tenantId, userId: ctx.userId, role, settings, controller: isStockController(ctx.userId, role, settings) };
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export const needsUpdate = () =>
  NextResponse.json({ error: "A database update is needed before Logistics can be used.", needsDatabaseUpdate: true, sql: LOGISTICS_SQL }, { status: 503 });

/** What a list answers while the tables are missing: an empty list the screen can explain. */
export const emptyPending = (extra: Record<string, unknown> = {}) =>
  NextResponse.json({ rows: [], total: 0, needsDatabaseUpdate: true, ...extra });

export function dbFailure(error: { code?: string; message?: string }, duplicate = "That already exists"): NextResponse {
  const lg = parseLgError(error);
  if (lg) return NextResponse.json({ error: lg.message, code: lg.code }, { status: lg.status });
  if (isSchemaPending(error) || error.code === "PGRST202") return needsUpdate();
  if (error.code === "23505") return bad(duplicate, 409);
  if (error.code === "23503") return bad("Something this record points to is in use or missing", 409);
  console.error("[logistics]", error.message);
  return bad("Could not save", 500);
}

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** A foreign id from a request body must be a row of this workspace before it is used. */
export async function ownsRow(db: SupabaseClient, tenantId: string, table: string, id: unknown): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data } = await db.from(table).select("id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return !!data;
}

export async function nextDocRef(db: SupabaseClient, tenantId: string, table: string, prefix: string): Promise<string> {
  const { data } = await db.from(table).select("ref").eq("tenant_id", tenantId).like("ref", `${prefix}-%`).order("created_at", { ascending: false }).limit(1000);
  const seq = nextSeqFromRefs((data ?? []).map((r) => (r as { ref: string }).ref), new RegExp(`^${prefix}-(\\d+)$`));
  return firstFreeRef(db, table, tenantId, (s) => `${prefix}-${String(s).padStart(4, "0")}`, seq);
}

export const paging = (url: URL, size = 25) => {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1));
  return { page, size, from: (page - 1) * size, to: page * size - 1 };
};
