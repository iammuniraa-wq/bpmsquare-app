import Link from "next/link";
import { redirect } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import { CARD_SURFACE } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import { requireFeature } from "@/lib/tenant";
import { requireTenantUser } from "@/lib/supabase-server";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isSchemaPending } from "@/lib/marketing/pending";
import { loadOnHand } from "@/lib/logistics/stockServer";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";

export default async function LogisticsOverviewPage() {
  await requireFeature("logistics");
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!(["logistics_stock", "logistics_inbound", "logistics_outbound"] as const).some((w) => canViewWorkcenter(perms, w))) redirect("/");

  const count = (table: string) => supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const today = new Date();
  const soon = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const [warehouses, onHand, transit, counts, drafts, expiring] = await Promise.all([
    count("warehouses"),
    loadOnHand(supabase, tenantId, { low: true }),
    count("stock_transfers").eq("status", "in_transit"),
    count("stock_counts").in("status", ["counting", "review"]),
    count("stock_journals").eq("status", "draft"),
    count("stock_batches").lte("expiry_date", soon).gte("expiry_date", today.toISOString().slice(0, 10)),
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
    </div>
  );
}
