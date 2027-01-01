import { parseSerials } from "@/lib/logistics/serials";
import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { resolveDocType } from "@/lib/logistics/docTypeServer";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { isDate } from "@/lib/logistics/receiptServer";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { admin, tenantId, controller, settings } = ctx;
  const [lines, picks, packages, items, carriers, order, account, invoiced, wh] = await Promise.all([
    admin.from("delivery_lines").select("*, products(name, sku, uom, track_serial)").eq("tenant_id", tenantId).eq("delivery_id", row.id).order("line_no"),
    admin.from("delivery_picks").select("*, warehouse_bins(code), stock_batches(batch_no)").eq("tenant_id", tenantId).eq("delivery_id", row.id).neq("status", "cancelled").order("seq"),
    admin.from("delivery_packages").select("*").eq("tenant_id", tenantId).eq("delivery_id", row.id).order("package_no"),
    admin.from("delivery_package_items").select("package_id, delivery_line_id, qty_base, delivery_packages!inner(delivery_id)").eq("tenant_id", tenantId).eq("delivery_packages.delivery_id", row.id),
    admin.from("carriers").select("id, name").eq("tenant_id", tenantId).order("name"),
    row.sales_order_id ? admin.from("sales_orders").select("id, ref").eq("id", row.sales_order_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.account_id ? admin.from("accounts").select("id, name").eq("id", row.account_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("invoice_lines").select("delivery_line_id, invoices!inner(id, ref, status), delivery_lines!inner(delivery_id)").eq("tenant_id", tenantId).eq("delivery_lines.delivery_id", row.id),
    admin.from("warehouses").select("bins_enabled").eq("id", row.warehouse_id).eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (lines.error) return dbFailure(lines.error);
  const type = await resolveDocType(admin, tenantId, "delivery", row.kind, row.type_id);
  const [supplier, carrier] = await Promise.all([
    row.supplier_id ? admin.from("suppliers").select("name").eq("id", row.supplier_id as string).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.carrier_id ? admin.from("carriers").select("tracking_url").eq("id", row.carrier_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const template = (carrier.data as { tracking_url?: string | null } | null)?.tracking_url;
  const bins = !!(wh.data as { bins_enabled?: boolean } | null)?.bins_enabled;
  type Inv = { invoices: { id: string; ref: string; status: string } | { id: string; ref: string; status: string }[] };
  const invoices = new Map<string, { id: string; ref: string }>();
  for (const r of ((invoiced.data ?? []) as unknown as Inv[])) {
    const i = Array.isArray(r.invoices) ? r.invoices[0] : r.invoices;
    if (i && i.status !== "cancelled") invoices.set(i.id, { id: i.id, ref: i.ref });
  }
  const costless = (lines.data ?? []).map((l) => {
    const line = { ...(l as Record<string, unknown>) };
    if (!controller) delete line.unit_cost;
    return line;
  });
  return NextResponse.json({
    ...row, lines: costless, picks: picks.data ?? [], packages: packages.data ?? [], package_items: items.data ?? [],
    carriers: carriers.data ?? [], sales_order: order.data, account: account.data, invoices: [...invoices.values()], controller,
    steps: {
      pick: type.settings.pick_step ?? bins,
      pack: type.settings.pack_step ?? false,
      invoice: type.settings.invoice_relevant ?? row.kind === "standard",
    },
    stock_owner: settings.stock_owner,
    supplier_name: (supplier.data as { name?: string } | null)?.name ?? null,
    tracking_link: template?.startsWith("https://") && row.tracking_no ? template.replaceAll("{tracking}", encodeURIComponent(String(row.tracking_no))) : null,
  });
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const body = await req.json().catch(() => null);
  if (!body) return bad("Nothing to save");
  const patch: Record<string, unknown> = {};
  const custom = body.custom_data;
  if (custom && typeof custom === "object" && !Array.isArray(custom)) {
    patch.custom_data = { ...((row.custom_data as object) ?? {}), ...Object.fromEntries(Object.entries(custom).filter(([k]) => k.startsWith("cf_"))) };
  }
  // Transport details stay editable until it is delivered; the plan only while it is a draft.
  if (row.status !== "cancelled" && row.status !== "delivered") {
    for (const k of ["tracking_no", "vehicle_no", "driver_name", "driver_phone", "note"] as const) {
      if (k in body) patch[k] = String(body[k] ?? "").trim().slice(0, k === "note" ? 500 : 100) || null;
    }
    if ("planned_date" in body) patch.planned_date = isDate(body.planned_date) ? body.planned_date : null;
    if ("carrier_id" in body) {
      if (body.carrier_id && !(await ownsRow(admin, tenantId, "carriers", body.carrier_id))) return bad("Carrier not found", 422);
      patch.carrier_id = body.carrier_id || null;
    }
  }
  if (row.status === "draft" && body.warehouse_id && body.warehouse_id !== row.warehouse_id) {
    if (!(await ownsRow(admin, tenantId, "warehouses", body.warehouse_id))) return bad("Warehouse not found", 422);
    patch.warehouse_id = body.warehouse_id;
  }
  if (row.status === "draft" && Array.isArray(body.lines)) {
    for (const l of body.lines as { id?: unknown; qty?: unknown }[]) {
      const { data } = await admin.from("delivery_lines").select("id, qty, qty_base").eq("id", String(l.id)).eq("delivery_id", row.id).eq("tenant_id", tenantId).maybeSingle();
      const line = data as { id: string; qty: number; qty_base: number } | null;
      const qty = Number(l.qty);
      if (!line) return bad("Line not found", 404);
      if (!Number.isFinite(qty) || qty < 0) return bad("Enter a quantity");
      if (qty === Number(line.qty)) continue;
      // The order's open quantity is checked again when the delivery is released.
      const { error } = qty === 0
        ? await admin.from("delivery_lines").delete().eq("id", line.id).eq("tenant_id", tenantId)
        : await admin.from("delivery_lines").update({ qty, qty_base: Math.round((qty * Number(line.qty_base) / Number(line.qty)) * 10000) / 10000 }).eq("id", line.id).eq("tenant_id", tenantId);
      if (error) return dbFailure(error);
    }
  }
  // Serial numbers can be entered until the goods leave.
  if (body.serials && typeof body.serials === "object" && !["shipped", "delivered", "cancelled"].includes(row.status)) {
    for (const [lineId, value] of Object.entries(body.serials as Record<string, unknown>).slice(0, 500)) {
      if (!isUuid(lineId)) return bad("Line not found", 404);
      const { error } = await admin.from("delivery_lines").update({ serials: parseSerials(value) }).eq("id", lineId).eq("delivery_id", row.id).eq("tenant_id", tenantId);
      if (error) return dbFailure(error);
    }
  }
  if (Object.keys(patch).length) {
    const { error } = await admin.from("deliveries").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId);
    if (error) return dbFailure(error);
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("deliveries", row, patch) });
  return NextResponse.json({ ok: true });
}
