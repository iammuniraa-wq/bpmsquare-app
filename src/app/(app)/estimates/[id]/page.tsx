import { notFound } from "next/navigation";
import { requireFeature, getTenant } from "@/lib/tenant";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { estimateTenderContext } from "@/lib/tender/estimates/context";
import TenderEstimateStrip from "@/components/tender/TenderEstimateStrip";
import { requireWorkcenterView, resolvePermissions, canEditWorkcenter, canDeleteWorkcenter, canCreateWorkcenter, canViewWorkcenter } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { lineProductViews } from "@/lib/estimator/catalogue";
import { PENDING_MESSAGE, loadEstimateBundle, loadTenantMeta } from "@/lib/estimator/server";
import PageHeader from "@/components/PageHeader";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import ExternalRecordSlot from "@/components/ExternalRecordSlot";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import RelatedFlowList from "@/components/docflow/RelatedFlowList";
import { isRichTenant } from "@/lib/nova/isNovaTenant";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import RecordMoreMenu from "@/components/page/RecordMoreMenu";
import ApprovalBanner from "@/components/approvals/ApprovalBanner";
import ApprovalMenu from "@/components/approvals/ApprovalMenu";
import StatusPill from "@/components/ui/StatusPill";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { approvalBlock, approvalChip, priceKey } from "@/lib/recordApprovals/rules";
import { loadApprovals } from "@/lib/recordApprovals/server";
import EstimateStatusPill from "../EstimateStatusPill";
import { quoteAbility } from "../quoteAbility";
import EstimateScreen from "./EstimateScreen";
import { verifiedDealLine } from "@/lib/estimator/dealLineServer";
import SourceEmailSlot from "@/components/inbox/SourceEmailSlot";
import QuoteProjectAction from "@/components/contractProjects/QuoteProjectAction";

const fmtDate = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

