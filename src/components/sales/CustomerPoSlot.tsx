import { getTenant } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { canEditWorkcenter, resolvePermissions } from "@/lib/permissions";
import { loadPos } from "@/lib/sales/customerPoServer";
import { loadOpportunity } from "@/lib/sales/opportunityServer";
import InfoTip from "@/components/ui/InfoTip";
import { SALES_TIPS } from "@/lib/sales/tips";
import Fold from "@/components/inbox/Fold";
import CustomerPoClient from "./CustomerPoClient";

/**
 * "Customer PO" on a deal, and on a quote that belongs to one. Renders nothing without the Pipeline module, while
 * migration 0272 is pending (the table is missing), or when there is neither a PO to show nor a right to record one.
 * Every query is tenant-scoped; the deal is verified to be this workspace's before anything is read from it.
 */
export default async function CustomerPoSlot({ opportunityId, quoteId, layout = "card", acceptQuoteLabel, fallback = null }: {
  opportunityId: string; quoteId?: string; layout?: "card" | "header";
  /** Header on a quote: the button's label, and the quote is also marked accepted once the PO is recorded. */
  acceptQuoteLabel?: string;
  /** Shown instead of nothing when the PO form is not available (no module, no right, migration pending). */
  fallback?: React.ReactNode;
}) {
  const tenant = await getTenant();
  if (!tenant?.features?.pipeline) return <>{fallback}</>;
  let ctx;
  try {
    ctx = await requireTenantUser();
  } catch {
    return <>{fallback}</>;
  }
  const admin = createAdminSupabase();
  const opp = await loadOpportunity(admin, ctx.tenantId, opportunityId);
  if (!opp) return <>{fallback}</>;
  const { rows, pending } = await loadPos(admin, ctx.tenantId, opportunityId);
  if (pending) return <>{fallback}</>;
  const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role);
  const canEdit = canEditWorkcenter(perms, "pipeline");
  if (rows.length === 0 && !canEdit) return <>{fallback}</>;
  const currency = (opp as { currency?: string | null }).currency ?? null;
  // The deal page puts it in the record header (one button), which keeps the middle of the page for the work.
  if (layout === "header") {
    return <CustomerPoClient opportunityId={opportunityId} quoteId={quoteId} pos={rows} currency={currency} canEdit={canEdit} dealOpen={opp.outcome === "open"} layout="header" acceptQuoteLabel={acceptQuoteLabel} />;
  }
  return (
    <div style={{ margin: "12px 0", minWidth: 0 }}>
      <Fold id="customer-po" title={<>Customer PO <InfoTip label="Customer PO">{SALES_TIPS.customerPo}</InfoTip></>} defaultOpen>
        <CustomerPoClient
          opportunityId={opportunityId} quoteId={quoteId} pos={rows}
          currency={(opp as { currency?: string | null }).currency ?? null} canEdit={canEdit} dealOpen={opp.outcome === "open"}
        />
      </Fold>
    </div>
  );
}
