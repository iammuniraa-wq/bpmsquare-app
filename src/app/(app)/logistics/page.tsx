import Link from "next/link";
import { redirect } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import { CARD_SURFACE } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import { requireFeature } from "@/lib/tenant";
import { requireTenantUser } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isSchemaPending } from "@/lib/marketing/pending";
import { loadOnHand } from "@/lib/logistics/stockServer";
import { DELIVERY_LIST_SELECT, RECEIPT_LIST_SELECT, withReturnDelivery, withReturnReceipt } from "@/lib/logistics/listServer";
import OpenWork, { type OpenBlock } from "@/components/logistics/OpenWork";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";

export default async function LogisticsOverviewPage() {
  await requireFeature("logistics");
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!(["logistics_stock", "logistics_inbound", "logistics_outbound"] as const).some((w) => canViewWorkcenter(perms, w))) redirect("/");
  const inbound = canViewWorkcenter(perms, "logistics_inbound");
  const outbound = canViewWorkcenter(perms, "logistics_outbound");

  const count = (table: string) => supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const today = new Date();
  const soon = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const [warehouses, onHand, transit, counts, drafts, expiring, open] = await Promise.all([
    count("warehouses"),
    loadOnHand(supabase, tenantId, { low: true }),
    count("stock_transfers").eq("status", "in_transit"),
    count("stock_counts").in("status", ["counting", "review"]),
    count("stock_journals").eq("status", "draft"),
    count("stock_batches").lte("expiry_date", soon).gte("expiry_date", today.toISOString().slice(0, 10)),
    loadOpenWork(supabase, tenantId, inbound, outbound),
  ]);

  const tiles = [
    { label: "Low stock", value: onHand.lowCount, href: `${ROUTES.logisticsStock}?low=true` },
    { label: "In transit", value: transit.count ?? 0, href: `${ROUTES.logisticsTransfers}?status=in_transit` },
    { label: "Open counts", value: counts.count ?? 0, href: ROUTES.logisticsCounts },
    { label: "Expiring", value: expiring.count ?? 0, href: `${ROUTES.logisticsStock}?tab=batches&expiring=true` },
    { label: "Draft adjustments", value: drafts.count ?? 0, href: `${ROUTES.logisticsStock}?tab=adjustments` },
  ];

  return (
    <div>
      <TabTitle title="Logistics" />
      <PageHeader title="Logistics" info={LG_TIPS.overview} action={<Button href={ROUTES.logisticsMobile} data-guide="logistics.mobile">Warehouse tasks</Button>} />
      {isSchemaPending(warehouses.error) ? (
        <EmptyState title="A database update is needed" text="Logistics can be used after it is applied." />
      ) : (warehouses.count ?? 0) === 0 ? (
        <EmptyState title="Add your first warehouse" action={role === "admin" ? <Button variant="primary" href={`${ROUTES.settingsLogistics}?tab=warehouses`}>Add a warehouse</Button> : undefined} />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
          {tiles.map((t) => (
            <Link key={t.label} href={t.href} data-guide={`logistics.tile.${t.label.toLowerCase().replaceAll(" ", "_")}`} style={{ ...CARD_SURFACE, padding: 16, textDecoration: "none" }}>
              <div style={{ fontSize: 26, fontWeight: 800, color: c.ink }}>{t.value}</div>
              <div style={{ fontSize: 12.5, color: c.muted, marginTop: 4 }}>{t.label}</div>
            </Link>
          ))}
        </div>
      )}
      {(warehouses.count ?? 0) > 0 && <OpenWork blocks={open} />}
    </div>
  );
}

type Supabase = Awaited<ReturnType<typeof requireTenantUser>>["supabase"];

