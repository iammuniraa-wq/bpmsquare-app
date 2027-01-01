import Link from "next/link";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { createAdminSupabase } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { requireTenantUser } from "@/lib/supabase-server";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import { loadBooks } from "@/lib/finance/server";
import { customerBalance } from "@/lib/finance/openItems";
import { decimalsOf, money } from "@/lib/finance/money";
import { isFinanceController } from "@/lib/finance/settings";
import { FIN_TIPS } from "@/lib/finance/tips";

/** What a customer owes in the books, on the account's Invoices tab. Renders nothing without Finance, books or access. */
export default async function AccountReceivablesSlot({ accountId, finance }: { accountId: string; finance: boolean }) {
  if (!finance) return null;
  const ctx = await requireTenantUser();
  const admin = createAdminSupabase();
  const { books } = await loadBooks(admin, ctx.tenantId);
  if (!books || books.status !== "active" || books.owner !== "bpmsquare") return null;
  if (!isFinanceController(ctx.userId, ctx.role, books.settings)) {
    const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
    if (!canViewWorkcenter(perms, "finance_receivables")) return null;
  }
  const d = decimalsOf(books.base_currency);
  const b = await customerBalance(admin, ctx.tenantId, accountId, new Date().toISOString().slice(0, 10), d);
  const cur = books.base_currency;
  return (
    <Card title="Receivables" info={FIN_TIPS.ageing} padding={14} action={<span style={{ display: "flex", gap: 6 }}><Button size="sm" href={`/api/finance/statements/${accountId}`} target="_blank" data-guide="account.finance.statement">Statement</Button><Button size="sm" href={`${ROUTES.finance}/payments/new?party=${accountId}`} data-guide="account.finance.receipt">Record receipt</Button></span>}>
      <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 13 }}>
        <span><span style={{ color: c.hint }}>Balance </span><b>{money(Math.max(0, b.balance), cur)}</b></span>
        <span><span style={{ color: c.hint }}>Overdue </span><b style={{ color: b.overdue > 0 ? "var(--red)" : undefined }}>{money(b.overdue, cur)}</b></span>
        {b.balance < 0 && <span><span style={{ color: c.hint }}>On account </span><b style={{ color: "var(--teal)" }}>{money(-b.balance, cur)}</b></span>}
        <Link href={ROUTES.financeReceivables} style={{ color: c.accent }} data-guide="account.finance.open_items">{b.items} open items</Link>
      </div>
    </Card>
  );
}
