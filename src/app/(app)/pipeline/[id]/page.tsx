import { notFound } from "next/navigation";
import { requireFeature, getTenant, getUserRole } from "@/lib/tenant";
import { requireWorkcenterView, resolvePermissions, canEditWorkcenter, canViewWorkcenter } from "@/lib/permissions";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { tenantToday } from "@/lib/tenantClock";
import { opportunityStages } from "@/lib/sales/opportunity";
import { tenderStages } from "@/lib/tender/rules";
import { tenderForDeal } from "@/lib/tender/server";
import { buildApprovalView } from "@/lib/tender/approvalServer";
import { roomSummary } from "@/lib/tender/roomServer";
import { watchForDeal } from "@/lib/crew/server/watch";
import type { TenderView } from "@/lib/tender/views";
import type { BidsData } from "@/lib/tender/bids/rules";
import type { CallsData } from "@/lib/tender/calls";
import { tenantTimezone } from "@/lib/tenantClock";
import { loadActorNames } from "@/lib/actorNames";
import { loadOpportunity, loadOpportunityLines, loadLinkedQuotes, stageSinceMap, listMembersForPicker } from "@/lib/sales/opportunityServer";
import { standardQuoteProducts, pricingOnStandardQuotes } from "../../standard-quotes/formData";
import OpportunityDetailClient, { type TenderTabData } from "./OpportunityDetailClient";
import ExternalRecordSlot from "@/components/ExternalRecordSlot";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import RelatedFlowList from "@/components/docflow/RelatedFlowList";
import { isRichTenant } from "@/lib/nova/isNovaTenant";
import RecordRfqsCard from "@/components/rfq/RecordRfqsCard";
import RecordActivity from "@/components/page/RecordActivity";
import SourceEmailSlot from "@/components/inbox/SourceEmailSlot";
import CustomerPoSlot from "@/components/sales/CustomerPoSlot";
import { rfqPrefill } from "@/components/rfq/prefill";
import { boqOrderedLines } from "@/lib/tender/boq/lineSync";
import { listBidVersions } from "@/lib/tender/bids/server";
import { listSends } from "@/lib/tender/bids/sends";
import { priceValidityDays } from "@/lib/tender/boq/price";
import { listCalls } from "@/lib/tender/callsServer";
import { buildEstimationView } from "@/lib/sales/estimationServer";
import type { EstimationView } from "@/lib/sales/estimationRequest";
import { isOutcomeStage, type OutcomeData } from "@/lib/tender/outcome";
import { linesVersion } from "@/lib/sales/dealLines";
import { rfqLineStatuses } from "@/lib/rfq/server";
import { loadProjectBySource } from "@/lib/contractProjects/server";
import { buildBoqState } from "@/lib/tender/boq/server";
import FlowDrawings from "@/components/projectFlow/FlowDrawings";
import { ROUTES } from "@/lib/constants";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { loadFlowDrawings } from "@/lib/contractProjects/flowServer";
import QuoteProjectAction from "@/components/contractProjects/QuoteProjectAction";

/** The tabs a plain deal has in the Rich theme: a link may open any of them. */
const RICH_DEAL_TABS = ["lines", "drawings", "quotes", "related", "activity", "overview"];

