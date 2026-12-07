import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readTable } from "./rows";
import { projectCounts, type OrderLite, type RequirementLite } from "./aggregate";

/** One row per project per day (project_kpi_snapshots, migration 0262 + 0270): the production counts of the day, written after a good read. The trend. */
export async function writeKpiSnapshots(admin: SupabaseClient, tenantId: string, a: { finished: readonly string[]; now: Date }): Promise<void> {
  const [orders, reqs] = await Promise.all([
    readTable<OrderLite>(admin, "erp_production_orders", "id, project_id, status, due_date", tenantId),
    readTable<RequirementLite>(admin, "erp_item_requirements", "id, project_id", tenantId),
  ]);
  if (orders.pending || reqs.pending) return;
  const today = a.now.toISOString().slice(0, 10);
  const counts = projectCounts(orders.rows, reqs.rows, a.finished, today);
  const rows = [...counts.entries()].map(([project_id, c]) => ({
    tenant_id: tenantId, project_id, taken_on: today, orders_open: c.open, orders_late: c.late, orders_ended: c.ended, requirements_total: c.requirements,
  }));
  for (let i = 0; i < rows.length; i += 200) await admin.from("project_kpi_snapshots").upsert(rows.slice(i, i + 200), { onConflict: "project_id,taken_on" });
}
