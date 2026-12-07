import { requireFeature } from "@/lib/tenant";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { requireWorkcenterView } from "@/lib/permissions";
import PageHeader from "@/components/PageHeader";
import ProductionClient from "@/components/productionVisualize/ProductionClient";
import { loadVisualize } from "@/lib/productionVisualize/data";
import { PV_TIPS } from "@/lib/productionVisualize/tips";
import type { StageIndex } from "@/lib/productionVisualize/pure";

// Visualize production orders (first draft): a read-only view of the production orders read back from Finance & Operations.
// Hidden unless the workspace has the module (feature production_visualize, platform-admin only).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ProductionOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireWorkcenterView("production_visualize");
  await requireFeature("production_visualize");
  const { tenantId } = await requireTenantUser();
  const sp = await searchParams;
  const stageN = Number(sp.stage);
  const data = await loadVisualize(createAdminSupabase(), tenantId, {
    project: sp.project && UUID.test(sp.project) ? sp.project : null,
    stage: sp.stage !== undefined && Number.isInteger(stageN) && stageN >= 0 && stageN <= 6 ? (stageN as StageIndex) : null,
    late: sp.late === "1",
    q: (sp.q ?? "").slice(0, 80),
    page: Math.max(1, Number(sp.page) || 1),
    order: sp.order && UUID.test(sp.order) ? sp.order : null,
  });
  return (
    <div>
      <PageHeader title="Visualize production orders" info={PV_TIPS.asOf} />
      <ProductionClient data={data} />
    </div>
  );
}
