"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { useCurrency, useRichUi, useTenantFeature } from "@/lib/tenant-context";
import RichRecordHeader from "@/components/rich/RichRecordHeader";
import { formatMoney } from "@/lib/currency";
import { useFeel } from "@/components/FeelProvider";
import { ROUTES, LOSS_REASONS, LOSS_REASON_LABEL, type OpportunityStageDef } from "@/lib/constants";
import type { Opportunity, OpportunityLine } from "@/lib/types";
import { daysBetween, isClosedStage, outcomeForStage, OPPORTUNITY_SOURCES, OPPORTUNITY_SOURCE_LABEL, TEAM_ROLES, TEAM_ROLE_LABEL, type TeamRole } from "@/lib/sales/opportunity";
import type { LinkedQuote } from "@/lib/sales/opportunityServer";
import { documentTotal } from "@/lib/sales/lineTotals";
import { useUnsavedChangesGuard } from "@/lib/unsavedChanges";
import DocumentLinesEditor, { newLine, lineAmount, type Line, type StandardQuoteProduct } from "@/components/sales/DocumentLinesEditor";
import PageHeader from "@/components/PageHeader";
import WatchPill from "@/components/crew/WatchPill";
import TabTitle from "@/components/TabTitle";
import Tabs from "@/components/ui/Tabs";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import MoreMenu from "@/components/ui/MoreMenu";
import AdaptTabsPanel from "@/components/AdaptTabsPanel";
import { shownTabs } from "@/lib/adaptTabs";
import SidePanel from "@/components/ui/SidePanel";
import InfoTip from "@/components/ui/InfoTip";
import SettingsSection from "@/components/settings/SettingsSection";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select, Textarea } from "@/components/ui/Input";
import RecordFacts from "@/components/page/RecordFacts";
import ClosingChip from "@/components/tender/ClosingChip";
import { tenderIsLive } from "@/lib/tender/rules";
import { tenderPrimary, type TenderPrimaryKey } from "@/lib/tender/headerAction";
import { tenderSteps } from "@/lib/tender/steps";
import { approvalUrl, reloadAfterSave } from "@/components/tender/refreshAfterSave";
import { amountText, amountValue } from "@/lib/tender/amountText";
import TenderStepper from "@/components/tender/TenderStepper";
import { resolveTenderTab, tabHref, type TenderTabId } from "@/lib/tender/tabs";
import { TENDER_TIPS } from "@/lib/tender/tips";
import type { BoqFilter } from "@/lib/tender/boq/table";
import type { TenderView } from "@/lib/tender/views";
import type { ApprovalView } from "@/lib/tender/approval";
import TenderOverview from "./TenderOverview";
import BidDecisionMarker, { BidDecisionPanel } from "./BidDecisionMarker";
import BondChip from "@/components/tender/BondChip";
import { guaranteeRecorded, BOND_STATUS_LABEL } from "@/lib/tender/bond";
import BidsTab from "@/components/tender/BidsTab";
import InteractionsTab from "@/components/tender/InteractionsTab";
import CallsPanel from "@/components/tender/CallsPanel";
import { LogCallButton } from "@/components/tender/LogCall";
import { nextFollowUp, overdueSummary, type CallsData } from "@/lib/tender/calls";
import { marginSummary } from "@/lib/sales/lineMargin";
import type { EstimationView } from "@/lib/sales/estimationRequest";
import { useRefreshOnReturn } from "@/components/sales/useRefreshOnReturn";
import { EstimateReadyButton, EstimationFact, SendToEstimationButton, SendToEstimationPanel, withdrawEstimation } from "@/components/sales/EstimationRequest";
import type { BidsData } from "@/lib/tender/bids/rules";
import type { OutcomeData } from "@/lib/tender/outcome";
import DealRoom from "@/components/tender/DealRoom";
import BoqTab, { type BoqStepFacts } from "@/components/tender/BoqTab";
import CompetitorsTab from "@/components/tender/competitors/CompetitorsTab";
import WhoWonPicker from "@/components/tender/competitors/WhoWonPicker";
import CostingTab from "@/components/tender/CostingTab";
import type { ContractProjectInfo } from "@/components/contractProjects/ContractProjectBanner";
import { editorUom } from "@/lib/sales/uom";
import { bidShowsTab, hasTechnical, submissionCheck } from "@/lib/tender/technical/rules";
import { watchRefusedSends } from "./refusedSend";
import type { BidSetup, TechnicalWorkspace } from "@/lib/tender/technical/types";
import { useBidWorkspace } from "@/components/tender/technical/useBidWorkspace";
import BidOverview from "@/components/tender/technical/BidOverview";
import BreakdownTab from "@/components/tender/technical/BreakdownTab";
import TechnicalBidTab from "@/components/tender/technical/TechnicalBidTab";
import SubmissionPanel from "@/components/tender/technical/SubmissionPanel";
import { bidTabLabel, type BidFocus } from "@/components/tender/technical/view";
import RichSection from "@/components/rich/RichSection";
import OutcomeSection from "@/components/tender/OutcomeSection";
import { RichTenderChecks, RichTenderDetails, RichBidGuarantee } from "./RichTenderParts";
import { richTenderBar, richTenderClient, richTenderPrimary, richTenderReference, richTenderTone } from "@/lib/tender/richHeader";
import { RICH_OUTCOME_LABEL, RICH_TENDER_COPY } from "@/lib/tender/richCopy";
import { resolveRichTenderTab, type RichTenderTabId } from "@/lib/tender/tabs";
import "@/styles/rich-tender.css";

// The deal page (§4.5): the record-page look (header with one primary step and
// the "..." menu, facts, tabs) built client-side, because the Lines editor and
// the header form keep unsaved state across tab switches -- so the tabs here
// are state, mirrored into ?tab= with replaceState (no remount, Back is not spammed). A standard deal: Overview · Lines · Quotes · Related · Activity.
// A TENDER deal (docs/design/gcc-tender-deals.md section 26): Overview · Bill of quantities · Costing · Bid · Room · Competitors (plus Bid
// breakdown and Technical bid with the technical_bid module), a
// primary header button that follows the stage, and History in the "..." menu (a side panel, a bottom sheet on a phone).

type Member = { user_id: string; name: string | null; email: string | null };
type Tab = "overview" | "details" | "breakdown" | "room" | "competitors" | "boq" | "costing" | "technical" | "lines" | "bid" | "interactions" | "quotes" | "related" | "activity";

/** A tender deal's extras (GCC tender deals): its tender block and what the countdown needs. Absent for every other deal. */
export type TenderTabData = {
  /** AI automation (Tender Watch): an open suggestion for this deal that the viewer may see; the header shows a "Watch" pill. Absent when the agent is off. */
  watch?: { href: string; count: number } | null;
  view: TenderView;
  /** The Deal Room, when the workspace has the deal_room flag: its unread count. null = no room on this workspace. */
  room: { pending: boolean; unread: number; isAdmin: boolean } | null;
  /** "Adapt tabs": the tabs the workspace hid, and whether the caller (an admin) may change that. Absent = every tab shows. */
  adapt?: { hidden: string[]; canAdapt: boolean };
  /** The caller may change the BOQ (edit access to the Pipeline). Absent = yes; the server decides anyway. */
  boqEdit?: boolean;
  /** The BOQ's totals for the path across the top (absent in a render that has none = no BOQ yet). */
  boq?: { hasBoq: boolean; lines: number; unpriced: number; stale: number; noProduct: number; amount: number };
  /** Slice 4 (migration 0225): bid versions, logged calls and the outcome facts. Absent = the screens for them are not drawn. */
  bids?: BidsData | null;
  calls?: CallsData | null;
  /** The Interactions tab (email with the client). Absent = no tab. */
  interactions?: { canEdit: boolean } | null;
  outcome?: OutcomeData | null;
  /**
   * The technical bid (technical_bid module): the kind of bid as the page read it. Absent = the module is off, and nothing about it is
   * drawn or requested. `workspace` lets a server render show the screens; the page never passes it.
   */
  technical?: { setup: BidSetup | null; pending: boolean; isAdmin: boolean; workspace?: TechnicalWorkspace } | null;
  /** The Costing tab (estimates and RFQs). Set only when the caller may view Estimates or RFQs in a workspace that has either module; absent = no tab. */
  costing?: { canEdit: boolean } | null;
  /** null while migration 0221 is pending. */ approval: ApprovalView | null; accounts: { id: string; name: string }[]; nowIso: string; timezone: string;
};

const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

function toEditorLines(rows: OpportunityLine[]): Line[] {
  return rows.map((l) => ({
    id: l.id, description: l.description, uom: editorUom(l.uom), qty: String(l.qty), rate: String(l.rate), discount_pct: String(l.discount_pct),
    product_id: l.product_id ?? "", pricing_document_id: l.pricing_document_id ?? "", rfq_line_id: (l as { rfq_line_id?: string | null }).rfq_line_id ?? "",
    group_id: l.group_id ?? "", group_label: l.group_label ?? "", group_type: l.group_type === "alternative" ? "alternative" : "",
    break_of: l.break_of ?? "", break_qty: l.break_qty != null ? String(l.break_qty) : "",
    is_selected: l.is_selected !== false, show_on_pdf: l.show_on_pdf !== false,
    unit_cost: l.unit_cost != null ? String(l.unit_cost) : "",
  }));
}

