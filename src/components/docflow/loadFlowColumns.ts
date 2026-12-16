import { getTenant } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import { buildDocumentFlow } from "@/lib/docflow/server";
import type { DocKind, FlowColumn, FlowDoc } from "@/lib/docflow/flow";

export type FlowDocText = FlowDoc & { amountText: string | null };
export type FlowColumnText = Omit<FlowColumn, "docs"> & { docs: FlowDocText[] };

/**
 * The document flow of one record, tenant-scoped, with each amount already formatted in the workspace's currency. Shared by the
 * strip (DocumentFlowSlot) and the Rich Related tab (RelatedFlowList). Any failure reads as "no flow" (null) and never breaks a page.
 */
export async function loadFlowColumns(kind: DocKind, id: string): Promise<FlowColumnText[] | null> {
  const tenant = await getTenant();
  if (!tenant) return null;
  let tenantId: string;
  try {
    ({ tenantId } = await requireTenantUser());
  } catch {
    return null;
  }
  let data;
  try {
    data = await buildDocumentFlow(createAdminSupabase(), tenantId, tenant.features, { kind, id }, tenant.config);
  } catch (e) {
    console.error("document flow", e);
    return null;
  }
  if (!data) return null;
  const fallback = resolveCurrency(tenant.config);
  return data.columns.map((c) => ({
    ...c,
    docs: c.docs.map((d) => ({ ...d, amountText: d.amount !== null && d.amount > 0 ? formatMoney(d.amount, resolveCurrency({ currency: d.currency ?? fallback.code })) : null })),
  }));
}
