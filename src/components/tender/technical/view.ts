// What the technical-bid screens work out from the workspace. PURE (no database, no clock: today is passed in), so tests and the screens
// give the same answer. The rules themselves live in lib/tender/technical/rules.ts.

import { bidShowsTab, filesChecked, hasTechnical, isLate } from "@/lib/tender/technical/rules";
import { REQUIREMENT_STATUS_LABEL, type BidAction, type BidAsk, type BidFile, type BidPerson, type BidSetup, type BidSize, type Requirement, type TechnicalWorkspace } from "@/lib/tender/technical/types";

export type Tone = "good" | "warn" | "bad" | "info" | "ai" | "plain";

export type BreakdownSection = "documents" | "facts" | "suggestions" | "actions" | "addenda";
export type TechnicalViewId = "requirements" | "schedule" | "review";
export type RequirementFilter = "all" | "mine" | "mandatory" | "late";

/** Where a button on one bid screen leads: a tab of the tender and, inside it, a section, view or row. */
export type BidFocus = {
  tab: "overview" | "breakdown" | "technical" | "bid" | "boq";
  section?: BreakdownSection;
  view?: TechnicalViewId;
  filter?: RequirementFilter;
  requirementId?: string;
  /** Open the bill of quantities on the lines without a price. */
  unpriced?: boolean;
};

export const ASK_TILES: { id: BidAsk; title: string; line: string }[] = [
  { id: "technical", title: "Technical only", line: "Show that you can do the work. No price is sent." },
  { id: "commercial", title: "Commercial only", line: "Price the bill of quantities and send the offer." },
  { id: "both", title: "Technical and commercial", line: "Two envelopes. The technical one is opened first." },
];
export const SIZE_TILES: { id: BidSize; title: string; line: string }[] = [
  { id: "simple", title: "Simple bid", line: "A checklist, the files and one approval." },
  { id: "complex", title: "Complex bid", line: "Document breakdown, team tasks, schedule and risk review." },
];

export const bidTabLabel = (setup: Pick<BidSetup, "ask"> | null): string => (hasTechnical(setup) ? "Submission" : "Bid");

const TAB_NAMES: Record<string, string> = { overview: "Overview", breakdown: "Bid breakdown", boq: "Bill of quantities", costing: "Costing", technical: "Technical bid", interactions: "Interactions", room: "Room", competitors: "Competitors" };

/** The tab names a tender would show for this choice, out of the tabs this deal can have. */
export function previewTabs(ask: BidAsk, size: BidSize, available: readonly string[]): string[] {
  return available.filter((id) => bidShowsTab(id, { ask, size })).map((id) => (id === "bid" ? bidTabLabel({ ask }) : TAB_NAMES[id] ?? id));
}

export function previewStages(ask: BidAsk, size: BidSize): string[] {
  const tech = ask !== "commercial";
  const com = ask !== "technical";
  const both = tech && com;
  return [size === "complex" && "Breakdown", "Go decision", both ? "Prepare bids" : "Prepare bid", "Approval", both ? "Submit both" : "Submit", tech && "Technical result", both && "Price opened", com && "Award"].filter(Boolean) as string[];
}

export const technicalViews = (setup: Pick<BidSetup, "size"> | null): { id: TechnicalViewId; label: string }[] =>
  setup?.size === "complex"
    ? [{ id: "requirements", label: "Requirements" }, { id: "schedule", label: "Schedule and resources" }, { id: "review", label: "Internal review" }]
    : [{ id: "requirements", label: "Requirements" }];

/** "9 Dec", or "9 Dec 2027" when it is not in the year of `today`. */
export function shortDate(day: string | null | undefined, today?: string): string {
  if (!day) return "";
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  const otherYear = !!today && today.slice(0, 4) !== day.slice(0, 4);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(otherYear ? { year: "numeric" } : {}) });
}