export default function OpportunityDetailClient({ opp, accountName, contacts, initialLines, linesVersion, quotes, stages, members, products, pricingEnabled, standardQuotesEnabled, todayKey, currentUserId, related, activity, externalLine, tender, sourceEmail, priceValidityDays, contractProject, canStartContractProject = false, initialTab, initialOpenRow, calls = null, estimation = null, headerExtra = null }: {
  /** Server-rendered header actions (the Customer PO button), placed before the primary step. */
  headerExtra?: React.ReactNode;
  /** A standard deal's logged calls (0225, on every deal since 0278); a tender deal has its own in `tender.calls`. */
  calls?: CallsData | null;
  /** Send to estimation (0278): set for a standard deal in a workspace with the estimator. */
  estimation?: EstimationView | null;
  /**
   * The tab to open on: a server render (and its test) passes a Tab, the page passes the raw ?tab= of a tender deal. A tender resolves it
   * to one of its six tabs (an old name lands on the nearest one; "activity" opens History); a standard deal only takes its own tabs.
   */
  initialTab?: Tab | string;
  /** A BOQ row to open in its panel when the tender opens on the BOQ (the estimate's "Back to BOQ line" link). */
  initialOpenRow?: string;
  opp: Opportunity & { stage_since: string };
  accountName: string;
  contacts: { id: string; name: string }[];
  initialLines: OpportunityLine[];
  /** Fingerprint of the saved lines (linesVersion): the editor sends it back so the server can tell its copy is stale. */
  linesVersion: string;
  quotes: LinkedQuote[];
  stages: OpportunityStageDef[];
  members: Member[];
  products: StandardQuoteProduct[];
  pricingEnabled: boolean;
  standardQuotesEnabled: boolean;
  todayKey: string;
  currentUserId: string;
  /** The deal's RFQ card, when the RFQ module is on. */
  related?: React.ReactNode;
  /** Read-only link line to the connected system's record (ExternalRecordSlot), drawn under the facts. */
  externalLine?: React.ReactNode;
  /** The Activity tab (Nova timeline + change history). */
  activity: React.ReactNode;
  /** Set only for a tender deal: the tender Overview and the bid decision / bid end date / guarantee facts in the header. */
  tender?: TenderTabData | null;
  /** "From email" for a tender made from an Inbox message (renders nothing otherwise). */
  sourceEmail?: React.ReactNode;
  /** Settings > Tenders "Price validity" in days, for the warnings before a bid is submitted. */
  priceValidityDays?: number;
  /** Contract projects (slice 5a): set for a tender in a workspace with the module. */
  contractProject?: ContractProjectInfo | null;
  /** The caller may create a contract project (module on, view and edit of it): the close dialog offers "Create contract project now". */
  canStartContractProject?: boolean;
}) {
  const cur = useCurrency();
  // The Rich record header applies to a plain deal only; a tender deal keeps its own header (the tender revamp owns it).
  const richOn = useRichUi();
  const richDeal = richOn && !tender;
  // The Rich tender record (docs/design/tender-revamp-rich-plan.md): the compact header, eight tabs, the work first. Any other theme keeps today's page.
  const richTender = richOn && !!tender;
  const inr = (n: number) => formatMoney(Math.round(n), cur, {});
  const rate2 = (n: number) => formatMoney(n, cur, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const router = useRouter();
  useRefreshOnReturn();
  const { confirm } = useFeel();
  const [pending, startTransition] = useTransition();
  // The technical bid: one workspace shared by the Overview block and its tabs. Without the module nothing is requested.
  const technical = tender?.technical ?? null;
  const bidStore = useBidWorkspace(opp.id, !!technical && !technical.pending, technical?.workspace);
  const bidSetup = !technical ? null : bidStore.data ? (bidStore.data.pending ? null : bidStore.data.setup) : technical.setup;
  const [bidFocus, setBidFocus] = useState<(BidFocus & { n: number }) | null>(null);
  const bidAsks = useRef(0);

  // A tender has these tabs and no others (lib/tender/tabs.ts): an old ?tab= value or a remembered state that names a tab that is gone
  // (lines, estimates, related, bids, quotes, activity, tender) lands on the nearest one, and "activity" opens History.
  const possibleTabs: TenderTabId[] = tender
    ? ["overview", ...(technical ? ["breakdown" as const] : []), "boq", ...(tender.costing ? ["costing" as const] : []), ...(technical ? ["technical" as const] : []), ...(tender.bids ? ["bid" as const] : []), ...(tender.interactions ? ["interactions" as const] : []), ...(tender.room ? ["room" as const] : []), "competitors"]
    : [];
  /** The kind of bid hides tabs; without the module nothing is hidden. */
  const kindShows = (id: string) => !technical || bidShowsTab(id, bidSetup);
  const tenderTabs = possibleTabs.filter(kindShows);
  const resolved = tender ? resolveTenderTab(initialTab, tenderTabs) : null;
  const richTabIds: RichTenderTabId[] = tender
    ? [...(technical ? ["overview" as const, "breakdown" as const] : []), "boq" as const, ...(tender.costing ? ["costing" as const] : []), ...(technical ? ["technical" as const] : []), ...(tender.bids ? ["bid" as const] : []), ...(tender.room ? ["room" as const] : []), "competitors" as const, "related" as const, "activity" as const, "details" as const].filter(kindShows)
    : [];
  // With the technical bid module a tender starts on its bid plan until a commercial-only bid is chosen: what to prepare comes before the prices.
  const richFirst: RichTenderTabId = technical && bidSetup?.ask !== "commercial" ? "overview" : "boq";
  const closedAtStart = isClosedStage(stages, opp.stage) || opp.outcome !== "open";
  const startTab: Tab | undefined = richTender ? resolveRichTenderTab(initialTab, richTabIds, closedAtStart, richFirst) : tender ? resolved!.tab : (initialTab as string | undefined) === "tender" ? "overview" : (initialTab as Tab | undefined);
  const [tab, setTabState] = useState<Tab>(startTab ?? (tender ? (richTender ? "boq" : "overview") : richDeal || initialLines.length > 0 || quotes.length > 0 ? "lines" : "overview"));
  // A link to this same deal with another ?tab= (the assistant's "Bill of quantities" button) re-renders the server page with a new
  // initialTab while this component stays mounted; follow it.
  useEffect(() => { if (startTab && startTab !== tab) setTab(startTab); }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const [historyOpen, setHistoryOpen] = useState(!richTender && !!resolved?.history);
  const [adaptOpen, setAdaptOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  // The bid decision as the page last knew it. A proposal, an approval or a withdrawal re-reads it at once (the marker and the primary button
  // must not wait for a full reload) and the server render then replaces it.
  const [approvalNow, setApprovalNow] = useState<ApprovalView | null>(tender?.approval ?? null);
  useEffect(() => { setApprovalNow(tender?.approval ?? null); }, [tender?.approval]);
  const reloadApproval = () => reloadAfterSave<ApprovalView>(approvalUrl(opp.id), setApprovalNow, () => router.refresh());
  // The BOQ's facts for the path across the top, as the page last knew them. An upload or a price re-reads them at once (the Next row
  // must not keep saying "upload the client's BOQ" until a reload) and the server render then replaces them.
  const [boqFacts, setBoqFacts] = useState<BoqStepFacts | null>(tender?.boq ?? null);
  useEffect(() => { setBoqFacts(tender?.boq ?? null); }, [tender?.boq]);
  const boqNow = boqFacts ?? { hasBoq: false, lines: 0, unpriced: 0, stale: 0, noProduct: 0, amount: 0 };
  const [bidStart, setBidStart] = useState(0);
  const [boqRequest, setBoqRequest] = useState<{ filter: BoqFilter; n: number } | undefined>(undefined);
  const boqAsks = useRef(0);
  function setTab(next: Tab) {
    setTabState(next);
    try { window.history.replaceState(null, "", tabHref(window.location.href, next)); } catch { /* the URL is a convenience; the tab still switches */ }
  }
  function openTab(asked: Tab) {
    // A Rich tender has no Interactions tab: the emails are in Activity.
    const next: Tab = richTender && asked === "interactions" ? "activity" : asked;
    setTab(next);
    setBidFocus(null);
    if (next !== "boq") setBoqRequest(undefined);
  }
  /** A button on a bid screen leads to the place that deals with it. */
  function goBid(to: BidFocus) {
    if (to.tab === "boq") {
      if (to.unpriced) { boqAsks.current += 1; setBoqRequest({ filter: "unpriced", n: boqAsks.current }); }
      setBidFocus(null);
      setTab("boq");
      return;
    }
    openTab(to.tab);
    bidAsks.current += 1;
    setBidFocus({ ...to, n: bidAsks.current });
  }
  const tabsRef = useRef<HTMLDivElement>(null);
  const shownTab = useRef<Tab>(tab);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState("");
  const [estimationEdit, setEstimationEdit] = useState(false);
  const estimatorFeature = useTenantFeature("estimator");
  const rfqFeature = useTenantFeature("rfq");
  const [roomUnread, setRoomUnread] = useState(tender?.room?.unread ?? 0);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // The selected tab is always in view in the strip; on a phone, switching also brings the strip to the top so the new content is
  // what the person sees, not the header they scrolled past.
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
    if (shownTab.current !== tab && narrow) strip.scrollIntoView({ block: "start" });
    shownTab.current = tab;
  }, [tab, narrow]);

  // Header fields, saved together.
  const [form, setForm] = useState({
    title: opp.title, description: opp.description ?? "", contact_id: opp.contact_id ?? "", expected_close: opp.expected_close ?? "",
    owner_id: opp.owner_id ?? "", source: opp.source ?? "direct", competitor: opp.competitor ?? "",
    probability_override: opp.probability_override != null ? String(opp.probability_override) : "", probability_override_reason: opp.probability_override_reason ?? "",
    team: (opp.team ?? []) as { user_id: string; role: string }[],
  });
  const [closing, setClosing] = useState<{ stage: string; outcome: "won" | "lost" | "dropped"; loss_reason: string; loss_note: string; competitor?: string; price?: string } | null>(null);

  // Lines tab: the shared editor, saved as one PUT.
  const [lines, setLines] = useState<Line[]>(initialLines.length > 0 ? toEditorLines(initialLines) : [newLine()]);
  const [savedLinesKey, setSavedLinesKey] = useState(JSON.stringify(lines));
  const linesDirty = JSON.stringify(lines) !== savedLinesKey;
  useUnsavedChangesGuard(linesDirty, { body: "The deal's lines have unsaved edits. If you leave now they will be lost." });
  // The BOQ tab changes the saved lines behind this editor's back (create, re-upload, price). `baseVersion` is the fingerprint of the
  // lines the editor holds; when the server's differs, the editor is reloaded (or, with unsaved edits, the person is told and chooses).
  const [baseVersion, setBaseVersion] = useState(linesVersion);
  const [editorKey, setEditorKey] = useState(0);
  const [serverMoved, setServerMoved] = useState(false);
  function adoptServerLines() {
    const next = initialLines.length > 0 ? toEditorLines(initialLines) : [newLine()];
    setLines(next); setSavedLinesKey(JSON.stringify(next)); setBaseVersion(linesVersion); setEditorKey((k) => k + 1); setServerMoved(false);
  }
  useEffect(() => {
    if (linesVersion === baseVersion) { setServerMoved(false); return; }
    if (linesDirty) { setServerMoved(true); return; }
    adoptServerLines();
    // Runs when the server sends new lines, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesVersion, initialLines]);
  const linesTotal = documentTotal(lines.map((l) => ({ id: l.id, amount: lineAmount(l), group_id: l.group_id || null, group_type: l.group_type || null, break_of: l.break_of || null, is_selected: l.is_selected })));
  const lineCount = lines.filter((l) => l.description.trim() && !l.break_of).length;

  const stageDefNow = stages.find((s) => s.value === opp.stage);
  const closed = isClosedStage(stages, opp.stage) || opp.outcome !== "open";
  const memberName = (id: string | null) => { const m = members.find((x) => x.user_id === id); return m?.name ?? m?.email ?? "—"; };

  async function patch(body: Record<string, unknown>, okMessage?: string) {
    setError(""); setNotice("");
    const res = await fetch(`/api/opportunities/${opp.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setError(j.error ?? "Could not save"); return false; }
    if (okMessage) setNotice(okMessage);
    router.refresh();
    return true;
  }

  function saveHeader() {
    startTransition(async () => {
      await patch({
        title: form.title, description: form.description, contact_id: form.contact_id || null, expected_close: form.expected_close || null,
        owner_id: form.owner_id || null, source: form.source, competitor: form.competitor,
        probability_override: form.probability_override === "" ? null : Number(form.probability_override),
        probability_override_reason: form.probability_override_reason, team: form.team,
      }, "Saved");
    });
  }

  async function postContractProject() {
    setError(""); setNotice("");
    const res = await fetch("/api/contract-projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opportunity_id: opp.id }) });
    const j = await res.json().catch(() => ({}));
    if (res.ok || j.project_id) { router.push(ROUTES.contractProject(j.id ?? j.project_id)); return; }
    setError(j.error ?? "Could not create the contract project");
  }
  function createContractProject() {
    startTransition(postContractProject);
  }

  /** Confirms the close dialog. A tender won can go straight on to its contract project; nothing else is created for it. */
  function confirmClose(thenProject = false) {
    const cl = closing;
    if (!cl) return;
    setClosing(null);
    startTransition(async () => {
      const ok = await patch({ stage: cl.stage, outcome: cl.outcome, ...(cl.outcome !== "won" ? { loss_reason: cl.loss_reason, loss_note: cl.loss_note || null } : {}), ...(tender && cl.outcome === "lost" ? { competitor: cl.competitor ?? opp.competitor ?? "" } : {}) });
      if (!ok) return;
      // A tender's price (the awarded value, or the winner's price) is an outcome fact: saved by the outcome route once the stage is closed.
      const price = closePrice(cl);
      if (tender && cl.outcome !== "dropped" && price !== undefined) {
        const res = await fetch(`/api/opportunities/${opp.id}/tender/outcome`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ award_value: price === "" ? null : price }) });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          setError(`The tender is closed, but the ${cl.outcome === "won" ? "awarded value" : "winning price"} was not saved: ${j.error ?? "try again in the Outcome section"}`);
        }
        router.refresh();
      }
      if (thenProject) await postContractProject();
    });
  }

  // The price the close dialog shows: what was typed, else (Won on a tender) our last submitted bid total. Undefined: nothing to save.
  const lastBidTotal = tender?.bids?.versions[0]?.total ?? null;
  function closePrice(cl: { outcome: string; price?: string }): string | undefined {
    if (cl.price !== undefined) return cl.price.trim();
    return cl.outcome === "won" && lastBidTotal != null ? amountValue(lastBidTotal) : undefined;
  }
  // Dropped closes on the Lost stage with the outcome "dropped" (a tender's No-bid stage is reached only through an approved no-go).
  const closedStageFor = (o: "won" | "lost" | "dropped", fallback: string) =>
    stages.find((s) => s.is_closed && (s.outcome ?? "won") === (o === "dropped" ? "lost" : o))?.value ?? fallback;

  function changeStage(stage: string) {
    if (stage === opp.stage) return;
    if (isClosedStage(stages, stage)) {
      const implied = outcomeForStage(stages, stage);
      setClosing({ stage, outcome: implied === "open" ? "won" : implied, loss_reason: "price", loss_note: "" });
      return;
    }
    startTransition(async () => { await patch({ stage, outcome: "open" }); });
  }

  function saveLines() {
    const clean = lines.filter((l) => l.description.trim());
    startTransition(async () => {
      setError(""); setNotice("");
      const res = await fetch(`/api/opportunities/${opp.id}/lines`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_version: baseVersion, lines: clean.map((l) => ({
          local_id: l.id, description: l.description, uom: l.uom, qty: l.qty, rate: l.rate, discount_pct: l.discount_pct,
          product_id: l.product_id || null, pricing_document_id: l.pricing_document_id || null, rfq_line_id: l.rfq_line_id || null,
          group_id: l.group_id || null, group_label: l.group_label || null, group_type: l.group_type || null,
          break_of: l.break_of || null, break_qty: l.break_qty ? parseFloat(l.break_qty) || null : null,
          is_selected: l.is_selected, show_on_pdf: l.show_on_pdf,
          ...(l.unit_cost !== undefined ? { unit_cost: l.unit_cost } : {}),
        })) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? "Could not save the lines");
        if (j.code === "lines_changed") router.refresh();
        return;
      }
      if (typeof j.version === "string") setBaseVersion(j.version);
      const next = toEditorLines((j.lines ?? []) as OpportunityLine[]);
      setLines(next.length ? next : [newLine()]);
      setSavedLinesKey(JSON.stringify(next.length ? next : [newLine()]));
      setNotice(`Lines saved · deal amount ${inr(j.amount ?? 0)}`);
      router.refresh();
    });
  }

  function convert() {
    startTransition(async () => {
      if (linesDirty && !(await confirm({ title: "Save the lines first?", body: "The quote is created from the SAVED lines. Unsaved edits here won't be on it.", confirmLabel: "Convert anyway" }))) return;
      setError(""); setNotice("");
      const res = await fetch(`/api/opportunities/${opp.id}/convert`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: "standard_quote" }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "Could not create the quote"); return; }
      router.push(ROUTES.standardQuote(j.id));
    });
  }

  async function remove() {
    if (!(await confirm(richTender ? { title: RICH_TENDER_COPY.deleteTitle, body: RICH_TENDER_COPY.deleteBody, tone: "danger" } : { title: `Delete ${opp.ref ?? "this deal"}?`, body: "Linked quotes stay; only the deal goes.", tone: "danger" }))) return;
    startTransition(async () => {
      const res = await fetch(`/api/opportunities/${opp.id}`, { method: "DELETE" });
      if (res.ok) router.push(ROUTES.pipeline);
      else setError("Could not delete");
    });
  }

  const markWon = () => setClosing({ stage: stages.find((s) => s.is_closed && (s.outcome ?? "won") === "won")?.value ?? opp.stage, outcome: "won", loss_reason: "price", loss_note: "" });
  const markLost = () => setClosing({ stage: stages.find((s) => s.is_closed && s.outcome === "lost")?.value ?? opp.stage, outcome: "lost", loss_reason: "price", loss_note: "" });
  const reopen = () => startTransition(async () => { await patch({ stage: stages.find((s) => !s.is_closed)?.value ?? opp.stage, outcome: "open" }, "Reopened"); });

  const canConvert = !closed && standardQuotesEnabled;
  // Won on a tender: the dialog offers the contract project, never a Standard Quote (a quote is made from a bid version on the Bid tab).
  const offerProject = !!tender && !!contractProject && !contractProject.existing && canStartContractProject && closing?.outcome === "won";
  // The button says what it does: with the project offered beside it, the plain one closes the tender and nothing more.
  const closeLabel = !closing ? "" : richTender ? RICH_TENDER_COPY.saveOutcome : closing.outcome === "won" ? (offerProject ? "Mark won only" : "Mark won") : closing.outcome === "lost" ? "Mark lost" : "Mark dropped";

  // A tender's one primary step follows its stage (lib/tender/headerAction.ts); "Convert to Standard Quote" is not in its header: it is
  // "Make a Standard Quote from this version" on the Bid tab. A standard deal: convert to a quote when that module is on, else close the
  // deal as won; a closed deal has none (Reopen is in the menu).
  const tenderButton = tender
    ? tenderPrimary({
        stage: opp.stage, outcome: opp.outcome, bids: tender.bids?.versions.length ?? 0, canEdit: tender.boqEdit !== false,
        approvedGo: approvalNow ? approvalNow.standing?.decision === "go" : null,
        proposalPending: !!approvalNow?.pending, canDecide: approvalNow?.canDecide === true,
        project: contractProject ? { existing: !!contractProject.existing, canCreate: contractProject.canCreate } : null,
      })
    : null;
  function runPrimary(key: TenderPrimaryKey) {
    if (key === "propose_decision" || key === "review_decision") setDecisionOpen(true);
    else if (key === "record_outcome") markWon();
    else if (key === "create_project") createContractProject();
  }
  // The kind of bid shapes the path across the top: no BOQ or costing for a technical-only tender, and the technical bid's own checks
  // before sending. Without the module, or before a kind is chosen, nothing is passed and the path is unchanged.
  const bidData = bidStore.data && !bidStore.data.pending ? bidStore.data : null;
  const technicalSteps = technical && bidSetup && bidSetup.ask !== "commercial"
    ? {
        ask: bidSetup.ask,
        check: bidData?.setup ? submissionCheck({ setup: bidData.setup, requirements: bidData.requirements, files: bidData.files, actions: bidData.actions }) : null,
      }
    : null;
  // The path across the top (lib/tender/steps.ts) decides whether the stage's button leads the Next row or follows a jump to a tab.
  const stepsNow = tender
    ? tenderSteps({
        stage: opp.stage, outcome: opp.outcome, bids: tender.bids?.versions.length ?? 0, canEdit: tender.boqEdit !== false,
        approvedGo: approvalNow ? approvalNow.standing?.decision === "go" : null,
        proposalPending: !!approvalNow?.pending, canDecide: approvalNow?.canDecide === true,
        project: contractProject ? { existing: !!contractProject.existing, canCreate: contractProject.canCreate } : null,
        hasBoq: boqNow.hasBoq, boqLines: boqNow.lines, unpriced: boqNow.unpriced, stale: boqNow.stale, noProduct: boqNow.noProduct, boqAmount: boqNow.amount,
        decisionStanding: approvalNow?.standing?.decision ?? null, closingAt: tender.view.closing_at, projectId: contractProject?.existing?.id ?? null,
        detailsFilled: !!(tender.view.tender_no && tender.view.issuer_name && tender.view.closing_at),
        guaranteeSubmitted: tender.view.bond_status === "submitted" || tender.view.bond_status === "released",
        technical: technicalSteps,
      }, inr)
    : null;
  const headerLeads = stepsNow?.next.primary?.kind === "header";
  const primary = tender
    ? tenderButton
      ? tenderButton.key === "open_project" && contractProject?.existing
        ? <Button variant="primary" href={ROUTES.contractProject(contractProject.existing.id)} data-guide={tenderButton.guide} style={{ minHeight: 44 }}>{tenderButton.label}</Button>
        : <Button variant={headerLeads ? "primary" : "secondary"} onClick={() => runPrimary(tenderButton.key)} loading={tenderButton.key === "create_project" && pending} data-guide={tenderButton.guide} style={{ minHeight: 44 }}>{tenderButton.label}</Button>
      : null
    : canConvert
      ? <Button variant="primary" onClick={convert} loading={pending}>Convert to Standard Quote</Button>
      : !closed
        ? <Button variant="primary" onClick={markWon}>Mark won</Button>
        : null;

  const allTenderTabs: { id: Tab; label: string; count?: number }[] = tender
    ? [
        { id: "overview", label: "Overview" },
        ...(technical ? [{ id: "breakdown" as Tab, label: "Bid breakdown" }] : []),
        { id: "boq", label: "Bill of quantities" },
        ...(tender.costing ? [{ id: "costing" as Tab, label: "Costing" }] : []),
        ...(technical ? [{ id: "technical" as Tab, label: "Technical bid" }] : []),
        ...(tender.bids ? [{ id: "bid" as Tab, label: bidTabLabel(bidSetup), count: tender.bids.versions.length }] : []),
        ...(tender.interactions ? [{ id: "interactions" as Tab, label: "Interactions" }] : []),
        ...(tender.room ? [{ id: "room" as Tab, label: "Room", count: tab === "room" ? 0 : roomUnread }] : []),
        { id: "competitors", label: "Competitors" },
      ]
    : [];
  // A tab the kind of bid hides still shows while it is open, so a button that leads there never leads nowhere.
  const tabs: { id: Tab; label: string; count?: number }[] = tender
    ? allTenderTabs.filter((t) => t.id === tab || kindShows(t.id))
    : [
        { id: "overview", label: "Overview" },
        { id: "lines", label: linesDirty ? "Lines •" : "Lines", count: lineCount },
        { id: "quotes", label: "Quotes", count: quotes.length },
        ...(related ? [{ id: "related" as Tab, label: "Related" }] : []),
        { id: "activity", label: "Activity" },
      ];

  // With envelopes above the bid content, a refused send (the server's 409) would be out of sight: bring the message into view.
  const envelopes = !!technical && hasTechnical(bidSetup);
  useEffect(() => {
    if (error && envelopes && tab === "bid") errorRef.current?.scrollIntoView({ block: "center" });
  }, [error, envelopes, tab]);
  // A refused send re-reads the technical bid, so the envelopes show what stands in the way now.
  const reloadBid = bidStore.reload;
  useEffect(() => (envelopes ? watchRefusedSends(window, opp.id, () => void reloadBid()) : undefined), [envelopes, opp.id, reloadBid]);

  const outcomeLabel = closed ? `${opp.outcome}${opp.loss_reason ? ` (${LOSS_REASON_LABEL[opp.loss_reason]})` : ""}` : null;

  // A standard deal's sales extras (0278): the next follow-up from the logged calls, the estimation request, and the margin of the
  // saved lines (internal; only where line cost is shown).
  const costOn = estimatorFeature || rfqFeature;
  const followUp = !tender && calls && !calls.pending ? nextFollowUp(calls.calls, todayKey) : null;
  const savedMargin = !tender && costOn ? marginSummary(initialLines.map((l) => ({ ...l, amount: Number(l.amount) || 0 }))) : null;
  const flash = (msg: string, err?: string) => { if (err) setError(err); else { setError(""); setNotice(msg); } router.refresh(); };

  // Tender deal: the bid decision marker, the bid end date and the guarantee state take the place of probability and owner in the
  // header, on every tab (the owner is on the Overview). The countdown stops once the bid is in or the tender is closed.
  const tenderLive = tender ? tenderIsLive(opp, tender.view) : false;
  const overdue = tender?.calls ? overdueSummary(tender.calls.calls, todayKey) : null;
  const unpricedLines = initialLines.filter((l) => l.is_selected !== false && !l.break_of && !(Number(l.rate) > 0)).length;
  const tenderFacts = tender
    ? [
        {
          label: "Bid decision",
          value: <BidDecisionMarker opportunityId={opp.id} tender={tender.view} approval={approvalNow} onError={setError} onNotice={setNotice} onSaved={() => void reloadApproval()} controlled={{ open: decisionOpen, setOpen: setDecisionOpen }} />,
        },
        {
          label: "Bid end date",
          value: (
            <>
              <ClosingChip closingAt={tender.view.closing_at} nowIso={tender.nowIso} timezone={tender.timezone} closed={!tenderLive} />
              {tender.view.closing_at && <div style={{ fontSize: 11, fontWeight: 400, color: c.hint, marginTop: 3 }}>{fmtDate(tender.view.closing_at)}</div>}
            </>
          ),
        },
        {
          label: "Bid guarantee",
          value: guaranteeRecorded({ bid_bond_amount: tender.view.bid_bond_amount ?? null, bid_bond_expiry: tender.view.bid_bond_expiry ?? null, bond_status: tender.view.bond_status ?? "held" })
            ? <BondChip amount={tender.view.bid_bond_amount ?? null} expiry={tender.view.bid_bond_expiry ?? null} status={tender.view.bond_status ?? "held"} nowIso={tender.nowIso} timezone={tender.timezone} />
            : <span style={{ color: c.hint, fontWeight: 400 }}>None recorded</span>,
        },
      ]
    : null;

  const bondLabel = tender && guaranteeRecorded({ bid_bond_amount: tender.view.bid_bond_amount ?? null, bid_bond_expiry: tender.view.bid_bond_expiry ?? null, bond_status: tender.view.bond_status ?? "held" })
    ? (BOND_STATUS_LABEL[tender.view.bond_status ?? "held"] ?? "recorded") : "none";
  const detailsSummary = tender
    ? `${stageDefNow?.label ?? opp.stage} · ${inr(Number(opp.amount || 0))}${tender.view.closing_at ? ` · bid ends ${fmtDate(tender.view.closing_at)}` : ""} · guarantee ${bondLabel.toLowerCase()}`
    : "";

  const moreItems = [
    { label: "Change estimation request", onSelect: () => setEstimationEdit(true), hidden: !(!tender && estimation?.canSend && estimation.state === "open") },
    { label: "Withdraw estimation request", onSelect: () => { void withdrawEstimation(opp.id).then((err) => flash("Estimation request withdrawn.", err ?? undefined)); }, hidden: !(!tender && estimation?.canCancel) },
    { label: "History", onSelect: () => setHistoryOpen(true), hidden: !tender },
    { label: "Adapt tabs", onSelect: () => setAdaptOpen(true), hidden: !tender?.adapt?.canAdapt },
    { label: "Mark won", onSelect: markWon, hidden: tender ? closed : closed || !canConvert },
    { label: "Mark lost", onSelect: markLost, hidden: closed },
    { label: "Reopen", onSelect: reopen, hidden: !closed },
    { label: "Delete", danger: true, onSelect: () => { void remove(); } },
  ];

  // The stage bar is the way to Won: a closed stage the deal is not in ("Lost" on an open or won deal) is not a step on it.
  const barStages = stages.filter((x) => x.value === opp.stage || !x.is_closed || (!closed && outcomeForStage(stages, x.value) === "won"));

  // ---- Rich tender: the one primary button, the four key facts, the "..." menu and the eight tabs (lib/tender/richHeader.ts) ----
  const jumpTo = (to: { tab: string; filter?: BoqFilter }) => {
    if (to.tab === "boq" && to.filter) { boqAsks.current += 1; setBoqRequest({ filter: to.filter, n: boqAsks.current }); setTab("boq"); }
    else { openTab(to.tab as Tab); if (to.tab === "bid") setBidStart((n) => n + 1); }
  };
  const rp = richTender && stepsNow ? richTenderPrimary({ tenderButton, next: stepsNow.next, unpriced: boqNow.unpriced, bidTab: bidTabLabel(bidSetup) }) : null;
  const richPrimaryNode = !rp ? null : rp.kind === "header"
    ? rp.key === "open_project" && contractProject?.existing
      ? <Button variant="primary" href={ROUTES.contractProject(contractProject.existing.id)} data-guide={rp.guide} style={{ minHeight: 44 }}>{rp.label}</Button>
      : <Button variant="primary" onClick={() => runPrimary(rp.key)} loading={rp.key === "create_project" && pending} data-guide={rp.guide} style={{ minHeight: 44 }}>{rp.label}</Button>
    : <Button variant="primary" onClick={() => jumpTo(rp)} data-guide={rp.guide} style={{ minHeight: 44 }}>{rp.label}</Button>;
  const factOf = (label: string) => tenderFacts?.find((f) => f.label === label)?.value ?? null;
  const issuerAccountId = tender?.view.issuer_account_id ?? null;
  const richClient = richTenderClient({ issuerAccount: issuerAccountId ? tender?.accounts.find((a) => a.id === issuerAccountId) ?? null : null, issuerName: tender?.view.issuer_name ?? null, accountName });
  const valueTip = quotes.length > 0 ? "The total of the latest quote on this tender." : lines.length === 0 && Number(opp.amount) > 0 ? "Your expected value, until the BOQ has priced lines." : "The total of the BOQ lines.";
  const richFacts = tender ? [
    { label: "Bid ends", value: factOf("Bid end date") },
    { label: "Bid decision", value: factOf("Bid decision") },
    { label: "Client", value: richClient.name, href: richClient.accountId ? ROUTES.account(richClient.accountId) : undefined },
    { label: "Value", value: <>{inr(Number(opp.amount || 0))}<InfoTip label="Value">{valueTip}</InfoTip></> },
  ] : [];
  const outcomeIsPrimary = rp?.kind === "header" && rp.key === "record_outcome";
  const richMoreItems = [
    { label: RICH_TENDER_COPY.logActivity, onSelect: () => openTab("activity"), hidden: !(tender?.calls?.canEdit && !tender.calls.pending) },
    { label: RICH_TENDER_COPY.changeStage, onSelect: () => openTab("details"), hidden: !(tender?.boqEdit !== false) },
    { label: RICH_TENDER_COPY.recordOutcome, onSelect: markWon, hidden: closed || outcomeIsPrimary },
    { label: "Adapt tabs", onSelect: () => setAdaptOpen(true), hidden: !tender?.adapt?.canAdapt },
    { label: "Reopen", onSelect: reopen, hidden: !closed },
    { label: "Delete tender", danger: true, onSelect: () => { void remove(); } },
  ];
  const allRichTenderTabs: { id: Tab; label: string; count?: number }[] = tender ? [
    ...(technical ? [{ id: "overview" as Tab, label: RICH_TENDER_COPY.bidPlan }, { id: "breakdown" as Tab, label: "Bid breakdown" }] : []),
    { id: "boq", label: "Bill of quantities", count: boqNow.unpriced },
    ...(tender.costing ? [{ id: "costing" as Tab, label: "Costing" }] : []),
    ...(technical ? [{ id: "technical" as Tab, label: "Technical bid" }] : []),
    ...(tender.bids ? [{ id: "bid" as Tab, label: bidTabLabel(bidSetup), count: tender.bids.versions.length }] : []),
    ...(tender.room ? [{ id: "room" as Tab, label: RICH_TENDER_COPY.roomTitle, count: tab === "room" ? 0 : roomUnread }] : []),
    { id: "competitors", label: "Competitors" },
    { id: "related", label: RICH_TENDER_COPY.related },
    { id: "activity", label: RICH_TENDER_COPY.activity, count: overdue?.count ?? 0 },
    { id: "details", label: RICH_TENDER_COPY.details },
  ] : [];
  // The kind of bid and the workspace's own "Adapt tabs" choice hide tabs here as on the plain page; the open one always shows.
  const richTenderTabs = shownTabs(allRichTenderTabs.filter((t) => t.id === tab || kindShows(t.id)), tender?.adapt?.hidden ?? [], tab);
  const richTabs = [
    { id: "lines", label: linesDirty ? "Lines •" : "Lines", count: lineCount },
    { id: "quotes", label: "Quotes", count: quotes.length },
    { id: "related", label: "Related" },
    { id: "activity", label: "Activity" },
    { id: "overview", label: "Details" },
  ];

  const factsRow = (
    <RecordFacts
      facts={[
        { label: "Amount", value: <>{inr(Number(opp.amount || 0))}<div style={{ fontSize: 11, fontWeight: 400, color: c.hint }}>{quotes.length > 0 ? "latest quote" : tender && lines.length === 0 && Number(opp.amount) > 0 ? "expected value" : "lines total"}{savedMargin?.pct != null ? <> · <span data-guide="deal.margin" style={{ color: savedMargin.pct < 0 ? "var(--err-ink)" : c.muted, fontWeight: 600 }}>margin {savedMargin.pct}%</span></> : null}</div></> },
        {
          label: "Stage",
          value: (
            <Select value={opp.stage} onChange={(e) => changeStage(e.target.value)} disabled={pending} aria-label="Stage" style={{ borderColor: stageDefNow?.color ?? undefined }}>
              {stages.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          ),
        },
        ...(tenderFacts ?? [
          { label: "Probability", value: <>{opp.probability ?? 0}%</> },
          { label: "Owner", value: <>{memberName(opp.owner_id)}<div style={{ fontSize: 11, fontWeight: 400, color: c.hint }}>{daysBetween(opp.stage_since, todayKey)}d in {stageDefNow?.label ?? opp.stage}</div></> },
          ...(followUp ? [{
            label: "Next follow-up",
            value: (
              <span data-guide="deal.next_follow_up" style={{ display: "inline-flex", flexWrap: "wrap", gap: 6, alignItems: "baseline" }}>
                {followUp.due && <span style={{ fontSize: 11.5, fontWeight: 600, padding: "1px 8px", borderRadius: 999, color: followUp.late ? "var(--redink)" : "var(--amberink)", background: followUp.late ? "var(--redbg)" : "var(--amberbg)" }}>{followUp.late ? `Overdue ${daysBetween(followUp.due, todayKey)}d` : followUp.today ? "Today" : fmtDate(followUp.due)}</span>}
                <span style={{ wordBreak: "break-word" }}>{followUp.text}</span>
              </span>
            ),
          }] : []),
          ...(estimation && estimation.state !== "none" ? [{ label: "Estimation", value: <EstimationFact view={estimation} todayKey={todayKey} /> }] : []),
        ]),
      ]}
    />
  );

  return (
    <div className={tender ? "bpm-tender-page" : undefined}>
      <TabTitle title={opp.title} />
      {/* Back link and header stay at the top while the page scrolls; Save lands in the header's slot (HeaderSave). */}
      {richTender && tender && stepsNow ? (
        <RichRecordHeader
          backHref={`${ROUTES.pipeline}?tab=tenders`} backLabel={RICH_TENDER_COPY.back} title={opp.title} reference={richTenderReference(opp.ref, tender.view.tender_no)}
          statusNode={<><StatusPill label={stageDefNow?.label ?? opp.stage} tone={richTenderTone(opp.stage)} />{tender.watch && <WatchPill href={tender.watch.href} count={tender.watch.count} />}</>}
          fields={richFacts}
          stages={richTenderBar(opp.stage, stageDefNow?.label)}
          primary={richPrimaryNode}
          moreItems={richMoreItems}
          extra={<RichTenderChecks checklist={stepsNow.checklist} />}
          tabs={richTenderTabs} activeTab={tab} onTabChange={(id) => openTab(id as Tab)}
        />
      ) : richDeal ? (
        <RichRecordHeader
          backHref={ROUTES.pipeline} backLabel="Pipeline" title={opp.title} reference={opp.ref}
          statusNode={<><StatusPill label={stageDefNow?.label ?? opp.stage} tone="blue" />{outcomeLabel && outcomeLabel.toLowerCase() !== (stageDefNow?.label ?? "").toLowerCase() && <StatusPill label={outcomeLabel} tone={opp.outcome === "won" ? "green" : "red"} />}</>}
          fields={[
            { label: "Account", value: accountName, href: opp.account_id ? ROUTES.account(opp.account_id) : undefined },
            { label: "Value", value: inr(Number(opp.amount || 0)) },
            { label: "Margin", value: savedMargin?.pct != null ? `${savedMargin.pct.toLocaleString("en-US", { maximumFractionDigits: 1 })}%` : "—" },
            { label: "Close", value: opp.expected_close ? fmtDate(opp.expected_close) : "—" },
          ]}
          stages={{ labels: barStages.map((x) => x.label), current: barStages.findIndex((x) => x.value === opp.stage), allDone: closed && opp.outcome === "won" }}
          primary={primary}
          secondary={<>
            {calls?.canEdit && !calls.pending && <LogCallButton scope="deal" opportunityId={opp.id} onLogged={() => router.refresh()} />}
            {estimation?.canReady && <EstimateReadyButton opportunityId={opp.id} onDone={flash} />}
            {estimation?.canSend && estimation.state !== "open" && <SendToEstimationButton opportunityId={opp.id} view={estimation} members={members} onDone={(m) => flash(m)} />}
            {headerExtra}
          </>}
          moreItems={moreItems}
          extra={externalLine}
          tabs={richTabs} activeTab={tab} onTabChange={(id) => openTab(id as Tab)}
        />
      ) : (
      <div className="bpm-record-head" data-record-head="">
      <div className="bpm-record-back" style={{ marginBottom: 8 }}>
        <Link href={tender ? `${ROUTES.pipeline}?tab=tenders` : ROUTES.pipeline} className="bpm-backlink" data-guide="record.back" aria-label="Back to Pipeline">
          ←<span className="bpm-backlink-label"> Pipeline</span>
        </Link>
      </div>
      <PageHeader
        title={opp.title}
        subtitle={[opp.ref, accountName, opp.expected_close ? `${tender ? "bid ends" : "close by"} ${fmtDate(opp.expected_close)}` : null].filter(Boolean).join(" · ")}
        badge={
          <>
            <StatusPill label={stageDefNow?.label ?? opp.stage} tone="blue" />
            {outcomeLabel && <StatusPill label={outcomeLabel} tone={opp.outcome === "won" ? "green" : "red"} />}
            {tender?.watch && <WatchPill href={tender.watch.href} count={tender.watch.count} />}
          </>
        }
        action={
          <>
            {!tender && calls?.canEdit && !calls.pending && <LogCallButton scope="deal" opportunityId={opp.id} onLogged={() => router.refresh()} />}
            {!tender && estimation?.canReady && <EstimateReadyButton opportunityId={opp.id} onDone={flash} />}
            {!tender && estimation?.canSend && estimation.state !== "open" && <SendToEstimationButton opportunityId={opp.id} view={estimation} members={members} onDone={(m) => flash(m)} />}
            {headerExtra}
            {tender ? null : primary}
            <MoreMenu items={moreItems} />
          </>
        }
      />
      </div>
      )}

      {tender && stepsNow && !richTender && (
        <>
          <TenderStepper
            steps={stepsNow.steps} current={stepsNow.current} next={stepsNow.next} checklist={stepsNow.checklist} primaryButton={primary}
            onJump={(to) => { if (to.tab === "boq" && to.filter) { boqAsks.current += 1; setBoqRequest({ filter: to.filter, n: boqAsks.current }); setTab("boq"); } else { openTab(to.tab as Tab); if (to.tab === "bid") setBidStart((n) => n + 1); } }}
          />
          <div style={{ marginBottom: 14 }}>
            <SettingsSection id="tender.header_facts" title="Details" info={TENDER_TIPS.details} summary={detailsSummary} defaultOpen={false} defaultOpenNarrow={false}>{factsRow}</SettingsSection>
          </div>
        </>
      )}
      {!tender && !richDeal && factsRow}

      {richDeal || richTender ? null : externalLine}
      {richDeal && tab === "overview" && factsRow}

      {error && <div ref={errorRef} role="alert" style={{ background: "var(--err-bg)", border: "1px solid var(--err-line)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--err-ink)", marginBottom: 10 }}>{error}</div>}
      {notice && <div role="status" style={{ background: "var(--tealbg)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--tealink)", marginBottom: 10 }}>{notice}</div>}

      {adaptOpen && tender?.adapt?.canAdapt && <AdaptTabsPanel object="tender_tabs" tabs={tabs} hidden={tender.adapt.hidden} onClose={() => setAdaptOpen(false)} />}

      {!richDeal && !richTender && (
        <div ref={tabsRef} style={{ marginBottom: 14 }}>
          <Tabs tabs={tender ? shownTabs(tabs, tender.adapt?.hidden ?? [], tab) : tabs} value={tab} onChange={(id) => openTab(id as Tab)} />
        </div>
      )}
      {tab === "room" && tender?.room && (
        tender.room.pending ? (
          <div role="alert" data-guide="room.pending_migration" style={{ fontSize: 13, color: "var(--amberink)" }}>The Deal Room needs a database update (migration 0222). Ask your administrator to apply it.</div>
        ) : narrow ? (
          <Card padding={18}>
            <div data-guide="room.open_full" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 13, color: c.muted }}>{roomUnread > 0 ? `${roomUnread} unread` : "Nothing unread"}</div>
              <Button href={`${ROUTES.pipelineDetail(opp.id)}/room`} variant="primary" style={{ minHeight: 44 }}>Open the room</Button>
            </div>
          </Card>
        ) : (
          <DealRoom
            opportunityId={opp.id} currentUserId={currentUserId} isAdmin={tender.room.isAdmin}
            onSeen={() => setRoomUnread(0)}
            headerExtra={tender.calls?.canEdit && !tender.calls.pending ? <LogCallButton opportunityId={opp.id} onLogged={() => router.refresh()} /> : undefined}
          />
        )
      )}
      {tab === "competitors" && tender && <CompetitorsTab opportunityId={opp.id} canEdit={tender.boqEdit !== false} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()} />}
      {tab === "boq" && tender && <BoqTab opportunityId={opp.id} canEdit={tender.boqEdit !== false} onError={setError} onNotice={setNotice} onLinesChanged={() => router.refresh()} onFacts={setBoqFacts} onOpenCosting={tender.costing ? () => openTab("costing") : undefined} dealLines={initialLines} dealLinesVersion={linesVersion} filterRequest={boqRequest} initialOpenRow={initialOpenRow} />}
      {tab === "costing" && tender?.costing && <CostingTab opportunityId={opp.id} canEdit={tender.costing.canEdit} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()} onOpenBoq={(filter) => { boqAsks.current += 1; setBoqRequest(filter ? { filter, n: boqAsks.current } : undefined); setTab("boq"); }} />}
      {tab === "overview" && tender && technical && (
        <BidOverview
          opportunityId={opp.id} store={bidStore} pending={technical.pending} availableTabs={possibleTabs} today={todayKey}
          closingDay={tender.view.closing_at ? new Date(tender.view.closing_at).toLocaleDateString("en-CA", { timeZone: tender.timezone }) : null}
          closing={{ at: tender.view.closing_at, timezone: tender.timezone, addenda: tender.view.addenda_count, live: tenderLive }}
          onGo={goBid} onSaved={() => router.refresh()}
        />
      )}
      {tab === "breakdown" && tender && technical && (
        <BreakdownTab opportunityId={opp.id} store={bidStore} pending={technical.pending} today={todayKey} mayAllowAi={technical.isAdmin || opp.owner_id === currentUserId} focus={bidFocus} onNotice={setNotice}
          closing={{ at: tender.view.closing_at, timezone: tender.timezone, addenda: tender.view.addenda_count, live: tenderLive }} onSaved={() => router.refresh()} />
      )}
      {tab === "technical" && tender && technical && (
        <TechnicalBidTab opportunityId={opp.id} store={bidStore} pending={technical.pending} currentUserId={currentUserId} today={todayKey} focus={bidFocus} />
      )}
      {tab === "bid" && tender && technical && (
        <SubmissionPanel
          opportunityId={opp.id} store={bidStore} pending={technical.pending} mayOverride={technical.isAdmin || opp.owner_id === currentUserId} today={todayKey} onGo={goBid}
          commercial={{
            hasBoq: boqNow.hasBoq, lines: boqNow.lines, unpriced: boqNow.unpriced, approvedGo: approvalNow ? approvalNow.standing?.decision === "go" : null,
            guarantee: {
              recorded: guaranteeRecorded({ bid_bond_amount: tender.view.bid_bond_amount ?? null, bid_bond_expiry: tender.view.bid_bond_expiry ?? null, bond_status: tender.view.bond_status ?? "held" }),
              submitted: tender.view.bond_status === "submitted" || tender.view.bond_status === "released",
            },
          }}
        />
      )}

      {tab === "overview" && tender && !richTender && (
        <TenderOverview
          opportunityId={opp.id} tender={tender.view} approval={approvalNow} accounts={tender.accounts} members={members} contacts={contacts}
          currentUserId={currentUserId} nowIso={tender.nowIso} timezone={tender.timezone} finished={!tenderLive} sourceEmail={sourceEmail}
          deal={{ ref: opp.ref ?? null, title: opp.title, description: opp.description ?? "", contact_id: opp.contact_id ?? "", owner_id: opp.owner_id ?? "", source: opp.source ?? "direct", team: (opp.team ?? []) as { user_id: string; role: string }[], created_at: opp.created_at, closed_at: opp.closed_at ?? null }}
          outcome={tender.outcome ?? null} overdue={overdue} onOpenHistory={() => setHistoryOpen(true)} fmt={inr} unpricedLines={technicalSteps?.ask === "technical" ? 0 : unpricedLines} noBoq={technicalSteps?.ask === "technical"} canEdit={tender.boqEdit !== false}
          onError={setError} onNotice={setNotice}
        />
      )}

      {tab === "overview" && !tender && (
        <Card padding={18}>
          <div className="fg2">
            <Field label="Title" style={{ gridColumn: "1 / -1" }}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
            <Field label="Contact">
              <Select value={form.contact_id} onChange={(e) => setForm({ ...form, contact_id: e.target.value })}>
                <option value="">— None —</option>{contacts.map((ct) => <option key={ct.id} value={ct.id}>{ct.name}</option>)}
              </Select>
            </Field>
            <Field label="Expected close"><Input type="date" value={form.expected_close} onChange={(e) => setForm({ ...form, expected_close: e.target.value })} /></Field>
            <Field label="Owner">
              <Select value={form.owner_id} onChange={(e) => setForm({ ...form, owner_id: e.target.value })}>
                <option value="">— Unassigned —</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id.slice(0, 8)}</option>)}
              </Select>
            </Field>
            <Field label="Source">
              <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                {OPPORTUNITY_SOURCES.map((s) => <option key={s} value={s}>{OPPORTUNITY_SOURCE_LABEL[s]}</option>)}
              </Select>
            </Field>
            <Field label="Competitor"><Input value={form.competitor} onChange={(e) => setForm({ ...form, competitor: e.target.value })} /></Field>
            <Field label="Probability override %"><Input type="number" min="0" max="100" value={form.probability_override} onChange={(e) => setForm({ ...form, probability_override: e.target.value })} placeholder={`${stageDefNow?.probability_hint ?? 0} from the stage`} /></Field>
            <Field label="Why the override" style={{ gridColumn: "1 / -1" }}><Input value={form.probability_override_reason} onChange={(e) => setForm({ ...form, probability_override_reason: e.target.value })} placeholder="Only needed when you override" /></Field>
            <Field label="Description" style={{ gridColumn: "1 / -1" }}><Textarea style={{ minHeight: 70 }} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          </div>
          <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 5 }}>Team</div>
            {form.team.map((t, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                <Select style={{ flex: "1 1 180px", width: "auto" }} aria-label="Team member" value={t.user_id} onChange={(e) => setForm({ ...form, team: form.team.map((x, j) => (j === i ? { ...x, user_id: e.target.value } : x)) })}>
                  {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id.slice(0, 8)}</option>)}
                </Select>
                <Select style={{ flex: "0 1 180px", width: "auto" }} aria-label="Team role" value={t.role} onChange={(e) => setForm({ ...form, team: form.team.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })}>
                  {TEAM_ROLES.map((r) => <option key={r} value={r}>{TEAM_ROLE_LABEL[r as TeamRole]}</option>)}
                </Select>
                <Button variant="quiet" iconOnly aria-label="Remove team member" onClick={() => setForm({ ...form, team: form.team.filter((_, j) => j !== i) })}>×</Button>
              </div>
            ))}
            <Button variant="quiet" size="sm" onClick={() => setForm({ ...form, team: [...form.team, { user_id: members.find((m) => !form.team.some((t) => t.user_id === m.user_id))?.user_id ?? currentUserId, role: "sales" }] })}>+ Add someone</Button>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 16, alignItems: "center", flexWrap: "wrap" }}>
            <Button variant="primary" onClick={saveHeader} loading={pending}>{pending ? "Saving…" : "Save"}</Button>
            <span style={{ fontSize: 11, color: c.hint }}>Created {fmtDate(opp.created_at)}{opp.closed_at ? ` · closed ${fmtDate(opp.closed_at)}` : ""}</span>
          </div>
        </Card>
      )}

      {tab === "lines" && !tender && (
        <Card padding={16}>
          {serverMoved && (
            <div role="alert" data-guide="lines.stale" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, background: "var(--amberbg)", borderRadius: 8, padding: "8px 12px", marginBottom: 12, fontSize: 12.5, color: "var(--amberink)" }}>
              <span style={{ flex: "1 1 220px" }}>The BOQ changed these lines after you opened them. Your edits cannot be saved over them.</span>
              <Button variant="secondary" onClick={adoptServerLines} style={{ minHeight: 44 }} data-guide="lines.stale_reload">Load the current lines</Button>
            </div>
          )}
          <DocumentLinesEditor
            key={editorKey}
            lines={lines} onChange={setLines} products={products} pricingEnabled={pricingEnabled}
            accountId={opp.account_id} accountName={accountName} documentType="opportunity" documentId={opp.id} documentRef={opp.ref ?? undefined} onError={setError}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, borderTop: `1px solid ${c.line}`, paddingTop: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, color: c.muted }}>Lines total <b style={{ color: c.ink }}>{inr(linesTotal)}</b>{quotes.length > 0 ? " · the deal amount follows its latest quote" : ""}</span>
            <span style={{ marginLeft: "auto" }} />
            {linesDirty && <span style={{ fontSize: 11.5, color: "var(--amberink)" }}>Unsaved changes</span>}
            {canConvert && <Button variant="secondary" onClick={convert} disabled={pending}>Convert to Standard Quote</Button>}
            <Button variant="primary" onClick={saveLines} disabled={!linesDirty || serverMoved} loading={pending}>{pending ? "Saving…" : "Save lines"}</Button>
          </div>
        </Card>
      )}

      {tab === "bid" && tender?.bids && (<>
        {richTender && tender.outcome && (
          <div style={{ marginBottom: 12 }}><OutcomeSection opportunityId={opp.id} data={tender.outcome} fmt={inr} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()} /></div>
        )}
        <BidsTab technicalOnly={bidSetup?.ask === "technical"} opportunityId={opp.id} data={{ ...tender.bids, working_total: linesTotal }} stage={opp.stage} outcome={opp.outcome} fmt={inr} fmtRate={rate2} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()}
          onOpenInteractions={tender.interactions ? () => openTab("interactions") : undefined}
          quotes={quotes} canMakeQuote={standardQuotesEnabled && tender.boqEdit !== false} startSignal={bidStart}
          checks={{
            priceValidityDays: priceValidityDays ?? 180, unpricedFromLines: bidSetup?.ask === "technical" ? 0 : unpricedLines,
            approvedGo: approvalNow ? approvalNow.standing?.decision === "go" : null,
            guarantee: { amount: tender.view.bid_bond_amount ?? null, expiry: tender.view.bid_bond_expiry ?? null, status: tender.view.bond_status ?? "held" },
          }} />
        {richTender && (
          <div style={{ marginTop: 12 }}>
            <RichBidGuarantee opportunityId={opp.id} tender={tender.view} canEdit={tender.boqEdit !== false} nowIso={tender.nowIso} timezone={tender.timezone} onError={setError} onNotice={setNotice} />
          </div>
        )}
      </>)}

      {tab === "details" && richTender && tender && (
        <RichTenderDetails
          opportunityId={opp.id} tender={tender.view} accounts={tender.accounts} members={members} contacts={contacts} currentUserId={currentUserId} canEdit={tender.boqEdit !== false}
          deal={{ title: opp.title, description: opp.description ?? "", contact_id: opp.contact_id ?? "", owner_id: opp.owner_id ?? "", source: opp.source ?? "direct", team: (opp.team ?? []) as { user_id: string; role: string }[], created_at: opp.created_at, closed_at: opp.closed_at ?? null }}
          status={factsRow} onError={setError} onNotice={setNotice}
        />
      )}
      {tab === "related" && richTender && <div className="rich-tender-stack">{related}</div>}
      {tab === "activity" && richTender && tender && (
        <div className="rich-tender-stack" data-guide="tender.activity">
          {tender.interactions && (
            <RichSection id="tender.act.emails" title={RICH_TENDER_COPY.emails} defaultOpen>
              <InteractionsTab opportunityId={opp.id} canEdit={tender.interactions.canEdit} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()} />
            </RichSection>
          )}
          {tender.calls && <CallsPanel opportunityId={opp.id} data={tender.calls} todayKey={todayKey} onChanged={() => router.refresh()} />}
          <RichSection id="tender.act.changes" title="Changes" info={TENDER_TIPS.history} defaultOpen>{activity}</RichSection>
        </div>
      )}

      {tab === "interactions" && tender?.interactions && (
        <InteractionsTab opportunityId={opp.id} canEdit={tender.interactions.canEdit} onError={setError} onNotice={setNotice} onChanged={() => router.refresh()} />
      )}

      {tab === "quotes" && !tender && (
        <Card padding={16}>
          {quotes.length === 0 ? (
            <div style={{ fontSize: 12.5, color: c.hint, padding: "8px 0" }}>No quote yet. Convert the deal to a Standard Quote, or link one from the quote&apos;s own page.</div>
          ) : (
            <div style={{ border: `1px solid ${c.line}`, borderRadius: 8, overflow: "hidden" }}>
              {quotes.map((q, i) => (
                <div key={q.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", borderBottom: `1px solid ${c.line}`, fontSize: 13, flexWrap: "wrap" }}>
                  <Link href={q.object === "standard_quote" ? ROUTES.standardQuote(q.id) : ROUTES.quotation(q.id)} style={{ color: c.accent, fontWeight: 600, textDecoration: "none" }}>{q.ref}</Link>
                  <span style={{ fontSize: 11.5, color: c.hint }}>{q.object === "standard_quote" ? "Standard Quote" : "Quotation"} · {fmtDate(q.created_at)}{i === 0 ? " · latest" : ""}</span>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: c.muted, textTransform: "capitalize" }}>{q.status}</span>
                  <span style={{ marginLeft: "auto", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{inr(q.subtotal)}</span>
                </div>
              ))}
            </div>
          )}
          {canConvert && (
            <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Button variant="primary" onClick={convert} loading={pending}>Convert to Standard Quote</Button>
              <span style={{ fontSize: 11.5, color: c.hint }}>Copies the saved lines and re-prices product lines on today&apos;s date.</span>
            </div>
          )}
        </Card>
      )}

      {tab === "related" && !tender && related}
      {tab === "activity" && !tender && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {calls && <CallsPanel scope="deal" opportunityId={opp.id} data={calls} todayKey={todayKey} onChanged={() => router.refresh()} />}
          {activity}
        </div>
      )}
      {estimationEdit && estimation && (
        <SendToEstimationPanel opportunityId={opp.id} view={estimation} members={members} onClose={() => setEstimationEdit(false)} onDone={(m) => { setEstimationEdit(false); flash(m); }} />
      )}

      {tender && historyOpen && !richTender && (
        <SidePanel title="History" label="History" subtitle={<InfoTip label="History">{TENDER_TIPS.history}</InfoTip>} onClose={() => setHistoryOpen(false)}>
          <div data-guide="tender.history" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {tender.calls && <CallsPanel opportunityId={opp.id} data={tender.calls} todayKey={todayKey} onChanged={() => router.refresh()} />}
            {activity}
          </div>
        </SidePanel>
      )}
      {tender && decisionOpen && (
        <BidDecisionPanel opportunityId={opp.id} tender={tender.view} approval={approvalNow} onError={setError} onNotice={setNotice} onSaved={() => void reloadApproval()} onClose={() => setDecisionOpen(false)} />
      )}

      {closing && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }} onClick={() => setClosing(null)}>
          <div style={{ width: 560, maxWidth: "calc(100vw - 32px)" }} onClick={(e) => e.stopPropagation()}>
            <Card padding={18}>
              <div style={{ fontSize: 14, fontWeight: 700, color: c.ink, marginBottom: 10 }}>{richTender ? RICH_TENDER_COPY.closeTitle : "Close this deal as…"}</div>
              <div role="group" aria-label="Outcome" data-guide="deal.close.outcome" style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                {(["won", "lost", "dropped"] as const).map((o) => (
                  <Button key={o} variant={closing.outcome === o ? "primary" : "secondary"} size="sm" aria-pressed={closing.outcome === o} style={{ flex: "1 1 0", minHeight: 44, textTransform: "capitalize" }}
                    onClick={() => setClosing({ ...closing, outcome: o, price: undefined, stage: closedStageFor(o, closing.stage) })}>{richTender ? RICH_OUTCOME_LABEL[o] : o}</Button>
                ))}
              </div>
              {tender && closing.outcome === "won" && (
                <div style={{ marginBottom: 12 }}>
                  <Field label="Awarded value" info={lastBidTotal != null ? "Starts at your last submitted bid total. Change it if the award differs." : "The value the tender was awarded at. You can add it later on the Overview."} guide="tender.close.award_value">
                    <GroupedNumberInput value={closePrice(closing) ?? ""} onChange={(v) => setClosing({ ...closing, price: v })} />
                  </Field>
                </div>
              )}
              {closing.outcome !== "won" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
                  {tender && closing.outcome === "lost" && (
                    <Field label="Won by" required guide="tender.close.won_by">
                      <WhoWonPicker opportunityId={opp.id} value={closing.competitor ?? opp.competitor ?? ""} onChange={(name) => setClosing({ ...closing, competitor: name })} guide="tender.close.competitor" />
                    </Field>
                  )}
                  {tender && closing.outcome === "lost" && (
                    <Field label="Winning price" guide="tender.close.winning_price">
                      <GroupedNumberInput value={closing.price ?? ""} onChange={(v) => setClosing({ ...closing, price: v })} />
                    </Field>
                  )}
                  <Field label="Reason" guide="deal.close.reason">
                    <Select value={closing.loss_reason} onChange={(e) => setClosing({ ...closing, loss_reason: e.target.value })} aria-label="Loss reason" style={{ minHeight: 44 }}>
                      {LOSS_REASONS.map((r) => <option key={r} value={r}>{LOSS_REASON_LABEL[r]}</option>)}
                    </Select>
                  </Field>
                  <Field label="Note" guide="deal.close.note">
                    <Input value={closing.loss_note} onChange={(e) => setClosing({ ...closing, loss_note: e.target.value })} style={{ minHeight: 44 }} />
                  </Field>
                </div>
              )}
              {/* One footer: every button the same width and height (a row on a PC, a single column at 375 px, where 160 px twice no longer fits). */}
              <div data-guide="deal.close.footer" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button variant="secondary" data-guide="deal.close.cancel" style={{ flex: "1 1 160px", minHeight: 44 }} onClick={() => setClosing(null)}>Cancel</Button>
                <Button variant={offerProject ? "secondary" : "primary"} loading={pending} data-guide="tender.close.confirm" style={{ flex: "1 1 160px", minHeight: 44 }} onClick={() => confirmClose(false)}>{closeLabel}</Button>
                {offerProject && (
                  <Button variant="primary" loading={pending} data-guide="tender.close.create_project" style={{ flex: "1 1 160px", minHeight: 44 }} onClick={() => confirmClose(true)}>{richTender ? RICH_TENDER_COPY.saveOutcomeProject : "Mark won and create contract project"}</Button>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

/** An amount that reads with thousands separators until it is edited (1,232,133.00), and is the plain number while it has focus. */
function GroupedNumberInput({ value, onChange }: { value: string; onChange: (plain: string) => void }) {
  const [focused, setFocused] = useState(false);
  const n = Number(value);
  const shown = focused || value.trim() === "" || !Number.isFinite(n) ? value : amountText(n);
  return (
    <Input
      type="text" inputMode="decimal" value={shown} style={{ minHeight: 44 }}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={(e) => { const v = e.target.value.replace(/,/g, ""); if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) onChange(v); }}
    />
  );
}