export default async function OpportunityDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ tab?: string; boqfilter?: string; row?: string }> }) {
  await requireWorkcenterView("pipeline");
  await requireFeature("pipeline");
  const { id } = await params;
  const sp = await searchParams;
  const wantedTab = sp?.tab ?? (sp?.boqfilter ? "boq" : undefined);
  const { supabase, tenantId, userId } = await requireTenantUser();
  const tenant = await getTenant();
  const role = await getUserRole();
  const admin = createAdminSupabase();
  const opp = await loadOpportunity(admin, tenantId, id);
  if (!opp) notFound();

  const [savedLines, quotes, since, members, products, todayKey, { data: account }, { data: contacts }] = await Promise.all([
    loadOpportunityLines(admin, tenantId, id),
    loadLinkedQuotes(admin, tenantId, id),
    stageSinceMap(admin, tenantId, [opp]),
    listMembersForPicker(admin, tenantId),
    standardQuoteProducts(supabase, tenantId, tenant),
    tenantToday(tenantId),
    admin.from("accounts").select("id, name").eq("id", opp.account_id).eq("tenant_id", tenantId).maybeSingle(),
    admin.from("contacts").select("id, name").eq("account_id", opp.account_id).eq("tenant_id", tenantId).order("name"),
  ]);

  // GCC tender deals: a deal that has a tender row (and only with the flag on; off, tenderForDeal answers null without a query).
  const tender = await tenderForDeal(admin, tenantId, tenant?.features, id);
  // A tender deal shows its lines in the order of the client's file (the BOQ row numbers); a standard deal is untouched.
  const lines = tender ? await boqOrderedLines(admin, tenantId, id, savedLines) : savedLines;
  let tenderTab: TenderTabData | null = null;
  if (tender) {
    const roomOn = tenant?.features?.deal_room === true;
    const [names, timezone, { data: allAccounts }, approval, room, bidList, callList, sendList] = await Promise.all([
      loadActorNames(admin, tenantId, [tender.decided_by, tender.bond_released_by]),
      tenantTimezone(tenantId),
      admin.from("accounts").select("id, name").eq("tenant_id", tenantId).order("name"),
      buildApprovalView(admin, { tenantId, userId, config: tenant?.config, deal: opp, tender, opportunityId: id }),
      roomOn ? roomSummary(admin, tenantId, userId, id) : Promise.resolve(null),
      listBidVersions(admin, tenantId, id),
      listCalls(admin, tenantId, id, { userId, isAdmin: role === "admin" }),
      listSends(admin, tenantId, id),
    ]);
    const view: TenderView = {
      tender_no: tender.tender_no, issuer_name: tender.issuer_name, issuer_account_id: tender.issuer_account_id, portal: tender.portal,
      closing_at: tender.closing_at, bid_bond_amount: tender.bid_bond_amount, bid_bond_currency: tender.bid_bond_currency,
      bid_bond_expiry: tender.bid_bond_expiry, addenda_count: tender.addenda_count, decision: tender.decision,
      decision_reason: tender.decision_reason, decided_by_name: tender.decided_by ? names.get(tender.decided_by) ?? null : null,
      decided_at: tender.decided_at, source_email_id: tender.source_email_id,
      bond_status: tender.bond_status, bond_released_at: tender.bond_released_at,
      bond_released_by_name: tender.bond_released_by ? names.get(tender.bond_released_by) ?? null : null,
    };
    const dealPerms = await resolvePermissions(supabase, tenantId, userId, role === "admin" ? "admin" : "member");
    const boqEdit = canEditWorkcenter(dealPerms, "pipeline");
    // The Costing tab (estimates and RFQs together): only when the workspace has the estimator or the RFQ module and the caller may view it.
    const costingTab = (tenant?.features?.estimator === true && canViewWorkcenter(dealPerms, "estimates")) || (tenant?.features?.rfq === true && canViewWorkcenter(dealPerms, "rfqs")) ? { canEdit: boqEdit } : null;
    // Slice 4 (migration 0225): bid versions, logged calls and, once the tender has ended, the outcome facts.
    const latestBid = bidList.versions[0] ?? null;
    // The path across the top reads the BOQ's totals; a BOQ that cannot be read (migration pending) is simply "no BOQ yet".
    let boq: NonNullable<TenderTabData["boq"]> = { hasBoq: false, lines: 0, unpriced: 0, stale: 0, noProduct: 0, amount: 0 };
    try {
      const st = await buildBoqState({ admin, supabase, tenantId, userId, role: role === "admin" ? "admin" : "member", opp, tender });
      if (st.source) boq = { hasBoq: true, lines: st.totals.lines, unpriced: st.totals.unpriced, stale: st.totals.stale, noProduct: st.totals.no_product, amount: st.totals.amount };
    } catch { /* the BOQ tab reports its own error */ }
    const bids: BidsData = { versions: bidList.versions, pending: bidList.pending, working_total: 0, canEdit: boqEdit, sends: sendList };
    const calls: CallsData = { calls: callList.calls, pending: callList.pending, canEdit: boqEdit };
    const outcome: OutcomeData | null = isOutcomeStage(opp.stage) ? {
      stage: opp.stage, award_value: tender.award_value, winning_bidder: tender.winning_bidder, award_date: tender.award_date, outcome_note: tender.outcome_note,
      competitor: opp.competitor, loss_reason: opp.loss_reason, our_total: latestBid ? latestBid.total : null, our_version: latestBid ? latestBid.version_no : null,
      currency: opp.currency, canEdit: boqEdit, pending: bidList.pending,
    } : null;
    const watch = await watchForDeal(admin, supabase, { tenantId, userId, role: role === "admin" ? "admin" : "member", dealId: id, features: tenant?.features });
    tenderTab = { watch, view, approval, boqEdit, boq, bids, interactions: { canEdit: boqEdit }, calls, outcome, costing: costingTab, room: room ? { pending: room.pending, unread: room.unread, isAdmin: role === "admin" } : null, accounts: (allAccounts ?? []) as { id: string; name: string }[], nowIso: new Date().toISOString(), timezone };
  }

  // Contract projects (slice 5a): only for a tender, and only in a workspace with the module (otherwise no query at all).
  let contractProject: { existing: { id: string; ref: string | null } | null; canCreate: boolean } | null = null;
  let canStartProject = false;
  if (tender && tenant?.features?.contract_projects === true) {
    const perms = await resolvePermissions(supabase, tenantId, userId, role === "admin" ? "admin" : "member");
    canStartProject = canViewWorkcenter(perms, "contract_projects") && canEditWorkcenter(perms, "contract_projects");
    contractProject = {
      existing: await loadProjectBySource(admin, tenantId, id),
      canCreate: opp.stage === "awarded" && opp.outcome === "won" && canStartProject,
    };
  }

  // A standard deal (0278): its logged calls and the Send to estimation request. A tender keeps its own calls (History) and Costing.
  let dealCalls: CallsData | null = null;
  let estimation: EstimationView | null = null;
  if (!tender) {
    const memberRole = role === "admin" ? "admin" : "member";
    const perms = await resolvePermissions(supabase, tenantId, userId, memberRole);
    const [callList, est] = await Promise.all([
      listCalls(admin, tenantId, id, { userId, isAdmin: role === "admin" }),
      buildEstimationView(admin, supabase, { tenantId, userId, role: memberRole, estimatorOn: tenant?.features?.estimator === true }, opp),
    ]);
    dealCalls = { calls: callList.calls, pending: callList.pending, canEdit: canEditWorkcenter(perms, "pipeline") };
    estimation = est;
  }

  // A deal that is not a tender can go on to a contract project through the standard quote the customer accepted (one project per quote).
  const acceptedQuotes = !tender && tenant?.features?.contract_projects === true && tenant?.features?.standard_quotes === true
    ? quotes.filter((q) => q.object === "standard_quote" && q.status === "accepted").slice(0, 3)
    : [];

  // RFQ (0128): ask suppliers about this deal's lines; only with the module.
  const rfqOn = tenant?.features?.rfq === true;
  const rfqStatus = rfqOn && !tender
    ? await rfqLineStatuses(admin, tenantId, lines.map((l) => (l as { rfq_line_id?: string | null }).rfq_line_id ?? "").filter(Boolean))
    : {};

  // Rich record header: a plain deal only. The document flow is its Related tab, not a strip above the work.
  const rich = isRichTenant(tenant) && !tender;
  // Rich tender: the Related tab holds everything that used to sit above the work (document flow, ERP id, source email, customer PO, project strips).
  const richTender = isRichTenant(tenant) && !!tender;
  const rfqCard = rfqOn && !tender ? (
    <RecordRfqsCard
      origin={{ type: "opportunity", id }}
      originLabel={`Deal ${opp.ref ?? opp.title}${account?.name ? ` for ${account.name}` : ""}`}
      title={`Prices for ${opp.title}`}
      lines={rfqPrefill(lines as unknown as Parameters<typeof rfqPrefill>[0], (rl) => rfqStatus[rl]?.ref ?? null)}
      compactTop
    />
  ) : undefined;

  // The drawings made while estimating (the project flow): a tab of a plain deal, for a person who may open the register.
  let dealDrawings: { count: number; content: React.ReactNode } | null = null;
  if (rich && isDrawingsFlow(tenant?.config) && tenant?.features?.drawing_register === true) {
    const perms = await resolvePermissions(supabase, tenantId, userId, role === "admin" ? "admin" : "member");
    if (canViewWorkcenter(perms, "drawing_register")) {
      const made = await loadFlowDrawings(admin, tenantId, { opportunityId: id }, userId);
      const canDraw = canEditWorkcenter(perms, "drawing_register") && opp.outcome === "open";
      dealDrawings = { count: made.length, content: <FlowDrawings drawings={made} newHref={canDraw ? `${ROUTES.drawingNew}?deal=${id}` : undefined} empty={canDraw ? "Add a drawing to price from. It moves into the project when the deal is won." : "This deal has no drawings."} /> };
    }
  }

  return (
    <OpportunityDetailClient
      drawings={dealDrawings}
      opp={{ ...opp, stage_since: since.get(opp.id) ?? opp.created_at }}
      accountName={account?.name ?? "—"}
      contacts={(contacts ?? []) as { id: string; name: string }[]}
      initialLines={lines}
      linesVersion={linesVersion(savedLines)}
      quotes={quotes}
      stages={tender ? tenderStages() : opportunityStages(tenant?.config)}
      members={members}
      products={products}
      pricingEnabled={pricingOnStandardQuotes(tenant)}
      standardQuotesEnabled={tenant?.features?.standard_quotes === true}
      todayKey={todayKey}
      currentUserId={userId}
      headerExtra={richTender ? null : <><CustomerPoSlot opportunityId={id} layout="header" />{rich && acceptedQuotes[0] ? <QuoteProjectAction sourceType="standard_quote" sourceId={acceptedQuotes[0].id} ready variant={opp.outcome === "won" ? "primary" : "secondary"} /> : null}</>}
      externalLine={richTender ? null : (
        <>
          <ExternalRecordSlot objectType="opportunities" objectId={id} />
          {rich ? null : <DocumentFlowSlot kind="opportunity" id={id} />}
          {rich ? null : acceptedQuotes.map((q) => <QuoteProjectAction key={q.id} sourceType="standard_quote" sourceId={q.id} ready strip />)}
        </>
      )}
      related={richTender
        ? (
          <>
            <RelatedFlowList kind="opportunity" id={id} />
            <ExternalRecordSlot objectType="opportunities" objectId={id} />
            <SourceEmailSlot objectType="opportunities" objectId={id} bare />
            {acceptedQuotes.map((q) => <QuoteProjectAction key={q.id} sourceType="standard_quote" sourceId={q.id} ready strip />)}
            {opp.stage === "awarded" ? <CustomerPoSlot opportunityId={id} layout="card" /> : null}
          </>
        )
        : rich ? <><RelatedFlowList kind="opportunity" id={id} />{acceptedQuotes.slice(1).map((q) => <QuoteProjectAction key={q.id} sourceType="standard_quote" sourceId={q.id} ready strip />)}{rfqCard}</> : rfqCard}
      activity={<RecordActivity objectType="opportunities" objectId={id} extraChangeLogTypes={tender ? ["opportunity_tenders", "opportunity_competitors"] : undefined} isAdmin={role === "admin"} />}
      tender={tenderTab}
      calls={dealCalls}
      estimation={estimation}
      initialTab={tenderTab ? wantedTab : rich && wantedTab && RICH_DEAL_TABS.includes(wantedTab) ? wantedTab : undefined}
      initialOpenRow={tenderTab && sp?.row && /^[0-9a-f-]{36}$/i.test(sp.row) ? sp.row : undefined}
      contractProject={contractProject}
      canStartContractProject={canStartProject}
      sourceEmail={tender ? <SourceEmailSlot objectType="opportunities" objectId={id} bare /> : undefined}
      priceValidityDays={priceValidityDays(tenant?.config ?? null)}
    />
  );
}