export default async function EstimatePage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; line?: string; opportunity?: string; deal_line?: string }>;
}) {
  await requireWorkcenterView("estimates");
  await requireFeature("estimator");
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const { id } = await params;
  const { tab, line, opportunity: dealParam, deal_line: dealLineParam } = await searchParams;

  const { bundle, missing } = await loadEstimateBundle(supabase, tenantId, id);
  if (missing) {
    return (
      <>
        <PageHeader title="Estimate" />
        <Card padding={0}><EmptyState title="Estimates are waiting for a database update" text={PENDING_MESSAGE} /></Card>
      </>
    );
  }
  if (!bundle) notFound();
  const { estimate, lines, template, template_outdated, account, contact, quote } = bundle;

  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  const canEdit = canEditWorkcenter(perms, "estimates");
  const canDelete = canDeleteWorkcenter(perms, "estimates");
  const canCreate = canCreateWorkcenter(perms, "estimates");
  const isAdmin = role === "admin";
  const basePath = ROUTES.estimate(estimate.id);

  // The pickers are only needed when something can be edited or quoted.
  const [accountsRes, contactsRes] = canEdit
    ? await Promise.all([
        supabase.from("accounts").select("id, name").eq("tenant_id", tenantId).order("name"),
        supabase.from("contacts").select("id, name, account_id").eq("tenant_id", tenantId).order("name"),
      ])
    : [{ data: [] }, { data: [] }];
  const [meta, tenant] = await Promise.all([loadTenantMeta(tenantId), getTenant()]);
  const lineProducts = await lineProductViews(supabase, tenantId, lines.map((l) => l.product_id), { canOpenProducts: canViewWorkcenter(perms, "products") });
  // GCC tender deals (slice 3c-1): an estimate made for a tender shows which tender it is for. A standard estimate asks nothing here.
  const tenderCtx = tenant?.features?.gcc_tender === true && canViewWorkcenter(perms, "pipeline")
    ? await estimateTenderContext(createAdminSupabase(), tenantId, tenant.features, tenant.config, {
        id: estimate.id, ref: estimate.ref, standard_quote_id: estimate.standard_quote_id, opportunity_id: (estimate as { opportunity_id?: string | null }).opportunity_id ?? null,
      })
    : null;
  const { canQuote, quoteUnavailable } = quoteAbility(perms, tenant, canEdit, !!quote, tenderCtx !== null);
  // Came from a deal line's "Price with estimate" (Save as draft keeps the link): offer "Use on deal line" while nothing has been quoted.
  const dealLine = tenderCtx === null && !quote && canEdit && tenant?.features?.pipeline === true ? await verifiedDealLine(createAdminSupabase(), { supabase, tenantId, userId, role }, dealParam, dealLineParam) : null;

  // Rich record header: the page-level pieces only (key fields, stage bar, the document flow as the Related tab); the working screen is untouched.
  const rich = isRichTenant(tenant);
  const totals = estimate.totals;
  const dealId = (estimate as { opportunity_id?: string | null }).opportunity_id ?? dealLine?.opportunityId ?? null;
  const { data: standardDeal } = rich && !tenderCtx && dealId && tenant?.features?.pipeline === true && canViewWorkcenter(perms, "pipeline")
    ? await supabase.from("opportunities").select("id, ref, title").eq("id", dealId).eq("tenant_id", tenantId).maybeSingle()
    : { data: null };
  const deal = tenderCtx?.deal ?? (standardDeal as { id: string; ref: string | null; title: string } | null);
  const closedStage = estimate.status === "lost" ? "Lost" : "Won";
  const richSpec = rich ? {
    stages: { labels: ["Draft", "Quoted", closedStage], current: estimate.status === "draft" ? 0 : estimate.status === "quoted" ? 1 : 2, allDone: estimate.status === "won" },
    fields: [
      { label: "Account", value: account?.name ?? "—", href: account ? ROUTES.account(account.id) : undefined },
      { label: "Deal", value: deal ? (deal.ref ?? deal.title) : "—", href: deal ? ROUTES.pipelineDetail(deal.id) : undefined },
      { label: "Price", value: totals ? formatMoney(totals.price, resolveCurrency(tenant?.config), {}) : "—" },
      { label: "Margin", value: totals ? `${totals.margin_pct.toLocaleString("en-US", { maximumFractionDigits: 1 })}%` : "—" },
    ],
  } : undefined;

  // The optional approval of the price (the project flow): asked for or written down from the "..." menu, shown above the work.
  const flow = isDrawingsFlow(tenant?.config);
  const approval = flow ? (await loadApprovals(createAdminSupabase(), tenantId, "estimates", new Map([[estimate.id, priceKey(totals?.price)]]), userId)).views.get(estimate.id) ?? null : null;
  const chip = approvalChip(approval);
  const approvalRecord = { type: "estimates" as const, id: estimate.id, name: estimate.ref ?? estimate.name };
  const menuProps: React.ComponentProps<typeof RecordMoreMenu> = {
    duplicateHref: canCreate ? `${ROUTES.estimateNew}?from=${estimate.id}` : undefined,
    extraItems: [
      { label: "Download bill of materials", href: `/api/estimates/${estimate.id}/export?format=bom&type=xlsx`, hidden: lines.length === 0 },
      { label: "Download work breakdown", href: `/api/estimates/${estimate.id}/export?format=wbs&type=xlsx`, hidden: lines.length === 0 },
    ],
    adapt: { objectType: "estimate", objectLabel: "Estimate", isAdmin },
    remove: canDelete ? {
      endpoint: `/api/estimates/${estimate.id}`, recordName: estimate.name, entityLabel: "estimate", afterHref: ROUTES.estimates,
      confirmBody: estimate.standard_quote_id ? "The quote made from this estimate is kept. You'll have a few seconds to undo." : undefined,
    } : undefined,
  };

  return (
    <ObjectRecordPage
      rich={richSpec}
      backHref={tenderCtx ? `${ROUTES.pipelineDetail(tenderCtx.deal.id)}?tab=costing` : ROUTES.estimates}
      backLabel={tenderCtx ? "Back to the tender" : "All estimates"}
      title={estimate.name}
      reference={estimate.ref}
      meta={[account?.name, contact?.name, template?.name].filter(Boolean).join(" · ") || undefined}
      status={chip ? <><EstimateStatusPill status={estimate.status} /> <StatusPill label={chip.label} tone={chip.tone} /></> : <EstimateStatusPill status={estimate.status} />}
      menu={flow && canEdit && !quote ? <ApprovalMenu record={approvalRecord} view={approval} ready={priceKey(totals?.price) !== null} {...menuProps} /> : <RecordMoreMenu {...menuProps} />}
      externalLine={rich ? <ExternalRecordSlot objectType="estimates" objectId={id} /> : <><ExternalRecordSlot objectType="estimates" objectId={id} /><DocumentFlowSlot kind="estimate" id={id} /></>}
      basePath={basePath}
      tabs={[{
        id: "estimate",
        label: "Estimate",
        content: (
          <>
          {approval && <div style={{ marginBottom: 12 }}><ApprovalBanner record={approvalRecord} view={approval} canEdit={canEdit && !quote} change="ask" /></div>}
          <QuoteProjectAction sourceType="estimate" sourceId={estimate.id} ready={!!estimate.standard_quote_id && (estimate.status === "won" || estimate.status === "quoted")} strip />
          {tenderCtx && <TenderEstimateStrip ctx={tenderCtx} estimateId={estimate.id} canEdit={canEditWorkcenter(perms, "pipeline")} />}
          <SourceEmailSlot objectType="estimates" objectId={estimate.id} />
          <EstimateScreen
            estimate={estimate} lines={lines} template={template} templateOutdated={template_outdated}
            account={account} contact={contact} quote={quote}
            vatPct={estimate.totals?.vat_pct ?? meta.vat_pct} createdLabel={fmtDate(estimate.created_at)}
            canEdit={canEdit} canQuote={canQuote} quoteUnavailable={quoteUnavailable} approvalHold={approvalBlock(approval)} fromTender={tenderCtx !== null} dealLine={dealLine} isAdmin={isAdmin}
            accounts={(accountsRes.data ?? []) as { id: string; name: string }[]}
            contacts={(contactsRes.data ?? []) as { id: string; name: string; account_id: string | null }[]}
            lineProducts={lineProducts}
            tab={tab} line={line} related={rich ? <RelatedFlowList kind="estimate" id={id} /> : undefined}
          />
          </>
        ),
      }]}
    />
  );
}
