import "server-only";
import { ROUTES } from "@/lib/constants";
import { dateKeyIn, tenantTimezone } from "@/lib/tenantClock";
import { loadWorkspace } from "@/lib/tender/technical/server";
import { PENDING_TECHNICAL } from "@/lib/tender/technical/gate";
import { hasTechnical, isComplex, isLate, readiness, scheduleSummary, submissionCheck, suggestOwner } from "@/lib/tender/technical/rules";
import { mayGovern } from "@/lib/tender/technical/shared";
import {
  ACTION_KIND_LABEL, ACTION_STATUS_LABEL, BID_ASK_LABEL, BID_SIZE_LABEL, FILE_STATE_LABEL, REQUIREMENT_STATUS_LABEL,
  type BidAction, type BidFile, type Requirement, type TechnicalWorkspace,
} from "@/lib/tender/technical/types";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { coverage, keyDates, teamLoad } from "@/components/tender/technical/view";
import { cleanArg, openDeal, type BidEnv } from "./open";
import { BID_FILTERS, BID_SECTIONS, type BidFilter, type BidSection } from "./tools";
import { bidData } from "./shared";

// read_technical_bid: everything comes from loadWorkspace on the person's own request, so the assistant sees what the screens show them and
// nothing else. "Late", "uploading documents are not listed" and the names follow the same rules as the tender_* list sources. The internal
// register (its allowance included) exists here only because this is the signed-in app: it never reaches the API, MCP or Talk to data.

export type BidLink = { id: string; label: string; href: string };
export type ReadOutcome = { out: string; link?: BidLink; read: boolean };

const MAX_OUT = 16_000;
const CAPS = [40, 20, 10, 4];

const clip = (v: string | null | undefined, max: number): string | undefined => (v ? (v.length > max ? `${v.slice(0, max - 1)}…` : v) : undefined);

export function parseReadInput(raw: unknown): { deal: string | null; section: BidSection; filter: BidFilter | null; search: string | null } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    deal: cleanArg(r.deal, 40),
    section: BID_SECTIONS.find((s) => s === r.section) ?? "overview",
    filter: BID_FILTERS.find((f) => f === r.filter) ?? null,
    search: cleanArg(r.search, 80)?.toLowerCase() ?? null,
  };
}

type Ctx = { w: TechnicalWorkspace; req: TenderDealRequest; today: string; closingDay: string | null; search: string | null; filter: BidFilter | null };

const nameOf = (w: TechnicalWorkspace, id: string | null) => (id ? w.people.find((p) => p.user_id === id)?.name ?? "former member" : null);
const fileName = (w: TechnicalWorkspace, id: string | null) => (id ? w.files.find((f) => f.id === id)?.name ?? "source file" : undefined);
const matches = (text: string, search: string | null) => !search || text.toLowerCase().includes(search);
const page = <T,>(rows: T[], cap: number) => ({ total: rows.length, shown: Math.min(rows.length, cap), rows: rows.slice(0, cap) });

function requirementRow(c: Ctx, r: Requirement) {
  return {
    id: r.id, title: r.title, status: REQUIREMENT_STATUS_LABEL[r.status], late: isLate(r, c.today), mandatory: r.mandatory, points: r.points,
    owner: nameOf(c.w, r.owner_user_id), department: r.department ?? undefined, due: r.due_date ?? undefined, mine: r.owner_user_id === c.req.userId || undefined,
    source_file: fileName(c.w, r.source_file_id), source_page: r.source_page ?? undefined, source_ref: r.source_ref ?? undefined, answer_note: clip(r.answer_note, 200),
  };
}

const actionLate = (c: Ctx, a: BidAction) => a.status === "open" && !!a.due_date && a.due_date < c.today;

function actionRow(c: Ctx, a: BidAction) {
  return {
    id: a.id, kind: ACTION_KIND_LABEL[a.kind], title: a.title, status: ACTION_STATUS_LABEL[a.status], late: actionLate(c, a) || undefined,
    owner: nameOf(c.w, a.owner_user_id), proposed_owner: a.status === "suggested" ? nameOf(c.w, a.owner_user_id ?? suggestOwner(a.department, c.w.people)) ?? undefined : undefined,
    department: a.department ?? undefined, due: a.due_date ?? undefined, mandatory: a.mandatory || undefined, points: a.points ?? undefined, detail: clip(a.detail, 200),
    source_file: fileName(c.w, a.source_file_id), source_page: a.source_page ?? undefined, quote: clip(a.source_quote, 200),
    quote_not_found_in_text: a.source_quote && !a.source_checked ? true : undefined,
  };
}

