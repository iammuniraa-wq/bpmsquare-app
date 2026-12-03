"use client";

import { useEffect, useRef, useState } from "react";
import { AI_DOCK_ASK_EVENT, type DockAskDetail } from "@/lib/analysis/dockAsk";
import { consentReplyOf } from "@/lib/assistant/consentReply";
import { DOCK_CHAT_KEY, mayLink } from "@/lib/assistant/dockChat";
import { usePathname, useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { useIsNextgen3Layer, useTenant, useTenantFeature } from "@/lib/tenant-context";
import ChartRenderer from "@/components/charts/ChartRenderer";
import InfoTip from "@/components/ui/InfoTip";
import { normalizeReport, type ReportPayload } from "@/lib/reportView";
import { parsePageContext } from "@/lib/assistant/objects";
import { isInternalPath } from "@/lib/assistant/navTargets";
import { ASSISTANT_TIPS, usageTip } from "@/lib/assistant/tips";
import type { Suggestion } from "@/lib/assistant/suggestions";
import type { CardSettled, ConfirmCard } from "@/lib/assistant/cards";
import ConfirmCardView from "@/components/assistant/ConfirmCardView";
import { AnalysisConsentRow, CreateDetailsRow, WebConsentRow, WebSources, type CreateDetailsMode, type CreateDetailsState } from "@/components/assistant/WebResearch";
import AnalysisCardView from "@/components/analysis/AnalysisCardView";
import ReportCardView, { ReportConsentRow, ReportProgressRows, type PartState } from "@/components/analysis/ReportCardView";
import type { BriefHistory } from "@/lib/analysis/report/history";
import { postBriefSave } from "@/lib/analysis/report/clientSave";
import { parseBriefLine, splitBriefChunk, STREAM_ENDED_EARLY } from "@/lib/analysis/report/stream";
import { REPORT_PARTS, type ReportPartId } from "@/lib/analysis/report/types";
import type { DockAnalysis } from "@/lib/assistant/analysisTool";
import type { DockCompetitors } from "@/lib/assistant/competitors/types";
import CompetitorCardView from "@/components/assistant/CompetitorCardView";
import type { DockReport, ReportSaveTarget } from "@/lib/assistant/reportTool";
import PriceCardView from "@/components/assistant/PriceCards";
import { priceDigest, type AwardSettled, type PriceCard } from "@/lib/assistant/priceCompare/types";
import type { DockSupplierCheck } from "@/lib/assistant/supplierCheck/tool";
import SupplierCheckPanel from "@/components/suppliers/SupplierCheckPanel";
import { WEB_TAINT_WINDOW, applyChoice, settleOnNewAsk, type ConsentState, type WebAllow, type WebChoice } from "@/lib/assistant/webConsent";
import { Markdown, InlineMarkdown } from "@/components/assistant/Markdown";
import { plainText } from "@/lib/assistant/markdown";
import { DOCK_PANEL_CSS } from "@/components/assistant/dockLayout";
import type { GuideReply } from "@/lib/assistant/guide";
import GuideOverlay, { type GuideTargetState } from "@/components/GuideOverlay";

type Card = { id: string; label: string; href: string };
type WebSource = { title: string; url: string };
type Msg = {
  from: "bot" | "me"; text: string; report?: ReportPayload; cards?: Card[]; guide?: GuideReply;
  /** A create the assistant proposes: the confirm card. */
  confirm?: ConfirmCard;
  /** How the confirm card or the award card on this message ended, once it has. */
  settled?: CardSettled;
  awardSettled?: AwardSettled;
  /** The assistant asked to search the web, or to analyse a company with web research; answered with the chips. */
  consent?: {
    kind: "web_search" | "analyse_company" | "create_research" | "research_report"; query: string; subject?: string; state: ConsentState; token: string;
    /** research_report: the most searches the brief may run, quoted on the chip, and whether it is a first brief or only the missing parts. */
    searches?: number;
    mode?: "brief" | "retry";
    /** create_research: what the chip shows (the search words); `query` is the signed string sent back with the Yes. */
    shown?: string; object?: string;
  };
  web?: WebSource[];
  /** The person gave only a company name: how to fill the details (two chips). */
  clarify?: { object: string; name: string; state: CreateDetailsState };
  /** The card on this message holds values from the web lookup: it counts as web-derived for the assistant's action tools. */
  fromWeb?: boolean;
  /** The answer quoted a tender's technical bid (client documents): no links in it, and it goes back to the server marked `doc`. */
  bidText?: boolean;
  /** A company analysis, drawn as a card from its fields. */
  analysis?: DockAnalysis;
  /** A company report, drawn as a card from its fields. */
  companyReport?: DockReport;
  /** A price comparison, an award to confirm or a price check, drawn from its fields. */
  price?: PriceCard;
  /** A competitor analysis for a tender, drawn as a card from its fields. */
  competitors?: DockCompetitors;
  /** A supplier check, drawn as a card from its fields. */
  supplierCheck?: DockSupplierCheck;
  /** The four research parts of a brief that is running. Never kept: a reload drops it. */
  progress?: { subject: string; parts: Record<ReportPartId, PartState> };
};
/** What an Analyse or Refresh press sends: the company, never record content. */
type AnalyseRequest = { account_id?: string; name?: string; domain?: string; country?: string; refresh?: boolean };
/** What a report Refresh sends: the company, never record content. */
type ReportRequest = AnalyseRequest & { lead_id?: string; retry?: boolean };
type GuideOffer = { id: string; label: string };
type Usage = { percent: number; off: boolean };

// Per-user, per-browser preference -- separate from the tenant-level
// ai_assistant feature flag (Shell only mounts this component when that's
// on). A tenant can offer the assistant while an individual user still
// hides the launcher for themselves, same pattern as bms_nextgen_dark etc.
const ENABLED_KEY = "bms_ai_dock_enabled";
const DOCK_CHAT_MAX = 60;
const DOCK_CHAT_BYTES = 400_000;

// Create-from-paste, on Nova tenants only. This is deliberately NOT the
// chat/ask() path answering with a mutation -- it opens NovaDraft, the
// same human-review-before-create modal the ⌘K palette uses.
const CREATE_MODES: { mode: string; label: string; featureKey: "accounts" | "contacts" | "quotations" | "products" }[] = [
  { mode: "accounts", label: "New account", featureKey: "accounts" },
  { mode: "contacts", label: "New contact", featureKey: "contacts" },
  { mode: "quotes", label: "New quote", featureKey: "quotations" },
  { mode: "products", label: "New product", featureKey: "products" },
];

/**
 * Assistant dock -- a persistent bottom-right launcher that expands into a chat panel (full screen under 900 px).
 *
 * It knows where the person is: the current route goes with every ask and every open, and the server (never this
 * component) loads the record behind it through the caller's own permissions. The panel shows labels, values and
 * buttons only; the three explanations that earn an "i" sit behind it (bpmsquarecore.md 6b, texts in
 * assistant/tips.ts), and the assistant's text is read as markdown before it is shown (assistant/Markdown.tsx).
 *
 * Three things in the panel: the context fact ("On SQ-2026-0012 · Al-Otaibi Contracting"), the suggestions strip
 * (rules, not AI; each chip opens a screen or asks a prepared question), and the chat. Answers can carry buttons
 * that open a screen or a record, and an inline chart (ChartRenderer, same engine as Talk to data). Nothing here
 * changes data except a confirm card's own button (ConfirmCardView, flag ai_assistant_actions). On Nova tenants the empty state also offers "draft from a paste", reusing NovaDraft.
 */
export default function AIDock({ liftForTabBar = false }: {
  /** Set on mobile where MobileTabBar (Nova only) is fixed to the same bottom
   *  edge -- without it the launcher sits on top of the tabs. */
  liftForTabBar?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  // The conversation survives closing the panel, moving between screens and reloads, until the person starts a new chat
  // or signs out. Kept per workspace in this browser only.
  const tenantId = useTenant()?.id ?? "x";
  const chatKey = `${DOCK_CHAT_KEY}${tenantId}`;
  const [hydrated, setHydrated] = useState(false);
  const [capabilities, setCapabilities] = useState<string[] | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [context, setContext] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [searching, setSearching] = useState(false);
  const [guides, setGuides] = useState<GuideOffer[]>([]);
  const [canAnalyse, setCanAnalyse] = useState(false);
  // Guide mode: the steps being followed, the one the person is on, and where its control stands on the page.
  const [guide, setGuide] = useState<{ reply: GuideReply; i: number } | null>(null);
  const [target, setTarget] = useState<GuideTargetState>("none");
  const [narrow, setNarrow] = useState(false);
  // Under 900 px the panel is full screen and would hide the control: in guide mode it gives way to a bottom bar.
  const [chatShown, setChatShown] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nova = useIsNextgen3Layer();
  const hasAccounts = useTenantFeature("accounts");
  const hasContacts = useTenantFeature("contacts");
  const hasQuotations = useTenantFeature("quotations");
  const hasProducts = useTenantFeature("products");
  const featureByKey: Record<string, boolean> = { accounts: hasAccounts, contacts: hasContacts, quotations: hasQuotations, products: hasProducts };
  const createChips = nova ? CREATE_MODES.filter((m) => featureByKey[m.featureKey]) : [];

  function openDraft(mode: string) {
    window.dispatchEvent(new CustomEvent("nova:open-draft", { detail: { mode } }));
  }

  useEffect(() => {
    try {
      setEnabled(localStorage.getItem(ENABLED_KEY) !== "0");
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(chatKey);
      const saved = raw ? JSON.parse(raw) : null;
      if (Array.isArray(saved)) setMessages(saved.filter((m) => m && (m.from === "me" || m.from === "bot") && typeof m.text === "string").slice(-DOCK_CHAT_MAX));
    } catch { /* ignore: a blank chat is the fallback */ }
    setHydrated(true);
  }, [chatKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (messages.length === 0) { localStorage.removeItem(chatKey); return; }
      let keep = messages.filter((m) => !m.progress).slice(-DOCK_CHAT_MAX);
      let json = JSON.stringify(keep);
      while (json.length > DOCK_CHAT_BYTES && keep.length > 2) { keep = keep.slice(2); json = JSON.stringify(keep); }
      localStorage.setItem(chatKey, json);
    } catch { /* storage full or blocked: the chat still works for this visit */ }
  }, [messages, hydrated, chatKey]);

  function newChat() {
    setMessages([]);
    setDraft("");
    setGuide(null);
    try { localStorage.removeItem(chatKey); } catch { /* ignore */ }
  }

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 899px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // A guide belongs to the screen it was written for.
  useEffect(() => { setGuide(null); setChatShown(true); }, [pathname]);
  // A screen (Account 360 card, the Analyse buttons) asks the slider to run a prepared question as if the person typed it.
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    const onAsk = (e: Event) => {
      const d = (e as CustomEvent<DockAskDetail>).detail;
      if (!d || typeof d.question !== "string" || !d.question.trim()) return;
      setOpen(true);
      setTimeout(() => { void askRef.current(d.question, undefined, undefined, undefined, d.report); }, 60);
    };
    window.addEventListener(AI_DOCK_ASK_EVENT, onAsk);
    return () => window.removeEventListener(AI_DOCK_ASK_EVENT, onAsk);
  }, []);

  function startGuide(reply: GuideReply) {
    setGuide({ reply, i: 0 });
    setTarget("none");
    if (narrow) setChatShown(false);
  }
  function stopGuide() { setGuide(null); setTarget("none"); setChatShown(true); }
  const stepCount = guide?.reply.steps.length ?? 0;
  function nextStep() {
    setGuide((g) => (g ? { ...g, i: g.i + 1 } : g));
  }
  useEffect(() => { if (guide && guide.i >= stepCount) stopGuide(); }, [guide, stepCount]);
  function backStep() { setGuide((g) => (g && g.i > 0 ? { ...g, i: g.i - 1 } : g)); }

  function closePanel() {
    if (narrow && guide) { setChatShown(false); return; }
    setGuide(null);
    setOpen(false);
  }

  function toggleEnabled() {
    setEnabled((v) => {
      const next = !v;
      try { localStorage.setItem(ENABLED_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      if (!next) { setOpen(false); setGuide(null); }
      return next;
    });
  }

  // Fetched when the panel opens and again when the person moves to another screen -- not on mount: this dock
  // renders on every page and most sessions never open it. The server resolves the route to a record itself.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch(`/api/ai/ask?route=${encodeURIComponent(pathname ?? "")}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        setCapabilities(j?.capabilities ?? []);
        setSuggestions(Array.isArray(j?.suggestions) ? j.suggestions : []);
        setGuides(Array.isArray(j?.guides) ? j.guides : []);
        setCanAnalyse(j?.analysis === true);
        setContext(j?.context?.label ?? null);
        if (j?.usage) setUsage(j.usage);
      })
      .catch(() => { if (alive) setCapabilities((prev) => prev ?? []); });
    return () => { alive = false; };
  }, [open, pathname]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  /** Keeps what a card's press did on its message, so it survives the panel closing and a reload. */
  function keepOnMessage(at: number, patch: (m: Msg) => Partial<Msg>) {
    setMessages((prev) => prev.map((x, k) => (k === at ? { ...x, ...patch(x) } : x)));
  }

  function go(href: string) {
    if (!isInternalPath(href)) return;
    router.push(href);
    // Full-screen on a phone: leave it, or the page that was asked for stays hidden behind the chat.
    if (typeof window !== "undefined" && window.innerWidth < 900) setOpen(false);
  }

  // Yes / No on a web-search proposal. Yes sends the same question again, with the chip's signed token for that one
  // search; No sends nothing.
  function answerConsent(index: number, choice: WebChoice) {
    const m = messages[index];
    if (!m?.consent || m.consent.state !== "pending" || busy) return;
    const out = applyChoice(choice);
    setMessages((prev) => prev.map((x, k) => (k === index && x.consent ? { ...x, consent: { ...x.consent, state: out.state } } : x)));
    const base = messages.slice(0, index);
    // The question this answers is the person's last message before the chip; for a lookup it sits behind the two-chip question.
    const asked = [...base].reverse().find((x) => x.from === "me");
    if (!asked) return;
    if (out.allow && m.consent.kind === "research_report") void runBrief(base, asked.text, m.consent.subject ?? "this company", m.consent.query, m.consent.token);
    else if (out.allow) void ask(asked.text, undefined, { base, allow: out.allow, query: m.consent.query, token: m.consent.token });
    // No to the lookup is not a dead end: the card opens with just the name.
    else if (m.consent.kind === "create_research" && m.consent.object && m.consent.subject) {
      void ask(asked.text, undefined, { base, createFlow: { object: m.consent.object, name: m.consent.subject, mode: "manual" } });
    }
  }

  // The two chips under "how do you want to fill in the details?". Neither is read by a model: each is a request of its own.
  function answerClarify(index: number, mode: CreateDetailsMode) {
    const m = messages[index];
    if (!m?.clarify || m.clarify.state !== "pending" || busy) return;
    const base = messages.slice(0, index);
    const asked = [...base].reverse().find((x) => x.from === "me");
    if (!asked) return;
    setMessages((prev) => prev.map((x, k) => (k === index && x.clarify ? { ...x, clarify: { ...x.clarify, state: mode } } : x)));
    void ask(asked.text, undefined, { base, createFlow: { object: m.clarify.object, name: m.clarify.name, mode } });
  }

  async function ask(
    question: string, guideTask?: string,
    resume?: { base: Msg[]; allow?: WebAllow; query?: string; token?: string; createFlow?: { object: string; name: string; mode: CreateDetailsMode } },
    analyse?: AnalyseRequest,
    report?: ReportRequest,
  ) {
    const text = question.trim();
    if (!text || busy) return;
    // "ok" / "no" typed under a pending Yes / No question presses that chip.
    if (!resume) {
      const typed = consentReplyOf(text);
      const at = typed ? messages.map((m) => m.consent?.state === "pending").lastIndexOf(true) : -1;
      if (typed && at >= 0) {
        setDraft("");
        void answerConsent(at, typed);
        return;
      }
    }
    // History travels with the question so follow-ups keep their context --
    // text only; the server treats it as conversation, never as a query. An analysis goes as its sentence plus a compact
    // digest of the card, flagged like any web answer so the tools that act stay off for the follow-up window.
    const history = (resume ? resume.base : [...messages, { from: "me" as const, text }])
      .slice(-12)
      .map((m) => ({
        role: m.from === "me" ? "user" : "assistant",
        text: m.price ? `${m.text}
${priceDigest(m.price)}` : m.competitors ? `${m.text}
${m.competitors.digest}` : m.analysis ? `${m.text}
${m.analysis.digest}` : m.companyReport ? `${m.text}
${m.companyReport.digest}` : m.text,
        ...(m.from === "bot" && (m.web || m.analysis?.webDerived || m.companyReport || m.fromWeb) ? { web: true } : {}),
        ...(m.from === "bot" && m.bidText ? { doc: true } : {}),
      }));
    if (!resume) {
      setMessages((prev) => [
        ...prev.map((m) => ({
          ...m,
          ...(m.consent ? { consent: { ...m.consent, state: settleOnNewAsk(m.consent.state) } } : {}),
          ...(m.clarify?.state === "pending" ? { clarify: { ...m.clarify, state: "skipped" as const } } : {}),
        })),
        { from: "me", text },
      ]);
    }
    setDraft("");
    setBusy(true);
    setSearching(!!resume?.allow);
    try {
      // The page goes as ids only: the route, and the object type and record id read from it. Never record content.
      const page = parsePageContext(pathname);
      const res = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: text, history, route: pathname,
          objectType: page?.objectType ?? null, recordId: page?.recordId ?? null,
          allow_web: resume?.allow,
          consent_query: resume?.query,
          consent_token: resume?.token,
          create_flow: resume?.createFlow,
          guideTask: guideTask ?? undefined,
          analyse,
          report,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        if (json.usage) setUsage(json.usage);
        const cards: Card[] | undefined = Array.isArray(json.cards) ? json.cards : undefined;
        const kind = json.consent?.kind === "web_search" || json.consent?.kind === "analyse_company" || json.consent?.kind === "create_research" || json.consent?.kind === "research_report"
          ? (json.consent.kind as "web_search" | "analyse_company" | "create_research" | "research_report") : null;
        const consent = kind && typeof json.consent.query === "string" && typeof json.consent.token === "string"
          ? {
              kind, query: json.consent.query as string, subject: typeof json.consent.subject === "string" ? (json.consent.subject as string) : undefined,
              state: "pending" as const, token: json.consent.token as string,
              shown: typeof json.consent.shown === "string" ? (json.consent.shown as string) : undefined,
              object: typeof json.consent.object === "string" ? (json.consent.object as string) : undefined,
              searches: typeof json.consent.searches === "number" ? (json.consent.searches as number) : undefined,
              mode: json.consent.mode === "retry" ? ("retry" as const) : json.consent.mode === "brief" ? ("brief" as const) : undefined,
            } : undefined;
        const clarify = json.clarify?.kind === "create_details" && typeof json.clarify.object === "string" && typeof json.clarify.name === "string"
          ? { object: json.clarify.object as string, name: json.clarify.name as string, state: "pending" as const } : undefined;
        const analysis: DockAnalysis | undefined = json.analysis?.card && typeof json.analysis.digest === "string" ? json.analysis : undefined;
        const companyReport: DockReport | undefined = json.companyReport?.report && typeof json.companyReport.digest === "string" && Array.isArray(json.companyReport.targets) ? json.companyReport : undefined;
        const price: PriceCard | undefined = (json.price?.kind === "compare" && json.price.comparison) || (json.price?.kind === "award" && Array.isArray(json.price.lines)) || (json.price?.kind === "check" && Array.isArray(json.price.rows)) ? json.price : undefined;
        const competitors: DockCompetitors | undefined = json.competitors?.deal && typeof json.competitors.digest === "string" && Array.isArray(json.competitors.competitors) ? json.competitors : undefined;
        const supplierCheck: DockSupplierCheck | undefined = json.supplierCheck?.result && typeof json.supplierCheck.supplierId === "string" ? json.supplierCheck : undefined;
        const web: WebSource[] | undefined = Array.isArray(json.web?.sources) && json.web.sources.length ? json.web.sources : undefined;
        const reply: GuideReply | undefined = json.guide && Array.isArray(json.guide.steps) ? json.guide : undefined;
        setMessages((prev) => [...prev, { from: "bot", text: json.answer, report: json.report as ReportPayload | undefined, cards, guide: reply, consent, web, analysis, companyReport, price, competitors, supplierCheck, clarify, fromWeb: json.fromWeb === true, bidText: json.bidText === true, confirm: json.card as ConfirmCard | undefined }]);
        if (reply) startGuide(reply);
        if (json.autoFollow && cards?.length === 1) go(cards[0].href);
      } else {
        setMessages((prev) => [...prev, { from: "bot", text: json.error ?? "Something went wrong." }]);
      }
    } catch {
      setMessages((prev) => [...prev, { from: "bot", text: "Could not reach the server." }]);
    } finally {
      setBusy(false);
      setSearching(false);
    }
  }

  function sendMessage() { ask(draft); }

  // Refresh and Analyse are requests of their own: the server answers with the Yes / No chip (or the saved card) and no model runs.
  function refreshAnalysis(a: DockAnalysis) {
    const s = a.subject;
    void ask(`Refresh the analysis of ${s.name}`, undefined, undefined, s.accountId
      ? { account_id: s.accountId, refresh: true }
      : { name: s.name, domain: s.domain ?? undefined, country: s.country ?? undefined, refresh: true });
  }
  // The same for a report: Refresh is a request of its own, and Save posts to the record the person picked.
  function refreshReport(d: DockReport) {
    const s = d.subject;
    void ask(`Refresh the report on ${s.name}`, undefined, undefined, undefined, s.accountId
      ? { account_id: s.accountId, refresh: true }
      : s.leadId ? { lead_id: s.leadId, refresh: true }
      : { name: s.name, domain: s.domain ?? undefined, country: s.country ?? undefined, refresh: true });
  }
  const saveReport = (d: DockReport, t: ReportSaveTarget): Promise<{ ok: boolean; message: string }> => postBriefSave(d.key, t);
  // Retry runs only the parts the saved brief is missing: it is asked first (a chip), like any research.
  function retryReport(d: DockReport) {
    const s = d.subject;
    void ask(`Try the missing parts of the brief on ${s.name}`, undefined, undefined, undefined, s.accountId
      ? { account_id: s.accountId, retry: true }
      : s.leadId ? { lead_id: s.leadId, retry: true }
      : { name: s.name, domain: s.domain ?? undefined, country: s.country ?? undefined, retry: true });
  }

  // The Yes on a brief chip: the four research parts run at the same time, and the route answers one line per change, then the card.
  async function runBrief(base: Msg[], question: string, subject: string, query: string, token: string) {
    if (busy) return;
    const waiting = Object.fromEntries(REPORT_PARTS.map((p) => [p, "waiting"])) as Record<ReportPartId, PartState>;
    const history = base.slice(-12).map((m) => ({
      role: m.from === "me" ? "user" : "assistant",
      text: m.price ? `${m.text}\n${priceDigest(m.price)}` : m.analysis ? `${m.text}\n${m.analysis.digest}` : m.companyReport ? `${m.text}\n${m.companyReport.digest}` : m.text,
      ...(m.from === "bot" && (m.web || m.analysis?.webDerived || m.companyReport || m.fromWeb) ? { web: true } : {}),
      ...(m.from === "bot" && m.bidText ? { doc: true } : {}),
    }));
    setBusy(true);
    setSearching(true);
    setMessages((prev) => [...prev, { from: "bot", text: "", progress: { subject, parts: waiting } }]);
    const finish = (msg: Msg) => setMessages((prev) => [...prev.filter((m) => !m.progress), msg]);
    try {
      const page = parsePageContext(pathname);
      const res = await fetch("/api/ai/report/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, route: pathname, objectType: page?.objectType ?? null, recordId: page?.recordId ?? null, allow_web: "once", consent_query: query, consent_token: token }),
      });
      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        finish({ from: "bot", text: typeof json.error === "string" ? json.error : "Something went wrong." });
        return;
      }
      const reader = res.body.getReader();
      let carry = "";
      let ended = false;
      const onLine = (line: string) => {
        const ev = parseBriefLine(line);
        if (!ev) return;
        if (ev.type === "part") {
          setMessages((prev) => prev.map((m) => (m.progress ? { ...m, progress: { ...m.progress, parts: { ...m.progress.parts, [ev.part]: ev.state } } } : m)));
        } else if (ev.type === "done") {
          ended = true;
          const d = ev.companyReport as DockReport | undefined;
          const companyReport: DockReport | undefined = d?.report && typeof d.digest === "string" && Array.isArray(d.targets) ? d : undefined;
          const c0 = ev.consent as { kind?: string; query?: unknown; token?: unknown; subject?: unknown; searches?: unknown; mode?: unknown } | undefined;
          const consent = c0 && c0.kind === "research_report" && typeof c0.query === "string" && typeof c0.token === "string"
            ? { kind: "research_report" as const, query: c0.query, token: c0.token, subject: typeof c0.subject === "string" ? c0.subject : undefined, state: "pending" as const, searches: typeof c0.searches === "number" ? c0.searches : undefined, mode: c0.mode === "retry" ? ("retry" as const) : ("brief" as const) }
            : undefined;
          finish({ from: "bot", text: ev.answer, companyReport, consent });
          if (companyReport) window.dispatchEvent(new CustomEvent("bpm:brief-updated"));
        } else {
          ended = true;
          finish({ from: "bot", text: ev.message });
        }
      };
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const got = splitBriefChunk(carry, decoder.decode(value, { stream: true }));
        carry = got.rest;
        got.lines.forEach(onLine);
      }
      if (carry.trim()) onLine(carry);
      if (!ended) finish({ from: "bot", text: STREAM_ENDED_EARLY });
    } catch {
      finish({ from: "bot", text: "Could not reach the server." });
    } finally {
      setBusy(false);
      setSearching(false);
    }
  }

  // "Your history with them" is read live for each card drawn and is never kept: not in the chat, not in the brief.
  const [histories, setHistories] = useState<Record<string, BriefHistory | null>>({});
  const askedHistory = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const m of messages) {
      const d = m.companyReport;
      if (!d || d.report.v !== 2 || askedHistory.current.has(d.key)) continue;
      askedHistory.current.add(d.key);
      const q = new URLSearchParams({ include: "history" });
      if (d.subject.accountId) q.set("account_id", d.subject.accountId);
      else if (d.subject.leadId) q.set("lead_id", d.subject.leadId);
      else { q.set("name", d.subject.name); if (d.subject.domain) q.set("domain", d.subject.domain); if (d.subject.country) q.set("country", d.subject.country); }
      fetch(`/api/ai/report/brief?${q.toString()}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
        setHistories((prev) => ({ ...prev, [d.key]: j?.history ?? null }));
      }).catch(() => setHistories((prev) => ({ ...prev, [d.key]: null })));
    }
  }, [messages]);

  const here = parsePageContext(pathname);
  const analyseHere = canAnalyse && here?.objectType === "account" && here.recordId && context ? { id: here.recordId, name: context } : null;

  function runSuggestion(s: Suggestion) {
    if (s.kind === "navigate" && s.target) go(s.target);
    else if (s.kind === "ask" && s.question) ask(s.question);
  }

  // The dock stacks upward from the bottom-right corner. Two rules keep it on
  // screen: every offset clears the safe-area inset (a phone's home indicator,
  // and any browser chrome that eats the bottom edge), and the LAUNCHER owns
  // the bottom anchor whenever it is showing -- the on/off switch sits above
  // it. The switch used to hold the bottom slot with the launcher stacked over
  // it, which put a 22px control hard against the window edge where a short
  // viewport clipped it (owner-reported 2026-09-06).
  const FLOOR = liftForTabBar
    ? "calc(58px + env(safe-area-inset-bottom, 0px))"
    : "env(safe-area-inset-bottom, 0px)";
  const at = (px: number) => `calc(${px}px + ${FLOOR})`;

  const pill = usage && (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
      <span
        style={{
          fontSize: 10.5, fontWeight: 700, borderRadius: 999, padding: "2px 8px", letterSpacing: 0.2, whiteSpace: "nowrap",
          color: usage.percent >= 100 ? "var(--bad, #b42318)" : c.muted, background: "var(--panel2)", border: "1px solid var(--line)",
        }}
      >
        AI usage {usage.percent}%
      </span>
      <InfoTip label="AI usage">{usage.percent >= 100 ? ASSISTANT_TIPS.overBudget : usageTip(usage.percent, usage.off)}</InfoTip>
    </span>
  );

  return (
    <>
      <button
        className="bms-dock-switch"
        data-on={enabled}
        data-dock-open={open}
        onClick={toggleEnabled}
        aria-label={enabled ? "Turn off AI assistant" : "Turn on AI assistant"}
        title={enabled ? "Turn off AI assistant" : "Turn on AI assistant"}
        style={{
          position: "fixed", right: 22, bottom: enabled ? at(86) : at(20), zIndex: 301,
          width: 40, height: 22, borderRadius: 11, cursor: "pointer",
          border: "1px solid var(--line)",
          background: enabled ? "var(--tenant-accent, #1e3a6e)" : "var(--panel2)",
          padding: 2, display: "flex", justifyContent: enabled ? "flex-end" : "flex-start",
          boxShadow: "0 4px 12px rgba(0,0,0,.18)",
        }}
      >
        <span style={{
          width: 16, height: 16, borderRadius: "50%",
          background: enabled ? "#fff" : "var(--muted)",
        }} />
      </button>

      {enabled && (
        <button
          className="bms-dock-orb"
          data-dock-open={open}
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Close assistant" : "Open assistant"}
          style={{
            position: "fixed", right: 22, bottom: at(20), zIndex: 300,
            width: 52, height: 52, borderRadius: "50%", border: "none", cursor: "pointer",
            background: "var(--tenant-accent, #1e3a6e)", color: "#fff",
            display: "flex", alignItems: "center", justifyContent: "center",
            boxShadow: "0 10px 26px rgba(0,0,0,.25)",
          }}
        >
          {!open && (
            <span className="bms-dock-orb-ring" style={{
              position: "absolute", inset: -4, borderRadius: "50%",
              border: "2px solid var(--tenant-accent, #1e3a6e)", opacity: 0.35,
              animation: "vvcrm-pulse-ring 2.2s ease-out infinite",
            }} />
          )}
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2 L14.2 8.8 L21 11 L14.2 13.2 L12 20 L9.8 13.2 L3 11 L9.8 8.8 Z" />
          </svg>
        </button>
      )}

      {enabled && guide && (
        <GuideOverlay step={guide.reply.steps[guide.i] ?? null} onAdvance={nextStep} onStop={stopGuide} onState={setTarget} />
      )}

      {enabled && open && narrow && guide && !chatShown && guide.i < stepCount && (
        <div className="bms-guide-bar" role="region" aria-label="Guide" style={{
          position: "fixed", left: 0, right: 0, bottom: liftForTabBar ? "calc(58px + env(safe-area-inset-bottom, 0px))" : 0, zIndex: 300,
          background: "var(--card-bg, #fff)", borderTop: "1px solid var(--line)", boxShadow: "0 -8px 24px rgba(10,15,25,.2)",
          padding: `10px 12px calc(10px + ${liftForTabBar ? "0px" : "env(safe-area-inset-bottom, 0px)"})`, display: "flex", flexDirection: "column", gap: 8,
        }}>
          <button className="bms-dock-row" onClick={() => setChatShown(true)} style={{ textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", color: c.ink }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.4 }}>Step {guide.i + 1} of {stepCount}</div>
            <div style={{ fontSize: 13, lineHeight: 1.35, marginTop: 2 }}><InlineMarkdown text={guide.reply.steps[guide.i].text} /></div>
            {guide.reply.steps[guide.i].hidden && <div style={{ fontSize: 11.5, color: c.hint, marginTop: 2 }}>{plainText(guide.reply.steps[guide.i].hidden!.reason)}</div>}
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="bms-dock-chip" onClick={stopGuide} style={guideBtn(false)}>Stop</button>
            <span style={{ flex: 1 }} />
            <button className="bms-dock-chip" onClick={backStep} disabled={guide.i === 0} style={guideBtn(false)}>Back</button>
            <button className="bms-dock-chip" onClick={nextStep} style={guideBtn(true)}>{guide.i >= stepCount - 1 ? "Done" : "Next"}</button>
          </div>
        </div>
      )}

      {enabled && open && !(narrow && guide && !chatShown) && (
        // Size, position and the phone sheet live in dockLayout.ts (a stylesheet, so a media query can override them);
        // only the lift under the panel (safe area, tab bar) is known here.
        <div className="bms-dock-panel" style={{ ["--dock-floor" as string]: FLOOR }}>
          <div className="bms-dock-head" style={{ padding: "10px 12px 10px 16px", background: "var(--accentbg)", color: c.accent, fontWeight: 700, fontSize: 13, display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <span className="bms-dock-title" style={{ whiteSpace: "nowrap" }}><span className="bms-dock-glyph" aria-hidden="true">✦</span> Assistant</span>
            <InfoTip label="the assistant">{ASSISTANT_TIPS.header}</InfoTip>
            {/* On a narrow phone a whole chip moves to a second row; no chip's words ever break. */}
            <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
              {pill}
              {messages.length > 0 && (
                <button
                  onClick={newChat}
                  disabled={busy}
                  aria-label="Start a new chat"
                  style={{ background: "transparent", border: `1px solid ${c.line}`, color: c.muted, cursor: "pointer", fontSize: 11, borderRadius: 999, padding: "3px 9px", fontFamily: "inherit", whiteSpace: "nowrap" }}
                >
                  New chat
                </button>
              )}
              {/* Only shown by the Rich phone layout, where the floating on/off switch is folded into the panel. */}
              <button className="bms-dock-off" onClick={toggleEnabled} style={{ display: "none", whiteSpace: "nowrap" }}>Turn off</button>
              <button
                className="bms-dock-close"
                onClick={closePanel}
                aria-label="Close assistant"
                style={{ background: "transparent", border: "none", color: c.muted, cursor: "pointer", fontSize: 18, lineHeight: 1, padding: 4 }}
              >
                ×
              </button>
            </span>
            <span className="bms-dock-sub">Ask a question, or say where to go.</span>
          </div>

          <div ref={scrollRef} className="bms-dock-body" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5, flex: 1, overflowY: "auto", minHeight: 0 }}>
            {messages.length === 0 && (
              <div className="bms-dock-empty" style={{ color: c.hint, fontSize: 13.5, padding: "6px 2px" }}>How can I help you today?</div>
            )}
            {messages.map((m, i) => (
              <div key={i} className="bms-dock-msg" data-from={m.from} style={{ display: "flex", flexDirection: "column", gap: 8, alignSelf: m.from === "me" ? "flex-end" : "stretch", maxWidth: m.from === "me" ? "88%" : undefined }}>
                {!m.progress && <div
                  className="bms-dock-bubble"
                  data-from={m.from}
                  style={{
                    alignSelf: m.from === "me" ? "flex-end" : "flex-start",
                    maxWidth: m.from === "me" ? "100%" : "88%",
                    background: m.from === "me" ? "var(--tenant-accent, #1e3a6e)" : "var(--panel2)",
                    color: m.from === "me" ? "#fff" : c.ink,
                    borderRadius: "var(--card-radius, 10px)",
                    padding: "9px 12px",
                    lineHeight: 1.45,
                    overflowWrap: "break-word",
                  }}
                >
                  {/* The assistant's text is markdown (lists, bold); what the person typed is shown as typed. */}
                  {m.from === "bot" ? <Markdown text={m.text} links={mayLink(messages, i)} /> : <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>}
                </div>}
                {m.cards?.map((card) => (
                  <button
                    key={card.id}
                    className="bms-dock-row"
                    onClick={() => go(card.href)}
                    style={{
                      alignSelf: "flex-start", textAlign: "left", background: "var(--accentbg)", border: "1px solid var(--line)",
                      borderRadius: "var(--card-radius, 10px)", padding: "9px 12px", fontSize: 12, fontWeight: 650,
                      color: c.accent, cursor: "pointer", fontFamily: "inherit",
                    }}
                  >
                    {card.label} →
                  </button>
                ))}
                {m.clarify && <CreateDetailsRow state={m.clarify.state} disabled={busy} onChoice={(mode) => answerClarify(i, mode)} />}
                {m.confirm && (
                  <ConfirmCardView
                    key={m.confirm.id} card={m.confirm} onOpen={go} onAsk={ask} modelLocked={!!m.fromWeb && messages.length - 1 - i < WEB_TAINT_WINDOW}
                    settled={m.settled} onSettled={(settled) => keepOnMessage(i, () => ({ settled }))}
                  />
                )}
                {m.price && (
                  <PriceCardView
                    key={m.price.id} card={m.price} onOpen={go} onAsk={(q) => ask(q)} busy={busy}
                    settled={m.awardSettled} onSettled={(awardSettled) => keepOnMessage(i, () => ({ awardSettled }))}
                  />
                )}
                {m.competitors && <CompetitorCardView data={m.competitors} busy={busy} onOpen={go} onAsk={ask} />}
                {m.analysis && (
                  <AnalysisCardView data={m.analysis} busy={busy} onOpen={go} onRefresh={() => refreshAnalysis(m.analysis!)} onAsk={(q) => ask(q)} />
                )}
                {m.supplierCheck && (
                  <SupplierCheckPanel
                    supplierId={m.supplierCheck.supplierId} seed={m.supplierCheck}
                    onSaved={(result) => keepOnMessage(i, (x) => (x.supplierCheck ? { supplierCheck: { ...x.supplierCheck, result, saveToken: null, saved: true } } : {}))}
                  />
                )}
                {m.progress && <ReportProgressRows parts={m.progress.parts} subject={m.progress.subject} />}
                {m.companyReport && (
                  <ReportCardView
                    data={m.companyReport} busy={busy} history={histories[m.companyReport.key] ?? null} onOpen={go}
                    onRefresh={() => refreshReport(m.companyReport!)} onRetry={() => retryReport(m.companyReport!)} onSave={(t) => saveReport(m.companyReport!, t)}
                  />
                )}
                {m.consent?.kind === "research_report" && (
                  <ReportConsentRow subject={m.consent.subject ?? "this company"} searches={m.consent.searches} mode={m.consent.mode} state={m.consent.state} disabled={busy} onChoice={(choice) => answerConsent(i, choice)} />
                )}
                {m.consent?.kind === "analyse_company" && (
                  <AnalysisConsentRow subject={m.consent.subject ?? "this company"} state={m.consent.state} disabled={busy} onChoice={(choice) => answerConsent(i, choice)} />
                )}
                {(m.consent?.kind === "web_search" || m.consent?.kind === "create_research") && (
                  <WebConsentRow query={m.consent.shown ?? m.consent.query} state={m.consent.state} disabled={busy} onChoice={(choice) => answerConsent(i, choice)} />
                )}
                {m.web && <WebSources sources={m.web} />}
                {m.guide && (
                  <GuideCard
                    reply={m.guide}
                    active={guide?.reply === m.guide}
                    index={guide?.reply === m.guide ? guide.i : 0}
                    target={target}
                    onStart={() => startGuide(m.guide!)}
                    onBack={backStep}
                    onNext={nextStep}
                    onStop={stopGuide}
                  />
                )}
                {m.report && (
                  <div style={{ padding: 12, borderRadius: "var(--card-radius, 10px)", border: `1px solid ${c.line}`, background: "var(--card-bg, #fff)" }}>
                    <ChartRenderer report={normalizeReport(m.report)} />
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className="bms-dock-typing" style={{ alignSelf: "flex-start", color: c.hint }}>
                <span className="bms-dock-typing-text">{searching ? "Searching the web…" : "Looking that up…"}</span>
                <span className="bms-dock-dots" aria-hidden="true"><i /><i /><i /></span>
              </div>
            )}
          </div>
          <div className="bms-dock-input" style={{ padding: "8px 16px 14px", display: "flex", gap: 8, flexShrink: 0, background: "var(--card-bg, #fff)" }}>
            <input
              className="bms-dock-field"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendMessage(); }}
              placeholder="Ask, or say where to go…"
              aria-label="Message the assistant"
              disabled={busy}
              style={{ flex: 1, minWidth: 0, border: "1px solid var(--line)", borderRadius: "var(--card-radius, 10px)", padding: "9px 12px", fontSize: 16, fontFamily: "inherit", outline: "none" }}
            />
            <button
              className="bms-dock-send"
              onClick={sendMessage}
              disabled={busy}
              aria-label="Send"
              style={{ background: "var(--tenant-accent, #1e3a6e)", color: "#fff", border: "none", borderRadius: "var(--card-radius, 10px)", padding: "9px 14px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
            >
              →
            </button>
          </div>
        </div>
      )}

      <style>{`
        .bms-guide-hl {
          outline: 3px solid var(--tenant-accent, #1e3a6e); outline-offset: 3px; border-radius: 6px;
          box-shadow: 0 0 0 8px color-mix(in srgb, var(--tenant-accent, #1e3a6e) 22%, transparent);
          animation: bms-guide-pulse 1.6s ease-in-out infinite;
        }
        @keyframes bms-guide-pulse { 50% { box-shadow: 0 0 0 12px color-mix(in srgb, var(--tenant-accent, #1e3a6e) 10%, transparent); } }
        @media (prefers-reduced-motion: reduce) { .bms-guide-hl { animation: none; } }
        .bms-dock-sub, .bms-dock-dots { display: none; }
        @keyframes vvcrm-pulse-ring {
          0% { transform: scale(.92); opacity: .5; }
          100% { transform: scale(1.35); opacity: 0; }
        }
        ${DOCK_PANEL_CSS}
      `}</style>
    </>
  );
}

const guideBtn = (primary: boolean): React.CSSProperties => ({
  background: primary ? "var(--tenant-accent, #1e3a6e)" : "var(--panel2)", color: primary ? "#fff" : c.ink,
  border: "1px solid var(--line)", borderRadius: "var(--card-radius, 10px)", padding: "8px 16px", fontSize: 12.5, fontWeight: 700,
  cursor: "pointer", fontFamily: "inherit", minHeight: 44, minWidth: 44,
});

/**
 * The numbered steps of a guide. The current step is marked, a step this person cannot take stays in the list greyed
 * with its reason (a blocker is never hidden behind the "i"), and Next also moves by itself when the highlighted
 * control is pressed. Nothing here presses a control of the page.
 */
function GuideCard({ reply, active, index, target, onStart, onBack, onNext, onStop }: {
  reply: GuideReply; active: boolean; index: number; target: GuideTargetState;
  onStart: () => void; onBack: () => void; onNext: () => void; onStop: () => void;
}) {
  const last = reply.steps.length - 1;
  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: "var(--card-radius, 10px)", background: "var(--card-bg, #fff)", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: c.accent }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Guide · {plainText(reply.task)}</span>
      </div>
      <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
        {reply.steps.map((st, n) => {
          const done = active && n < index;
          const current = active && n === index;
          return (
            <li key={n} aria-current={current ? "step" : undefined} style={{ display: "flex", gap: 8, opacity: st.hidden ? 0.6 : 1 }}>
              <span aria-hidden="true" style={{ width: 16, flexShrink: 0, color: current ? c.accent : c.hint, fontWeight: 700 }}>{done ? "✓" : current ? "●" : "○"}</span>
              <span style={{ fontSize: 12.5, lineHeight: 1.4, fontWeight: current ? 650 : 400, color: c.ink }}>
                <InlineMarkdown text={st.text} />
                {st.hidden && <span style={{ display: "block", fontSize: 11.5, color: c.hint }}>Not available: {plainText(st.hidden.reason)}.{st.hidden.alternative ? ` ${plainText(st.hidden.alternative)}` : ""}</span>}
                {current && !st.hidden && st.control && target === "missing" && <span style={{ display: "block", fontSize: 11.5, color: c.hint }}>Not on the screen right now.</span>}
                {current && !st.hidden && st.control && target === "parent" && <span style={{ display: "block", fontSize: 11.5, color: c.hint }}>Open this first; the step then shows.</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        {active ? (
          <>
            <button className="bms-dock-chip" onClick={onStop} style={{ ...guideBtn(false), marginRight: "auto" }}>Stop guide</button>
            <button className="bms-dock-chip" onClick={onBack} disabled={index === 0} style={guideBtn(false)}>Back</button>
            <button className="bms-dock-chip" onClick={onNext} style={guideBtn(true)}>{index >= last ? "Done" : "Next"}</button>
          </>
        ) : (
          <button className="bms-dock-chip" onClick={onStart} style={guideBtn(true)}>Show me</button>
        )}
      </div>
    </div>
  );
}
