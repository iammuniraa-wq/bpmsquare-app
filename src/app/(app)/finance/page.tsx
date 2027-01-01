import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import { CARD_SURFACE } from "@/components/ui/Card";
import SetupClient from "@/components/finance/SetupClient";
import QueueCard from "@/components/finance/QueueCard";
import { financePage } from "@/lib/finance/page";
import { erpConnected } from "@/lib/finance/setupServer";
import { overviewFacts } from "@/lib/finance/overview";
import { FIN_TIPS } from "@/lib/finance/tips";
import { COUNTRIES } from "@/lib/finance/vat/schemes";
import { resolveCurrency } from "@/lib/currency";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";

export default async function FinanceOverviewPage() {
  const { admin, tenantId, role, books, pending } = await financePage("any");
  if (pending) return <><PageHeader title="Finance" /><EmptyState title="A database update is needed" text="Finance can be used after it is applied." /></>;

  if (!books) {
    const { data: t } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
    const currency = resolveCurrency((t as { config?: { currency?: string } } | null)?.config).code;
    return (
      <>
        <TabTitle title="Finance" />
        <PageHeader title="Start the books" info={FIN_TIPS.setup} />
        {role === "admin"
          ? <SetupClient currency={currency} defaultCountry={COUNTRIES.find((x) => x.currency === currency)?.id ?? "other"} erp={await erpConnected(admin, tenantId)} />
          : <EmptyState title="The books are not set up yet" text="A workspace admin starts them." />}
      </>
    );
  }

  if (books.owner === "erp") {
    const erp = await erpConnected(admin, tenantId);
    return (
      <>
        <TabTitle title="Finance" />
        <PageHeader title="Finance" info={FIN_TIPS.erpPage} />
        <EmptyState title={`The books are kept in ${erp === "sap_s4" ? "SAP" : erp === "business_central" ? "Business Central" : "Dynamics 365"}`}
          action={role === "admin" ? <Button href="/settings/integration-middleware">Integration middleware</Button> : undefined} />
      </>
    );
  }

  const facts = await overviewFacts(admin, tenantId, books);
  return (
    <>
      <TabTitle title="Finance" />
      <PageHeader title="Finance" info={FIN_TIPS.overview} action={<Button variant="primary" href={`${ROUTES.finance}/payments/new`}>Record receipt</Button>} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 16 }}>
        {facts.figures.map((t) => (
          <Link key={t.label} href={t.href} data-guide={`finance.tile.${t.key}`} style={{ ...CARD_SURFACE, padding: 16, textDecoration: "none" }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: t.bad ? "var(--err-ink)" : c.ink }}>{t.value}</div>
            <div style={{ fontSize: 12.5, color: c.muted, marginTop: 4 }}>{t.label}</div>
            {t.sub && <div style={{ fontSize: 12, color: t.bad ? "var(--err-ink)" : c.hint, marginTop: 2 }}>{t.sub}</div>}
          </Link>
        ))}
      </div>
      <div style={{ marginBottom: 16 }}><QueueCard /></div>
      {facts.attention.length > 0 && (
        <section style={{ ...CARD_SURFACE, padding: 16 }}>
          <h2 className="bpm-t-section" style={{ marginBottom: 8 }}>Needs attention</h2>
          {facts.attention.map((a) => (
            <Link key={a.label} href={a.href} data-guide={`finance.attention.${a.key}`} style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", borderBottom: "1px solid var(--line)", color: c.ink, textDecoration: "none", fontSize: 13.5, minHeight: 44 }}>
              <span>{a.label}</span><b>{a.count}</b>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