const listedFiles = (w: TechnicalWorkspace): BidFile[] => w.files.filter((f) => f.state !== "uploading");

function overview(c: Ctx, cap: number) {
  const { w, today, req } = c;
  const top = Math.min(8, cap);
  const check = submissionCheck(w);
  const score = readiness(w.requirements, today);
  const open = w.actions.filter((a) => a.status === "open" && !a.requirement_id);
  const files = listedFiles(w);
  const mine = w.requirements.filter((r) => r.owner_user_id === req.userId && r.status !== "ready");
  return {
    submission: !check.applies
      ? "The technical bid does not apply: nothing here blocks sending."
      : {
          sending_blocked: check.blocked, overridden: check.overridden || undefined, override_reason: check.overridden ? clip(w.setup?.override_reason, 300) : undefined,
          blockers: check.blockers.map((b) => ({ what: b.title, detail: b.detail })), warnings: check.warnings.map((b) => ({ what: b.title, detail: b.detail })),
        },
    readiness: score,
    my_open_requirements: page(mine.map((r) => requirementRow(c, r)), top),
    late_requirements: page(w.requirements.filter((r) => isLate(r, today)).map((r) => requirementRow(c, r)), top),
    mandatory_not_ready: page(w.requirements.filter((r) => r.mandatory && r.status !== "ready").map((r) => requirementRow(c, r)), top),
    actions: { open: open.length, late: open.filter((a) => actionLate(c, a)).length, mine: open.filter((a) => a.owner_user_id === req.userId).length },
    suggestions_waiting: w.actions.filter((a) => a.status === "suggested").length,
    who_holds_what: teamLoad(w, today).filter((p) => p.open > 0).slice(0, cap).map((p) => ({ name: p.name, department: p.department ?? undefined, open: p.open, late: p.late })),
    documents: {
      ...coverage(files),
      not_read_names: files.filter((f) => f.kind === "client" && f.state === "not_read").slice(0, top).map((f) => f.name),
      unreadable_names: files.filter((f) => f.kind === "client" && f.state === "failed").slice(0, top).map((f) => f.name),
    },
    key_dates: keyDates(w.actions, c.closingDay, "Bid closing").slice(0, top).map((d) => ({ date: d.day, what: d.title, unconfirmed: d.unconfirmed || undefined })),
  };
}

function requirements(c: Ctx, cap: number) {
  const f = c.filter;
  const keep = (r: Requirement) =>
    f === "mine" ? r.owner_user_id === c.req.userId : f === "late" ? isLate(r, c.today) : f === "mandatory_open" ? r.mandatory && r.status !== "ready" : f === "open" ? r.status !== "ready" : true;
  return { requirements: page(c.w.requirements.filter((r) => keep(r) && matches(r.title, c.search)).map((r) => requirementRow(c, r)), cap) };
}

function actions(c: Ctx, cap: number) {
  const f = c.filter;
  const keep = (a: BidAction) =>
    a.status !== "suggested" && a.status !== "dismissed" &&
    (f === "all" ? true : f === "mine" ? a.owner_user_id === c.req.userId && a.status === "open" : f === "late" ? actionLate(c, a) : a.status === "open");
  return { actions: page(c.w.actions.filter((a) => keep(a) && matches(a.title, c.search)).map((a) => actionRow(c, a)), cap) };
}

const suggestions = (c: Ctx, cap: number) => ({ suggestions_waiting: page(c.w.actions.filter((a) => a.status === "suggested" && matches(a.title, c.search)).map((a) => actionRow(c, a)), cap) });

function documents(c: Ctx, cap: number) {
  const rows = listedFiles(c.w)
    .filter((f) => matches(f.name, c.search) && (c.filter === "unread" ? f.state === "not_read" || f.state === "failed" : true))
    .map((f) => ({
      name: f.name, from: f.kind === "client" ? "client" : "our answer", type: f.doc_type ?? undefined, addendum: f.addendum_no ?? undefined, pages: f.pages ?? undefined,
      state: FILE_STATE_LABEL[f.state], note: clip(f.state_note, 160), summary: clip(f.summary, 500),
    }));
  return { totals: coverage(listedFiles(c.w)), documents: page(rows, cap) };
}

const dates = (c: Ctx, cap: number) => ({
  key_dates: page(keyDates(c.w.actions, c.closingDay, "Bid closing").map((d) => ({ date: d.day, what: d.title, passed: d.day < c.today || undefined, unconfirmed: d.unconfirmed || undefined })), cap),
});

