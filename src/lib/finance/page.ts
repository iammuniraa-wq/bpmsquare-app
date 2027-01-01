import "server-only";
import { redirect } from "next/navigation";
import { requireFeature } from "@/lib/tenant";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import type { WorkcenterKey } from "@/lib/workcenters";
import { loadBooks, type FinanceArea } from "./server";
import { isFinanceController } from "./settings";
import { readFinanceSettings } from "./settings";

const AREAS: FinanceArea[] = ["ledger", "receivables", "payables", "bank"];

/** The gate of every Finance screen: module, then the person's finance access (any area when `area` is "any"). */
export async function financePage(area: FinanceArea | "any") {
  await requireFeature("finance");
  const ctx = await requireTenantUser();
  const admin = createAdminSupabase();
  const { books, pending } = await loadBooks(admin, ctx.tenantId);
  const settings = books?.settings ?? readFinanceSettings({});
  const controller = isFinanceController(ctx.userId, ctx.role, settings);
  if (area === "settings" && ctx.role !== "admin") redirect("/");
  if (!controller && area !== "settings") {
    const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
    const ok = area === "any" ? AREAS.some((a) => canViewWorkcenter(perms, `finance_${a}` as WorkcenterKey)) : canViewWorkcenter(perms, `finance_${area}` as WorkcenterKey);
    if (!ok) redirect("/");
  }
  return { ...ctx, admin, books, pending, settings, controller };
}
