import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decimalsOf, roundTo } from "./money";
import { monthRange } from "./reports";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { loadBooks } from "./server";
import { isFinanceController, readFinanceSettings } from "./settings";

// The headline numbers of the books (design 14.3 Overview, 14.5 briefing, 14.6 analytics), one read each so the
// Overview, the dashboard tiles and the briefing can never disagree. Null when the books are not set up or kept by the ERP.

export type FinanceFacts = {
  currency: string; cash: number; receivables: number; receivablesOverdue: number; payables: number; profitMonth: number; notPosted: number;
};

export async function financeFacts(admin: SupabaseClient, tenantId: string, today = new Date().toISOString().slice(0, 10)): Promise<FinanceFacts | null> {
  const { data: books, error } = await admin.from("fin_books").select("base_currency, owner, status").eq("tenant_id", tenantId).maybeSingle();
  if (error || !books || books.owner === "erp") return null;
  const d = decimalsOf(books.base_currency as string);
  const month = monthRange(today);
  const [tb, accs, items, queue] = await Promise.all([
    admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: month.from, p_to: today, p_cost_centre: null, p_project: null, p_entity: null }),
    admin.from("fin_accounts").select("id, type, control").eq("tenant_id", tenantId),
    admin.from("fin_open_items").select("control, open_amount, due_date").eq("tenant_id", tenantId).eq("status", "open").limit(20000),
    admin.from("fin_queue").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).in("status", ["pending", "failed"]),
  ]);
  const meta = new Map(((accs.data ?? []) as { id: string; type: string; control: string | null }[]).map((a) => [a.id, a]));
  let cash = 0;
  let profit = 0;
  for (const r of (tb.data ?? []) as { account_id: string; debit: number; credit: number; closing: number }[]) {
    const a = meta.get(r.account_id);
    if (!a) continue;
    if (a.control === "bank") cash += Number(r.closing);
    if (a.type === "income" || a.type === "expense") profit -= Number(r.debit) - Number(r.credit);
  }
  let ar = 0, overdue = 0, ap = 0;
  for (const i of (items.data ?? []) as { control: string; open_amount: number; due_date: string }[]) {
    const v = Number(i.open_amount);
    if (i.control === "ar") { ar += v; if (v > 0 && i.due_date < today) overdue += v; } else ap -= v;
  }
  return {
    currency: books.base_currency as string, cash: roundTo(cash, d), receivables: roundTo(ar, d), receivablesOverdue: roundTo(overdue, d),
    payables: roundTo(ap, d), profitMonth: roundTo(profit, d), notPosted: queue.count ?? 0,
  };
}

/**
 * The facts for the signed-in person's dashboard and briefing: null unless they may see the ledger (a finance controller,
 * an admin, or a business role that grants "Ledger and reports"). Money figures never reach a screen without finance access.
 */
export async function financeFactsForViewer(tenantId: string): Promise<FinanceFacts | null> {
  try {
    const ctx = await requireTenantUser();
    if (ctx.tenantId !== tenantId) return null;
    const admin = createAdminSupabase();
    const { books } = await loadBooks(admin, tenantId);
    if (!books) return null;
    if (!isFinanceController(ctx.userId, ctx.role, books.settings ?? readFinanceSettings({}))) {
      const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
      if (!canViewWorkcenter(perms, "finance_ledger")) return null;
    }
    return await financeFacts(admin, tenantId);
  } catch {
    return null;
  }
}
