import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { isSchemaPending } from "@/lib/marketing/pending";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { parseFnError } from "./errors";
import { isFinanceController, readFinanceSettings, type FinanceSettings } from "./settings";
import type { FinBooks } from "./types";

// Shared plumbing of /api/finance/* (design 14.1). The ledger has no member read path at all, so every route reads and
// writes with the service role, and only after financeGuard has checked the tenant, the module and the person's finance
// access. Every query carries .eq("tenant_id", tenantId) (tenantScope.test.ts fails the build when one does not).

export const FINANCE_SQL = "supabase/migrations/0320 to 0324";
export type FinanceArea = "ledger" | "receivables" | "payables" | "bank" | "settings";

export type FinCtx = {
  supabase: SupabaseClient;
  admin: ReturnType<typeof createAdminSupabase>;
  tenantId: string;
  userId: string;
  email: string | null;
  role: "admin" | "member";
  books: FinBooks | null;
  settings: FinanceSettings;
  controller: boolean;
  /** 0320 not applied yet. */
  pending: boolean;
  /** The areas of the ones asked for that this person may open (a controller: all of them). */
  areas: FinanceArea[];
};

export async function loadBooks(admin: SupabaseClient, tenantId: string): Promise<{ books: FinBooks | null; pending: boolean }> {
  const { data, error } = await admin.from("fin_books").select("*").eq("tenant_id", tenantId).maybeSingle();
  if (error) return { books: null, pending: isSchemaPending(error) };
  if (!data) return { books: null, pending: false };
  const row = data as FinBooks & { settings: unknown };
  return { books: { ...row, settings: readFinanceSettings(row.settings) }, pending: false };
}

/** One area, or several when a record belongs to one of them (a payment: receivables in, payables out); check `areas` after. */
export async function financeGuard(area: FinanceArea | FinanceArea[], object = "fin_accounts"): Promise<FinCtx | NextResponse> {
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
  const { books, pending } = await loadBooks(admin, ctx.tenantId);
  const settings = books?.settings ?? readFinanceSettings({});
  const controller = isFinanceController(ctx.userId, ctx.role, settings);
  const asked = Array.isArray(area) ? area : [area];
  let areas = asked;
  if (asked.includes("settings") ? ctx.role !== "admin" : !controller) {
    const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
    areas = asked.filter((a) => a !== "settings" && canViewWorkcenter(perms, `finance_${a}`));
    if (areas.length === 0) return NextResponse.json({ error: "No access to Finance" }, { status: 403 });
  }
  const user = await getAuthUser();
  return { supabase: ctx.supabase, admin, tenantId: ctx.tenantId, userId: ctx.userId, email: user?.email ?? null, role: ctx.role, books, settings, controller, pending, areas };
}

/** financeGuard as a yes/no, for a screen that only decides whether to show an action the guarded route would refuse. */
export async function mayUseFinanceArea(area: FinanceArea, object = "fin_accounts"): Promise<boolean> {
  return !((await financeGuard(area, object)) instanceof NextResponse);
}

/** The area a payment belongs to. */
export const paymentArea = (direction: string): FinanceArea => (direction === "out" ? "payables" : "receivables");

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const needsUpdate = () =>
  NextResponse.json({ error: "A database update is needed before Finance can be used.", needsDatabaseUpdate: true, sql: FINANCE_SQL }, { status: 503 });
export const emptyPending = (extra: Record<string, unknown> = {}) => NextResponse.json({ rows: [], total: 0, needsDatabaseUpdate: true, ...extra });

/** The books must exist, be kept here and be active before anything is posted. */
export function booksBlock(ctx: FinCtx): NextResponse | null {
  if (ctx.pending) return needsUpdate();
  if (!ctx.books) return bad("The books are not set up yet", 409);
  if (ctx.books.owner === "erp") return bad("The ERP keeps the books for this workspace", 409);
  return null;
}

export function dbFailure(error: { code?: string; message?: string }, duplicate = "That already exists"): NextResponse {
  const fn = parseFnError(error);
  if (fn) return NextResponse.json({ error: fn.message, code: fn.code }, { status: fn.status });
  if (isSchemaPending(error) || error.code === "PGRST202") return needsUpdate();
  if (error.code === "23505") return bad(duplicate, 409);
  if (error.code === "23503") return bad("Something this record points to is in use or missing", 409);
  if (error.code === "23514") return bad("A value is not allowed", 422);
  console.error("[finance]", error.message);
  return bad("Could not save", 500);
}

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** A foreign id from a request body must be a row of this workspace before it is used. */
export async function ownsRow(db: SupabaseClient, tenantId: string, table: string, id: unknown): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data } = await db.from(table).select("id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return !!data;
}

/** The next number of a document series (journal JV-000001 ...), from fin_counters inside one SQL call. */
export async function nextRef(admin: SupabaseClient, tenantId: string, prefix: string): Promise<string | null> {
  const { data, error } = await admin.rpc("fin_next_ref", { p_tenant: tenantId, p_prefix: prefix });
  if (error || typeof data !== "string") return null;
  return data;
}

export const paging = (url: URL, size = 25) => {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1));
  return { page, size, from: (page - 1) * size, to: page * size - 1 };
};

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

/** A body that only carries custom fields (the shared CustomFieldsSection): the `cf_` keys, or null for any other body. */
export function customOnly(b: Record<string, unknown>): Record<string, unknown> | null {
  const keys = Object.keys(b);
  if (keys.length !== 1 || keys[0] !== "custom_data" || !b.custom_data || typeof b.custom_data !== "object") return null;
  return Object.fromEntries(Object.entries(b.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_")));
}
