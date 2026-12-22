import { getTenant, requireFeature } from "@/lib/tenant";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import PurchaseOrderForm from "./PurchaseOrderForm";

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

  return (
    <PurchaseOrderForm
      suppliers={suppliers ?? []}
      quotes={quotes ?? []}
      cases={cases ?? []}
      items={items ?? []}
      commercial={commercialPending ? null : {
        buyers: members.map((m) => ({ value: m.user_id, label: m.name || m.email || "A colleague" })),
        entities: (tenant?.config?.entities ?? []).map((e) => ({ value: e.id, label: e.name })),
      }}
    />
  );
}