function schedule(c: Ctx, cap: number) {
  const s = scheduleSummary(c.w.activities, c.w.setup?.supervision_people ?? 0);
  return {
    summary: { weeks: s.weeks, peak_people: s.peak, peak_weeks: s.peak_weeks.slice(0, 20), man_hours: s.man_hours, percent_of_man_hours_from_costing: s.costing_share, supervision_people: c.w.setup?.supervision_people ?? 0 },
    activities: page(c.w.activities.filter((a) => matches(a.name, c.search)).map((a) => ({ name: a.name, start_week: a.start_week, weeks: a.weeks, people: a.people, man_hours: a.man_hours, equipment: a.equipment ?? undefined })), cap),
  };
}

function register(c: Ctx, cap: number) {
  // The screens show the internal review only on a complex bid with a technical part; so does this.
  if (!hasTechnical(c.w.setup) || !isComplex(c.w.setup)) return { register: "This bid has no internal review (it is for complex bids with a technical part)." };
  const rows = c.w.register
    .filter((e) => matches(e.title, c.search))
    .map((e) => ({
      kind: e.kind, title: e.title, status: e.status, department: e.department ?? undefined, owner: nameOf(c.w, e.owner_user_id) ?? undefined, cover: clip(e.cover, 200),
      likelihood: e.likelihood ?? undefined, impact: e.impact ?? undefined, internal_allowance: e.amount === null ? undefined : `${c.w.currency} ${e.amount}`,
    }));
  return { confidential: "Internal only. Never part of anything sent to the client.", register: page(rows, cap) };
}

const SECTION: Record<BidSection, (c: Ctx, cap: number) => object> = { overview, requirements, actions, suggestions, documents, dates, schedule, register };

const COMPLEX_TAB = { tab: "breakdown", label: "Open Bid breakdown" };
const TECH_TAB = { tab: "technical", label: "Open Technical bid" };

function linkFor(c: Ctx, section: BidSection): BidLink | undefined {
  const setup = c.w.setup;
  const base = ROUTES.pipelineDetail(c.req.opp.id);
  const ref = c.req.opp.ref ?? "tender";
  const technical = hasTechnical(setup) ? TECH_TAB : { tab: "overview", label: "Open the tender" };
  const complex = isComplex(setup) ? COMPLEX_TAB : technical;
  const to =
    section === "requirements" ? technical
    : section === "schedule" ? (isComplex(setup) && hasTechnical(setup) ? { tab: "technical&view=schedule", label: "Open the schedule" } : technical)
    : section === "register" ? (isComplex(setup) && hasTechnical(setup) ? { tab: "technical&view=review", label: "Open Internal review" } : technical)
    : section === "actions" || section === "suggestions" || section === "documents" ? complex
    : submissionCheck(c.w).blocked ? { tab: "bid", label: "Open Submission" } : technical;
  return { id: `bid:${c.req.opp.id}:${to.tab}`, label: `${to.label} (${ref})`, href: `${base}?tab=${to.tab}` };
}

export async function readTechnicalBid(raw: unknown, env: BidEnv): Promise<ReadOutcome> {
  const input = parseReadInput(raw);
  const opened = await openDeal(env, input.deal, false);
  if (!opened.ok) return { out: opened.message, read: false };
  const { req } = opened;
  const w = await loadWorkspace(req);
  if (w.pending) return { out: `${PENDING_TECHNICAL} Say so in one short line.`, read: false };

  const zone = await tenantTimezone(req.tenantId);
  const today = dateKeyIn(zone);
  const closingDay = req.tender.closing_at ? dateKeyIn(zone, new Date(req.tender.closing_at)) : null;
  const c: Ctx = { w, req, today, closingDay, search: input.search, filter: input.filter };
  const head = {
    tender: req.opp.ref, title: req.opp.title, today, closing_date: closingDay,
    kind_of_bid: w.setup ? `${BID_ASK_LABEL[w.setup.ask]}, ${BID_SIZE_LABEL[w.setup.size].toLowerCase()} bid` : "Not chosen yet: the tender behaves as commercial only.",
    technical_result: w.setup && hasTechnical(w.setup) ? w.setup.technical_result : undefined,
    pass_mark: w.setup?.pass_mark ?? undefined,
    ai_reading: w.setup ? (w.setup.ai_reading ? "allowed" : "not allowed") : undefined,
    price_check_of_attachments: w.setup?.files_checked_at ? "done" : undefined,
    you: { may_edit: w.can_edit, is_deal_owner_or_admin: mayGovern(req) },
  };

  let body: object = {};
  for (const cap of CAPS) {
    body = { ...head, ...SECTION[input.section](c, cap) };
    if (JSON.stringify(body).length <= MAX_OUT) break;
  }
  return { out: bidData(body), link: linkFor(c, input.section), read: true };
}
