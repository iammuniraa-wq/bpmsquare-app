import Link from "next/link";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { getTenant } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { loadBooks } from "@/lib/finance/server";
import { isFinanceController, readFinanceSettings } from "@/lib/finance/settings";
import { money } from "@/lib/finance/money";
import { c } from "@/lib/theme";

// Bills of a purchase order, or what is owed to a supplier, on their record pages (design 9, 14.3). Draws nothing for a
// workspace without Finance, without books kept here, or for a person without Payables; every query is this tenant's only.

async function gate() {
  const tenant = await getTenant();
  if (!tenant?.features.finance) return null;
  try {
    const ctx = await requireTenantUser();
    if (ctx.tenantId !== tenant.id) return null;
    const admin = createAdminSupabase();
    const { books } = await loadBooks(admin, ctx.tenantId);
    if (!books || books.owner === "erp") return null;
    if (!isFinanceController(ctx.userId, ctx.role, books.settings ?? readFinanceSettings({}))) {
      const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
      if (!canViewWorkcenter(perms, "finance_payables")) return null;
    }
    return { admin, tenantId: ctx.tenantId, currency: books.base_currency };
  } catch {
    return null;
  }
}

type Bill = { id: string; ref: string; kind: string; status: string; total: number; supplier_ref: string | null };
function BillRows({ rows, currency }: { rows: Bill[]; currency: string }) {
  return (
    <div style={{ display: "grid", gap: 4 }}>
      {rows.map((b) => (
        <div key={b.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <span><Link href={ROUTES.supplierBill(b.id)} style={{ color: c.accent, fontWeight: 600 }}>{b.ref}</Link><span style={{ color: c.hint }}> · {b.kind === "credit" ? "credit · " : ""}{b.status}{b.supplier_ref ? ` · ${b.supplier_ref}` : ""}</span></span>
          <span>{money(b.total, currency)}</span>
        </div>
      ))}
    </div>
  );
}

/** Purchase order page: its bills, and "Create bill" (not for an order the ERP keeps). */
export async function PurchaseOrderBillsSlot({ poId, erpOwned }: { poId: string; erpOwned: boolean }) {
  const g = await gate();
  if (!g) return null;
  const { data, error } = await g.admin.from("supplier_bills").select("id, ref, kind, status, total, supplier_ref").eq("tenant_id", g.tenantId).eq("purchase_order_id", poId).order("bill_date").limit(50);
  if (error) return null;
  const rows = (data ?? []) as Bill[];
  return (
    <Card title="Bills" info={FIN_TIPS.match} action={erpOwned ? undefined : <Button size="sm" href={`${ROUTES.supplierBillNew}?po=${poId}`} data-guide="finance.po.bill">Create bill</Button>}>
      {rows.length ? <BillRows rows={rows} currency={g.currency} /> : <div style={{ fontSize: 13, color: c.muted }}>{erpOwned ? "Billed in the ERP." : "Not billed yet."}</div>}
    </Card>
  );
}

/** Supplier page: what is owed to them, their latest bills, and "Pay". */
export async function SupplierPayablesSlot({ supplierId }: { supplierId: string }) {
  const g = await gate();
  if (!g) return null;
  const [{ data: items, error }, { data: bills }] = await Promise.all([
    g.admin.from("fin_open_items").select("open_amount, due_date").eq("tenant_id", g.tenantId).eq("control", "ap").eq("party_id", supplierId).eq("status", "open"),
    g.admin.from("supplier_bills").select("id, ref, kind, status, total, supplier_ref").eq("tenant_id", g.tenantId).eq("supplier_id", supplierId).order("bill_date", { ascending: false }).limit(5),
  ]);
  if (error) return null;
  const today = new Date().toISOString().slice(0, 10);
  const open = ((items ?? []) as { open_amount: number; due_date: string }[]);
  const owed = -open.reduce((s, i) => s + Number(i.open_amount), 0);
  const overdue = -open.filter((i) => i.due_date < today).reduce((s, i) => s + Number(i.open_amount), 0);
  return (
    <Card title="Payables" info={FIN_TIPS.apAgeing} action={owed > 0 ? <Button size="sm" href={`${ROUTES.finance}/payments/new?direction=out&party=${supplierId}`} data-guide="finance.supplier.pay">Pay</Button> : undefined}>
      <div style={{ display: "flex", gap: 18, fontSize: 13, marginBottom: 8 }}>
        <span>We owe <b>{money(owed, g.currency)}</b></span>
        {overdue > 0 && <span style={{ color: "var(--red)" }}>Overdue {money(overdue, g.currency)}</span>}
      </div>
      {(bills ?? []).length > 0 && <BillRows rows={(bills ?? []) as Bill[]} currency={g.currency} />}
    </Card>
  );
}
