import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { insertWithMasterRef } from "@/lib/masterRef";
import { readAllPages } from "@/lib/pagedRead";
import { bad, dbFailure, guard, ownsRow, type LgCtx } from "@/lib/logistics/server";
import { planTakeover, type TakeoverProduct } from "@/lib/logistics/takeover";

type Item = {
  id: string; sku: string | null; name: string; product_id: string | null; uom: string | null; category: string | null; description: string | null;
  supplier_id: string | null; unit_cost: number | null; status: string; reorder_level: number | null; qty_on_hand: number;
};

async function load({ admin, tenantId }: LgCtx) {
  const [items, products] = await Promise.all([
    readAllPages<Item>((a, b) => admin.from("inventory_items").select("*").eq("tenant_id", tenantId).order("name").order("id").range(a, b)),
    readAllPages<TakeoverProduct>((a, b) => admin.from("products").select("id, sku").eq("tenant_id", tenantId).order("id").range(a, b)),
  ]);
  return { error: items.error ?? products.error, items: items.data ?? [], plan: planTakeover(items.data ?? [], products.data ?? []) };
}

const named = (list: Item[]) => list.slice(0, 50).map((i) => ({ id: i.id, name: i.name, sku: i.sku }));

export async function GET() {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  if (ctx.role !== "admin") return bad("Only a workspace admin can take over stock", 403);
  const { error, items, plan } = await load(ctx);
  if (error) return dbFailure(error);
  return NextResponse.json({ items: items.length, linked: plan.linked.length, to_link: plan.link.length, to_create: plan.create.length, ambiguous: named(plan.ambiguous) });
}

// Every step is repeatable: a second run links nothing new and lg_takeover opens each item once.
export async function POST(req: NextRequest) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role, settings } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can take over stock", 403);
  if (settings.stock_owner === "erp") return bad("The ERP keeps the stock of this workspace", 409);
  const body = await req.json().catch(() => ({}));
  const warehouseId = body?.warehouse_id;
  if (!(await ownsRow(admin, tenantId, "warehouses", warehouseId))) return bad("Choose a warehouse", 422);
  const { data: wh } = await admin.from("warehouses").select("bins_enabled").eq("id", warehouseId).eq("tenant_id", tenantId).maybeSingle();
  if ((wh as { bins_enabled?: boolean } | null)?.bins_enabled) return bad("Take over into a warehouse without bins, then transfer", 422);

  const { error, plan } = await load(ctx);
  if (error) return dbFailure(error);

  const links: { item: Item; productId: string }[] = [...plan.link];
  let created = 0;
  for (const item of plan.create) {
    const res = await insertWithMasterRef<{ id: string }>(admin, "products", tenantId, {
      tenant_id: tenantId, name: item.name, sku: item.sku, uom: item.uom, category: item.category, description: item.description,
      supplier_id: item.supplier_id, cost_price: item.unit_cost, status: item.status === "inactive" ? "inactive" : "active",
    }, "id");
    if (!res.data) return dbFailure(res.error ?? { message: "Could not create a product" });
    links.push({ item, productId: res.data.id });
    created++;
  }
  // Items linked on an earlier, interrupted run are marked as stock items again too.
  const all = [...links, ...plan.linked.map((item) => ({ item, productId: item.product_id as string }))];
  for (const { item, productId } of all) {
    if (!item.product_id) {
      const { error: e } = await admin.from("inventory_items").update({ product_id: productId }).eq("id", item.id).eq("tenant_id", tenantId);
      if (e) return dbFailure(e);
    }
    const { data: p } = await admin.from("products").select("stock_managed, reorder_level").eq("id", productId).eq("tenant_id", tenantId).maybeSingle();
    const prod = p as { stock_managed: boolean; reorder_level: number | null } | null;
    if (!prod) continue;
    const patch: Record<string, unknown> = {};
    if (!prod.stock_managed) patch.stock_managed = true;
    if (prod.reorder_level == null && item.reorder_level != null) patch.reorder_level = item.reorder_level;
    if (Object.keys(patch).length === 0) continue;
    const { error: e } = await admin.from("products").update(patch).eq("id", productId).eq("tenant_id", tenantId);
    if (e) return dbFailure(e);
  }

  const { data: opened, error: rpcError } = await admin.rpc("lg_takeover", { p_tenant: tenantId, p_warehouse_id: warehouseId, p_user: userId });
  if (rpcError) return dbFailure(rpcError);
  const result = { linked: links.length - created, created, opened: Number(opened ?? 0), skipped: plan.ambiguous.length, ambiguous: named(plan.ambiguous) };
  const user = await getAuthUser();
  await logChange(admin, {
    tenantId, objectType: "logistics_settings", objectId: tenantId, objectLabel: "Stock taken over from Inventory", action: "create",
    actorId: userId, actorEmail: user?.email, changes: [{ field: "take over", from: null, to: `${result.linked} linked, ${result.created} created, ${result.opened} opened, ${result.skipped} skipped` }],
  });
  return NextResponse.json(result);
}