export const numberText = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function sizeText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1024))} KB`;
}

export const personName = (people: BidPerson[], id: string | null | undefined): string => (id ? people.find((p) => p.user_id === id)?.name ?? "Former member" : "");

export function requirementState(r: Pick<Requirement, "status" | "due_date">, today: string): { label: string; tone: Tone } {
  if (isLate(r, today)) return { label: "Late", tone: "bad" };
  return { label: REQUIREMENT_STATUS_LABEL[r.status], tone: r.status === "ready" ? "good" : r.status === "doing" ? "warn" : "plain" };
}

export function filterRequirements(list: Requirement[], filter: RequirementFilter, userId: string, today: string): Requirement[] {
  const keep = (r: Requirement) => (filter === "mine" ? r.owner_user_id === userId : filter === "mandatory" ? r.mandatory : filter === "late" ? isLate(r, today) : true);
  return list.filter(keep).slice().sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
}

export function sourceLabel(item: { source_file_id: string | null; source_page: number | null }, files: Pick<BidFile, "id" | "name">[]): string {
  if (!item.source_file_id) return "";
  const name = files.find((f) => f.id === item.source_file_id)?.name ?? "Source file";
  return item.source_page ? `${name}, page ${item.source_page}` : name;
}

export const fileHref = (opportunityId: string, fileId: string, page?: number | null): string =>
  `/api/opportunities/${opportunityId}/technical/files/${fileId}${page ? `#page=${page}` : ""}`;

export type Coverage = { total: number; bytes: number; read: number; listed: number; unread: number; duplicates: number; failed: number };

export function coverage(files: BidFile[]): Coverage {
  const c: Coverage = { total: 0, bytes: 0, read: 0, listed: 0, unread: 0, duplicates: 0, failed: 0 };
  for (const f of files) {
    if (f.kind !== "client") continue;
    c.total += 1;
    c.bytes += f.size_bytes;
    if (f.state === "read") c.read += 1;
    else if (f.state === "listed") c.listed += 1;
    else if (f.state === "duplicate") c.duplicates += 1;
    else if (f.state === "failed") c.failed += 1;
    else c.unread += 1;
  }
  return c;
}

export type Attention = { key: string; tone: Tone; icon: "clock" | "alert" | "spark" | "doc"; title: string; detail: string; action: string; to: BidFocus };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function attentionItems(w: TechnicalWorkspace, today: string): Attention[] {
  const out: Attention[] = [];
  const complex = w.setup?.size === "complex";
  for (const r of w.requirements.filter((q) => isLate(q, today)).sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""))) {
    out.push({
      key: `late-${r.id}`, tone: "bad", icon: "clock", title: `${r.title} is late`,
      detail: [personName(w.people, r.owner_user_id) || "No owner", `was due ${shortDate(r.due_date, today)}`].join(" · "),
      action: "Open", to: { tab: "technical", view: "requirements", requirementId: r.id },
    });
  }
  const overdue = w.actions.filter((a) => a.status === "open" && !a.requirement_id && a.due_date && a.due_date < today);
  if (complex && overdue.length) out.push({ key: "overdue", tone: "bad", icon: "clock", title: `${count(overdue.length, "task")} past the due date`, detail: overdue.slice(0, 3).map((a) => a.title).join(", "), action: "Open", to: { tab: "breakdown", section: "actions" } });
  const waiting = w.actions.filter((a) => a.status === "suggested").length;
  if (complex && waiting) out.push({ key: "suggested", tone: "ai", icon: "spark", title: `${count(waiting, "suggestion")} waiting`, detail: "Nobody is told until you assign them", action: "Assign", to: { tab: "breakdown", section: "suggestions" } });
  const failed = w.files.filter((f) => f.kind === "client" && f.state === "failed").length;
  if (complex && failed) out.push({ key: "failed", tone: "bad", icon: "doc", title: `${count(failed, "document")} could not be read`, detail: "Someone must open them before submission", action: "See files", to: { tab: "breakdown", section: "documents" } });
  if (!w.requirements.length) out.push({ key: "none", tone: "warn", icon: "alert", title: "No requirement is listed yet", detail: "Add what the client asks you to show", action: "Add", to: { tab: "technical", view: "requirements" } });
  if (!filesChecked(w.setup, w.files)) out.push({ key: "unchecked", tone: "warn", icon: "alert", title: "Attached files not checked for prices", detail: "A price in the technical envelope can disqualify the bid", action: "Check", to: { tab: "bid" } });
  return out;
}

export type KeyDate = { key: string; day: string; title: string; closing: boolean; unconfirmed: boolean };

/** Facts with a date (dismissed ones left out) and the bid end date, soonest first. */
export function keyDates(actions: BidAction[], closingDay: string | null, closingTitle: string): KeyDate[] {
  const out: KeyDate[] = actions
    .filter((a) => a.kind === "fact" && a.due_date && a.status !== "dismissed")
    .map((a) => ({ key: a.id, day: a.due_date as string, title: a.title, closing: false, unconfirmed: a.status === "suggested" }));
  if (closingDay) out.push({ key: "closing", day: closingDay, title: closingTitle, closing: true, unconfirmed: false });
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

const CLOSING = /\bbid closing\b|\bclosing (date|time)\b|\b(bid|tender|submission|proposal|offer)s?\b[^.]{0,30}\b(closing|closes|deadline|due)\b/i;
const NOT_CLOSING = /clarification|question|quer(y|ies)|site visit|meeting|validity|bond|guarantee/i;
const ADDENDUM = /addend|amendment|corrigend/i;
const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;

export type ClosingMove = { day: string; time: string | null; addendumNo: number | null };

/**
 * The bid closing date an addendum states, when it is not the one the tender holds. The newest addendum wins.
 * The fact is read from an untrusted document, so this only proposes: a person presses Update.
 */
export function closingMove(actions: BidAction[], files: BidFile[], closingDay: string | null): ClosingMove | null {
  const found = actions.flatMap((a) => {
    if (a.kind !== "fact" || !a.due_date || a.status === "dismissed" || !CLOSING.test(a.title) || NOT_CLOSING.test(a.title)) return [];
    const file = files.find((f) => f.id === a.source_file_id);
    if (!file || file.kind !== "client" || !(file.addendum_no != null || ADDENDUM.test(`${file.name} ${file.doc_type ?? ""}`))) return [];
    const time = TIME.exec(`${a.title} ${a.detail ?? ""}`) ?? TIME.exec(a.source_quote ?? "");
    return [{ day: a.due_date, time: time ? `${time[1].padStart(2, "0")}:${time[2]}` : null, addendumNo: file.addendum_no, at: file.created_at }];
  });
  const latest = found.sort((a, b) => (b.addendumNo ?? 0) - (a.addendumNo ?? 0) || b.at.localeCompare(a.at))[0];
  if (!latest || latest.day === closingDay) return null;
  return { day: latest.day, time: latest.time, addendumNo: latest.addendumNo };
}

export type TeamLoad = BidPerson & { open: number; late: number };

export function teamLoad(w: TechnicalWorkspace, today: string): TeamLoad[] {
  return w.people
    .map((p) => {
      const reqs = w.requirements.filter((r) => r.owner_user_id === p.user_id && r.status !== "ready");
      const tasks = w.actions.filter((a) => a.owner_user_id === p.user_id && a.status === "open" && !a.requirement_id);
      const late = reqs.filter((r) => isLate(r, today)).length + tasks.filter((a) => a.due_date && a.due_date < today).length;
      return { ...p, open: reqs.length + tasks.length, late };
    })
    .filter((p) => p.on_team || p.open > 0)
    .sort((a, b) => b.late - a.late || b.open - a.open || a.name.localeCompare(b.name));
}
