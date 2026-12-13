import { Suspense } from "react";
import { getTenant } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import { buildDocumentFlow } from "@/lib/docflow/server";
import type { DocKind } from "@/lib/docflow/flow";
import DocumentFlowStrip from "./DocumentFlowStrip";

async function Flow({ kind, id }: { kind: DocKind; id: string }) {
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
    data = await buildDocumentFlow(createAdminSupabase(), tenantId, tenant.features, { kind, id });
  } catch (e) {
    console.error("document flow", e);
    return null;
  }
  if (!data) return null;
  const fallback = resolveCurrency(tenant.config);
  const columns = data.columns.map((c) => ({
    ...c,
    docs: c.docs.map((d) => ({ ...d, amountText: d.amount !== null && d.amount > 0 ? formatMoney(d.amount, resolveCurrency({ currency: d.currency ?? fallback.code })) : null })),
  }));
  return <DocumentFlowStrip columns={columns} />;
}

/**
 * The document flow strip for one record, placed under the record header on every transaction object. Streams in on its
 * own (the page never waits for it), draws nothing when the record stands alone, and never breaks the page: any failure
 * reads as "no strip".
 */
export default function DocumentFlowSlot({ kind, id }: { kind: DocKind; id: string }) {
  return (
    <Suspense fallback={null}>
      <Flow kind={kind} id={id} />
    </Suspense>
  );
}
