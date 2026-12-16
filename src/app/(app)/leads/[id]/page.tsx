import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFeature, getTenant } from "@/lib/tenant";
import { requireWorkcenterView, resolvePermissions, canViewWorkcenter } from "@/lib/permissions";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { decrypt } from "@/lib/encryption";
import { c, type PillarKey } from "@/lib/theme";
import { ROUTES } from "@/lib/constants";
import StatusPill from "@/components/ui/StatusPill";
import Card from "@/components/ui/Card";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import RecordActivity from "@/components/page/RecordActivity";
import Button from "@/components/ui/Button";
import { isRichTenant } from "@/lib/nova/isNovaTenant";
import { RelatedRows } from "@/components/docflow/RelatedFlowList";
import { toneFor } from "@/lib/docflow/flow";
import type { RichHeaderStages } from "@/components/rich/RichRecordHeader";
import ConvertLeadButton from "../ConvertLeadButton";

// One lead: what the customer asked (the email it was read from, when it came that way) and what was made from it, in order:
// the deal, the deal's quotes, and the project an awarded quote became. Every read names this tenant; a link shows only when the
// workspace owns that module and the person may open it.

const STATUS_LABEL: Record<string, string> = { new: "New", inspecting: "Inspecting", quoted: "Quoted", won: "Won", lost: "Lost", converted: "Converted to deal" };
const STATUS_TONE: Record<string, PillarKey> = { new: "blue", inspecting: "teal", quoted: "amber", won: "green", lost: "red", converted: "green" };
const SOURCE_LABEL: Record<string, string> = { oem_referral: "OEM Referral", amc: "AMC", direct: "Direct", campaign: "Campaign", form: "Form", inbound: "Inbound" };
const fmtDate = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const cap = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ") : "—");