// The next documents to work on, oldest due first. A table that is not there yet leaves its block out.
async function loadOpenWork(supabase: Supabase, tenantId: string, inbound: boolean, outbound: boolean): Promise<OpenBlock[]> {
  const count = (table: string) => supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const blocks: OpenBlock[] = [];
  const [receipts, expected, draft, putaway, deliveries, released, picked, packed] = await Promise.all([
    inbound ? supabase.from("goods_receipts").select(RECEIPT_LIST_SELECT).eq("tenant_id", tenantId)
      .or("status.in.(expected,draft),and(status.eq.posted,putaway_status.eq.open),and(status.eq.posted,quality_status.eq.on_hold)")
      .order("expected_date", { ascending: true, nullsFirst: false }).order("created_at").limit(5) : null,
    inbound ? count("goods_receipts").eq("status", "expected") : null,
    inbound ? count("goods_receipts").eq("status", "draft") : null,
    inbound ? count("goods_receipts").eq("status", "posted").eq("putaway_status", "open") : null,
    outbound ? supabase.from("deliveries").select(DELIVERY_LIST_SELECT).eq("tenant_id", tenantId).in("status", ["released", "picked", "packed"])
      .order("planned_date", { ascending: true, nullsFirst: false }).order("created_at").limit(5) : null,
    outbound ? count("deliveries").eq("status", "released") : null,
    outbound ? count("deliveries").eq("status", "picked") : null,
    outbound ? count("deliveries").eq("status", "packed") : null,
  ]);
  if (receipts && !receipts.error) {
    type R = { id: string; ref: string; kind: string; status: string; putaway_status: string; quality_status: string; expected_date: string | null; received_date: string | null; delivery_id: string | null; suppliers: { name: string } | null; accounts: { name: string } | null; warehouses: { code: string } | null };
    const rows = await withReturnDelivery(supabase, tenantId, (receipts.data ?? []) as unknown as R[]);
    blocks.push({
      key: "inbound", title: "Open receipts", partyLabel: "Supplier", emptyTitle: "No open receipts", listHref: ROUTES.logisticsReceipts,
      filters: [
        { label: "Expected", n: expected?.count ?? 0, href: `${ROUTES.logisticsReceipts}?status=expected` },
        { label: "Draft", n: draft?.count ?? 0, href: `${ROUTES.logisticsReceipts}?status=draft` },
        { label: "Put away", n: putaway?.count ?? 0, href: ROUTES.logisticsMobileTask("putaway") },
      ],
      rows: rows.map((r) => ({
        id: r.id, ref: r.ref, href: ROUTES.logisticsReceipt(r.id), isReturn: r.kind === "customer_return",
        party: r.suppliers?.name ?? r.accounts?.name ?? r.return_of?.party ?? null, warehouse: r.warehouses?.code ?? null,
        date: r.received_date ?? r.expected_date, status: r.status,
        work: r.status !== "posted" ? null : [r.putaway_status === "open" ? "Put away" : "", r.quality_status === "on_hold" ? "Quality" : ""].filter(Boolean).join(", ") || null,
      })),
    });
  }
  if (deliveries && !deliveries.error) {
    type D = { id: string; ref: string; kind: string; status: string; planned_date: string | null; shipped_at: string | null; goods_receipt_id: string | null; accounts: { name: string } | null; suppliers: { name: string } | null; warehouses: { code: string } | null };
    const rows = await withReturnReceipt(supabase, tenantId, (deliveries.data ?? []) as unknown as D[]);
    blocks.push({
      key: "outbound", title: "Open deliveries", partyLabel: "Customer", emptyTitle: "No open deliveries", listHref: ROUTES.logisticsDeliveries,
      filters: [
        { label: "Released", n: released?.count ?? 0, href: `${ROUTES.logisticsDeliveries}?status=released` },
        { label: "Picked", n: picked?.count ?? 0, href: `${ROUTES.logisticsDeliveries}?status=picked` },
        { label: "Packed", n: packed?.count ?? 0, href: `${ROUTES.logisticsDeliveries}?status=packed` },
      ],
      rows: rows.map((r) => ({
        id: r.id, ref: r.ref, href: ROUTES.logisticsDelivery(r.id), isReturn: r.kind === "supplier_return",
        party: r.accounts?.name ?? r.suppliers?.name ?? r.return_of?.party ?? null, warehouse: r.warehouses?.code ?? null,
        date: r.shipped_at ?? r.planned_date, status: r.status, work: null,
      })),
    });
  }
  return blocks;
}
