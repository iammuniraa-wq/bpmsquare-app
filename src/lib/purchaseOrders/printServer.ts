import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase } from "@/lib/supabase-server";
import type { Tenant } from "@/lib/tenant";
import type { PurchaseOrder, PurchaseOrderLine, Supplier } from "@/lib/types";
import { resolveCurrency } from "@/lib/currency";
import { FRAME_FONTS, logoDataUri, pickEntity } from "@/lib/pdf/frameServer";
import type { FrameFonts } from "@/lib/pdf/frame";
import { resolvePoPrint } from "@/lib/pdf/poPrint";
import { buildPurchaseOrderHtml, poNumber, type PoPrintBuyer } from "@/lib/pdf/purchaseOrder";
import { renderPdf } from "@/lib/pdf/renderPdf";
import { unknownWorkspaceMembers } from "@/lib/sales/opportunityMembers";

// A missing font file only costs the Arabic glyphs, so the document still prints.
async function arabicFonts(): Promise<FrameFonts> {
  try {
    const [regular, bold] = await Promise.all(
      ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map((f) => readFile(path.join(process.cwd(), "public", "fonts", f))),
    );
    return { regular: `data:font/ttf;base64,${regular.toString("base64")}`, bold: `data:font/ttf;base64,${bold.toString("base64")}` };
  } catch (e) {
    console.error("purchase order pdf: Arabic font not readable", e);
    return null;
  }
}

async function loadBuyer(db: SupabaseClient, tenantId: string, buyerId: string | null | undefined): Promise<PoPrintBuyer | null> {
  if (!buyerId || (await unknownWorkspaceMembers(db, tenantId, [buyerId])).length > 0) return null;
  const { data } = await createAdminSupabase().auth.admin.getUserById(buyerId);
  const user = data?.user;
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as { full_name?: string; phone?: string };
  return { name: meta.full_name ?? null, email: user.email ?? null, phone: user.phone || meta.phone || null };
}

/** SKU of the stock item or product a line points at, for lines that carry no item code of their own. */
async function skus(db: SupabaseClient, tenantId: string, table: "inventory_items" | "products", ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data } = await db.from(table).select("id, sku").eq("tenant_id", tenantId).in("id", ids);
  return new Map((data ?? []).filter((r) => r.sku).map((r) => [r.id as string, r.sku as string]));
}

export type PoPdf = { pdf: Buffer<ArrayBuffer>; filename: string; po: PurchaseOrder; supplier: Supplier | null };

/** The PDF of one of this workspace's purchase orders, or null when there is no such order. */
export async function renderPurchaseOrderPdf(db: SupabaseClient, tenant: Tenant, id: string): Promise<PoPdf | null> {
  const tenantId = tenant.id;
  const { data: po } = await db.from("purchase_orders").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!po) return null;
  const order = po as PurchaseOrder;
  const [{ data: lineRows }, { data: supplierRow }] = await Promise.all([
    db.from("purchase_order_lines").select("*").eq("po_id", id).eq("tenant_id", tenantId).order("sl_no").limit(1000),
    db.from("suppliers").select("*").eq("id", order.supplier_id).eq("tenant_id", tenantId).maybeSingle(),
  ]);
  const lines = (lineRows ?? []) as PurchaseOrderLine[];
  const supplier = (supplierRow ?? null) as Supplier | null;
  const uncoded = lines.filter((l) => !l.item_code);
  const info = tenant.company_info ?? {};

  const [stock, products, buyer, logo, arabic] = await Promise.all([
    skus(db, tenantId, "inventory_items", uncoded.map((l) => l.inventory_item_id).filter((x): x is string => !!x)),
    skus(db, tenantId, "products", uncoded.map((l) => l.product_id).filter((x): x is string => !!x)),
    loadBuyer(db, tenantId, order.buyer_id),
    logoDataUri(info.logo_url || tenant.logo_url),
    arabicFonts(),
  ]);

  const doc = buildPurchaseOrderHtml({
    po: order,
    lines: lines.map((l) => ({
      qty: l.qty_ordered,
      uom: l.uom,
      code: l.item_code || (l.inventory_item_id && stock.get(l.inventory_item_id)) || (l.product_id && products.get(l.product_id)) || null,
      description: l.description,
      rate: l.rate,
      amount: l.amount,
    })),
    vendor: supplier ? { name: supplier.name, address: supplier.address, city: supplier.city, phone: supplier.phone, email: supplier.email, vat: supplier.gstin } : null,
    buyer,
    entity: pickEntity(tenant.config, order.entity_id),
    companyInfo: info,
    tenantName: tenant.name,
    logoDataUri: logo,
    tax: tenant.config?.tax,
    currency: order.currency || resolveCurrency(tenant.config).code,
    settings: resolvePoPrint(tenant.config?.po_print),
    fonts: FRAME_FONTS,
    arabicFonts: arabic,
  });

  const pdf = await renderPdf({
    source: { kind: "html", html: doc.html, timeoutMs: 30_000 },
    margin: { top: "0", bottom: "0", left: "0", right: "0" },
    settle: true,
    frame: { pageFormat: "A4", marginsMm: { top: 17, right: 12, bottom: 10, left: 12 }, headerHtml: doc.headerHtml, footerHtml: doc.footerHtml },
  });
  const filename = `${poNumber(order).replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`;
  return { pdf: pdf as Buffer<ArrayBuffer>, filename, po: order, supplier };
}