type Made = { kind: string; id: string; href: string | null; ref: string; title: string; status: string };

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireWorkcenterView("leads");
  await requireFeature("leads");
  const { id } = await params;
  const { tab } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const admin = createAdminSupabase();
  const { data: lead } = await admin.from("leads").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!lead) notFound();
  const l = lead as { id: string; title: string; account_id: string; source: string | null; status: string; created_at: string; custom_data?: Record<string, unknown> | null };
  const tenant = await getTenant();
  const f = tenant?.features;
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  const can = (feature: boolean | undefined, wc: Parameters<typeof canViewWorkcenter>[1]) => feature === true && canViewWorkcenter(perms, wc);

  const { data: acc } = await admin.from("accounts").select("id, name").eq("id", l.account_id).eq("tenant_id", tenantId).maybeSingle();
  const e = (l.custom_data?.enquiry ?? null) as Record<string, string> | null;
  const enquiry = e ? { summary: e.summary ?? "", company: e.company ?? "", contactName: e.contact_name ?? "", contactEmail: decrypt(e.contact_email) ?? "", email: decrypt(e.email) ?? "" } : null;

  // What was made from it: the deal (one per lead), its quotes, and the project an awarded quote became.
  const made: Made[] = [];
  const { data: deal } = await admin.from("opportunities").select("id, ref, title, stage, outcome").eq("tenant_id", tenantId).eq("lead_id", l.id).maybeSingle();
  if (deal) {
    made.push({ kind: "Deal", id: deal.id, href: can(f?.pipeline, "pipeline") ? ROUTES.pipelineDetail(deal.id) : null, ref: deal.ref ?? "Deal", title: deal.title, status: deal.outcome && deal.outcome !== "open" ? cap(deal.outcome) : cap(deal.stage) });
    const [sq, qq, pr] = await Promise.all([
      f?.standard_quotes === true ? admin.from("standard_quotes").select("id, ref, status, project_title").eq("tenant_id", tenantId).eq("opportunity_id", deal.id).order("created_at") : null,
      f?.quotations === true ? admin.from("quotes").select("id, ref, status").eq("tenant_id", tenantId).eq("opportunity_id", deal.id).order("created_at") : null,
      f?.contract_projects === true ? admin.from("contract_projects").select("id, ref, name, status").eq("tenant_id", tenantId).eq("source_opportunity_id", deal.id).order("created_at") : null,
    ]);
    const won = tenant?.config?.standard_quote_terms?.accepted?.trim();
    for (const q of (sq?.data ?? []) as { id: string; ref: string; status: string; project_title: string | null }[]) {
      made.push({ kind: "Standard quote", id: q.id, href: can(f?.standard_quotes, "standard_quotes") ? ROUTES.standardQuote(q.id) : null, ref: q.ref, title: q.project_title ?? "", status: q.status === "accepted" && won ? won : cap(q.status) });
    }
    for (const q of (qq?.data ?? []) as { id: string; ref: string; status: string }[]) {
      made.push({ kind: "Quotation", id: q.id, href: can(f?.quotations, "quotations") ? ROUTES.quotation(q.id) : null, ref: q.ref, title: "", status: cap(q.status) });
    }
    for (const p of (pr?.data ?? []) as { id: string; ref: string | null; name: string; status: string }[]) {
      made.push({ kind: "Project", id: p.id, href: can(f?.contract_projects, "contract_projects") ? ROUTES.contractProject(p.id) : null, ref: p.ref ?? "Project", title: p.name, status: cap(p.status) });
    }
  }

  const convertible = !deal && l.status !== "lost" && f?.pipeline === true;
  const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "8px 0", borderBottom: `1px solid ${c.line}`, color: c.ink, textDecoration: "none", fontSize: 14 };

  const madeCard = (
    <Card title="What was made from it" padding={16}>
      {made.length === 0
        ? <div style={{ fontSize: 14, color: c.muted }}>Nothing yet. {convertible ? "Convert it to a deal to start the quote." : ""}</div>
        : made.map((m) => {
          const inner = (
            <>
              <span style={{ minWidth: 110, fontSize: 12, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: 0.4 }}>{m.kind}</span>
              <b style={{ minWidth: 100, fontVariantNumeric: "tabular-nums" }}>{m.ref}</b>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: c.muted }}>{m.title}</span>
              <StatusPill label={m.status} tone="blue" />
            </>
          );
          return m.href ? <Link key={m.kind + m.id} href={m.href} style={row}>{inner}</Link> : <div key={m.kind + m.id} style={row}>{inner}</div>;
        })}
    </Card>
  );
  const askedCard = (
    <Card title="What the customer asked" padding={16}>
      {!enquiry ? <div style={{ fontSize: 14, color: c.muted }}>This lead was typed in, not read from an email.</div> : (
        <div style={{ display: "grid", gap: 10, fontSize: 14, color: c.ink }}>
          {enquiry.summary && <div style={{ lineHeight: 1.5 }}>{enquiry.summary}</div>}
          {(enquiry.contactName || enquiry.contactEmail) && (
            <div style={{ color: c.muted }}>
              {enquiry.contactName}{enquiry.contactName && enquiry.contactEmail ? " · " : ""}
              {enquiry.contactEmail && <a href={`mailto:${enquiry.contactEmail}`} style={{ color: c.accent }}>{enquiry.contactEmail}</a>}
            </div>
          )}
          {enquiry.email && (
            <details>
              <summary style={{ cursor: "pointer", minHeight: 44, display: "flex", alignItems: "center", color: c.accent, fontWeight: 600 }}>Original email</summary>
              <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, color: c.ink, background: c.panel, border: `1px solid ${c.line}`, borderRadius: 10, padding: 12, margin: 0, maxHeight: 420, overflowY: "auto" }}>{enquiry.email}</pre>
            </details>
          )}
        </div>
      )}
    </Card>
  );
  const activityTab = { id: "activity", label: "Activity", content: <RecordActivity objectType="leads" objectId={l.id} isAdmin={role === "admin"} /> };

  // The Rich record header (docs/design/pcbs-record-header-mockup.html): the enquiry is the work, what was made from it is the Related list.
  if (isRichTenant(tenant)) {
    const closedStatus = l.status === "won" || l.status === "lost" || l.status === "converted";
    const stages: RichHeaderStages = {
      labels: ["New", "Inspecting", "Quoted", closedStatus ? STATUS_LABEL[l.status] : "Closed"],
      current: closedStatus ? 3 : Math.max(0, ["new", "inspecting", "quoted"].indexOf(l.status)),
      allDone: l.status === "won" || l.status === "converted",
    };
    return (
      <ObjectRecordPage
        backHref={ROUTES.leads}
        backLabel="All leads"
        title={l.title}
        status={<StatusPill label={STATUS_LABEL[l.status] ?? l.status} tone={STATUS_TONE[l.status] ?? "blue"} />}
        primaryAction={convertible ? <ConvertLeadButton leadId={l.id} rich /> : deal && can(f?.pipeline, "pipeline") ? <Button variant="primary" href={ROUTES.pipelineDetail(deal.id)}>{`Open deal ${deal.ref ?? ""}`.trim()}</Button> : undefined}
        rich={{
          stages,
          fields: [
            { label: "Account", value: acc?.name ?? "—", href: acc ? ROUTES.account(acc.id) : undefined },
            { label: "Contact", value: enquiry?.contactName || "—" },
            { label: "Source", value: SOURCE_LABEL[l.source ?? ""] ?? l.source ?? "—" },
            { label: "Created", value: fmtDate(l.created_at) },
          ],
        }}
        basePath={ROUTES.lead(l.id)}
        activeTab={tab}
        tabs={[
          { id: "enquiry", label: "Enquiry", content: askedCard },
          {
            id: "related", label: "Related", count: made.length || undefined,
            content: <RelatedRows rows={made.map((m) => ({ key: m.kind + m.id, kind: m.kind, ref: m.ref, sub: m.title || null, status: m.status, tone: toneFor(m.status), href: m.href }))} empty={convertible ? "Nothing yet. Convert the lead to a deal to start the quote." : "Nothing yet."} />,
          },
          activityTab,
        ]}
      />
    );
  }

  return (
    <ObjectRecordPage
      backHref={ROUTES.leads}
      backLabel="All leads"
      title={l.title}
      meta={acc?.name ?? undefined}
      status={<StatusPill label={STATUS_LABEL[l.status] ?? l.status} tone={STATUS_TONE[l.status] ?? "blue"} />}
      primaryAction={convertible ? <ConvertLeadButton leadId={l.id} /> : deal && can(f?.pipeline, "pipeline") ? <Link href={ROUTES.pipelineDetail(deal.id)} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 16px", borderRadius: 12, background: c.accent, color: "#fff", fontWeight: 600, fontSize: 14, textDecoration: "none" }}>Open deal {deal.ref ?? ""}</Link> : undefined}
      facts={[
        { label: "Account", value: acc ? <Link href={ROUTES.account(acc.id)} style={{ color: c.accent, textDecoration: "none" }}>{acc.name}</Link> : "—" },
        { label: "Contact", value: enquiry?.contactName || "—" },
        { label: "Source", value: SOURCE_LABEL[l.source ?? ""] ?? l.source ?? "—" },
        { label: "Created", value: fmtDate(l.created_at) },
      ]}
      basePath={ROUTES.lead(l.id)}
      activeTab={tab}
      tabs={[
        { id: "overview", label: "Overview", content: <div style={{ display: "grid", gap: 14 }}>{madeCard}{askedCard}</div> },
        activityTab,
      ]}
    />
  );
}
