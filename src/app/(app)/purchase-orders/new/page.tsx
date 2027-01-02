import { getTenant, requireFeature } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import { firstPrice, lastOrderRates } from "@/lib/purchaseOrders/defaultPrices";
import PurchaseOrderForm, { type ProductOption } from "./PurchaseOrderForm";

export default async function NewPurchaseOrderPage() {
  await requireFeature("purchasing");
  const { supabase, tenantId } = await requireTenantUser();

  const tenant = await getTenant();
  const [{ error: commercialPending }, members] = await Promise.all([
    supabase.from("purchase_orders").select("delivery_terms").eq("tenant_id", tenantId).limit(1),
    listMembersForPicker(createAdminSupabase(), tenantId),
  ]);

  const [{ data: suppliers }, { data: quotes }, { data: cases }, { data: items }] = await Promise.all([
    supabase.from("suppliers").select("id, name").eq("tenant_id", tenantId).eq("status", "active").order("name"),
    supabase.from("quotes").select("id, ref").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(100),
    supabase.from("service_cases").select("id, ref").eq("tenant_id", tenantId).order("intake_at", { ascending: false }).limit(100),
    supabase.from("inventory_items").select("id, sku, name, uom, unit_cost").eq("tenant_id", tenantId).eq("status", "active").order("name"),
  ]);

  // With Logistics on, lines order catalog products: the stock ledger, the goods receipt and the supplier bill all key off
  // product_id. The old inventory list stays for workspaces without it.
  let products: ProductOption[] | null = null;
  if (tenant?.features.logistics) {
    const { data, error } = await supabase.from("products").select("id, name, sku, uom, cost_price")
      .eq("tenant_id", tenantId).eq("stock_managed", true).eq("status", "active").order("name").limit(2000);
    if (!error) {
      const rows = (data ?? []) as { id: string; name: string; sku: string | null; uom: string | null; cost_price: number | null }[];
      const last = rows.some((p) => firstPrice(p.cost_price) === null) ? await lastOrderRates(supabase, tenantId, rows.map((p) => p.id)) : new Map<string, number>();
      products = rows.map((p) => ({ id: p.id, name: p.name, sku: p.sku, uom: p.uom, price: firstPrice(p.cost_price, last.get(p.id)) }));
    }
  }

  return (
    <PurchaseOrderForm
      suppliers={suppliers ?? []}
      quotes={quotes ?? []}
      cases={cases ?? []}
      items={items ?? []}
      products={products}
      commercial={commercialPending ? null : {
        buyers: members.map((m) => ({ value: m.user_id, label: m.name || m.email || "A colleague" })),
        entities: (tenant?.config?.entities ?? []).map((e) => ({ value: e.id, label: e.name })),
      }}
    />
  );
}
