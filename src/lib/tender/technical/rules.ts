import type { BidAction, BidAsk, BidFile, BidPerson, BidSetup, BidSize, Requirement, ScheduleActivity } from "./types";

// The arithmetic and the rules of a technical bid. PURE: no database, no clock of its own (today is passed in), so the screen, the routes
// and the assistant give the same answer.

export const hasTechnical = (setup: Pick<BidSetup, "ask"> | null | undefined): boolean => !!setup && setup.ask !== "commercial";
export const hasCommercial = (setup: Pick<BidSetup, "ask"> | null | undefined): boolean => !setup || setup.ask !== "technical";
export const isComplex = (setup: Pick<BidSetup, "size"> | null | undefined): boolean => setup?.size === "complex";

/** Which tender tabs the chosen kind of bid shows. With no setup row (never chosen) nothing is hidden and the new tabs stay away. */
export function bidShowsTab(tab: string, setup: Pick<BidSetup, "ask" | "size"> | null): boolean {
  if (tab === "breakdown") return !!setup && setup.size === "complex";
  if (tab === "technical") return !!setup && setup.ask !== "commercial";
  if (!setup) return true;
  if (tab === "boq" || tab === "costing") return setup.ask !== "technical";
  if (tab === "room") return setup.size === "complex";
  if (tab === "competitors") return setup.size === "complex" && setup.ask !== "technical";
  return true;
}

export const isLate = (r: Pick<Requirement, "due_date" | "status">, today: string): boolean => r.status !== "ready" && !!r.due_date && r.due_date < today;

export type Readiness = {
  total: number; ready: number; late: number;
  points_total: number; points_ready: number; points_doing: number; points_late: number;
  mandatory_total: number; mandatory_open: number;
};

export function readiness(requirements: Requirement[], today: string): Readiness {
  const r: Readiness = { total: requirements.length, ready: 0, late: 0, points_total: 0, points_ready: 0, points_doing: 0, points_late: 0, mandatory_total: 0, mandatory_open: 0 };
  for (const q of requirements) {
    const late = isLate(q, today);
    r.points_total += q.points;
    if (q.status === "ready") { r.ready += 1; r.points_ready += q.points; }
    else if (late) { r.late += 1; r.points_late += q.points; }
    else if (q.status === "doing") r.points_doing += q.points;
    if (q.mandatory) {
      r.mandatory_total += 1;
      if (q.status !== "ready") r.mandatory_open += 1;
    }
  }
  return r;
}

/** The price check counts only while no answer file was added after it. */
export function filesChecked(setup: Pick<BidSetup, "files_checked_at"> | null, files: Pick<BidFile, "kind" | "created_at" | "state">[]): boolean {
  const answers = files.filter((f) => f.kind === "answer" && f.state !== "uploading");
  if (!answers.length) return true;
  const at = setup?.files_checked_at ? Date.parse(setup.files_checked_at) : NaN;
  if (Number.isNaN(at)) return false;
  return answers.every((f) => Date.parse(f.created_at) <= at);
}

export type SubmitIssue = { code: "no_requirements" | "mandatory_open" | "files_unchecked" | "others_open" | "unreadable_files" | "suggestions_waiting"; title: string; detail: string };
export type SubmissionCheck = {
  applies: boolean; // false for a commercial-only (or never chosen) tender: nothing here changes how it is sent
  blockers: SubmitIssue[];
  warnings: SubmitIssue[];
  overridden: boolean;
  blocked: boolean; // blockers and no override
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (list: { title: string }[]) => list.slice(0, 3).map((x) => x.title).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");

export function submissionCheck(input: { setup: BidSetup | null; requirements: Requirement[]; files: BidFile[]; actions: BidAction[] }): SubmissionCheck {
  const { setup, requirements, files, actions } = input;
  if (!hasTechnical(setup)) return { applies: false, blockers: [], warnings: [], overridden: false, blocked: false };
  const blockers: SubmitIssue[] = [];
  const warnings: SubmitIssue[] = [];
  const openMandatory = requirements.filter((r) => r.mandatory && r.status !== "ready");
  const openOthers = requirements.filter((r) => !r.mandatory && r.status !== "ready");
  if (!requirements.length) blockers.push({ code: "no_requirements", title: "No requirement is listed yet", detail: "Add what the client asks you to show" });
  if (openMandatory.length) blockers.push({ code: "mandatory_open", title: `${plural(openMandatory.length, "mandatory requirement")} not ready`, detail: names(openMandatory) });
  if (!filesChecked(setup, files)) blockers.push({ code: "files_unchecked", title: "Attached files not checked for prices", detail: "A price in the technical envelope can disqualify the bid" });
  if (openOthers.length) warnings.push({ code: "others_open", title: `${plural(openOthers.length, "other requirement")} not ready`, detail: names(openOthers) });
  const unreadable = files.filter((f) => f.kind === "client" && f.state === "failed").length;
  if (unreadable) warnings.push({ code: "unreadable_files", title: `${plural(unreadable, "document")} could not be read`, detail: "Someone must open them before submission" });
  const waiting = actions.filter((a) => a.status === "suggested").length;
  if (waiting) warnings.push({ code: "suggestions_waiting", title: `${plural(waiting, "suggestion")} not decided`, detail: "Accept or dismiss them in Bid breakdown" });
  const overridden = blockers.length > 0 && !!setup?.override_reason;
  return { applies: true, blockers, warnings, overridden, blocked: blockers.length > 0 && !overridden };
}

export type ScheduleSummary = {
  weeks: number;
  histogram: { week: number; direct: number; supervision: number }[];
  peak: number;
  peak_weeks: number[];
  man_hours: number;
  costing_share: number; // percent of man-hours that came from costing
};

export function scheduleSummary(activities: ScheduleActivity[], supervision: number): ScheduleSummary {
  const weeks = Math.min(520, activities.reduce((max, a) => Math.max(max, a.start_week + a.weeks - 1), 0));
  const histogram = Array.from({ length: weeks }, (_, i) => {
    const week = i + 1;
    const direct = activities.reduce((n, a) => (a.start_week <= week && week < a.start_week + a.weeks ? n + a.people : n), 0);
    return { week, direct, supervision };
  });
  const peak = histogram.reduce((max, h) => Math.max(max, h.direct + h.supervision), 0);
  const man_hours = activities.reduce((n, a) => n + a.man_hours, 0);
  const fromCosting = activities.filter((a) => a.source === "costing").reduce((n, a) => n + a.man_hours, 0);
  return {
    weeks, histogram, peak,
    peak_weeks: peak ? histogram.filter((h) => h.direct + h.supervision === peak).map((h) => h.week) : [],
    man_hours,
    costing_share: man_hours ? Math.round((fromCosting / man_hours) * 100) : 0,
  };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** The person to propose for a department: someone of that department on the deal team first, else the only one in it. Never a guess between two. */
export function suggestOwner(department: string | null | undefined, people: BidPerson[]): string | null {
  const d = norm(department);
  if (!d) return null;
  const inDepartment = people.filter((p) => norm(p.department) === d);
  const onTeam = inDepartment.filter((p) => p.on_team);
  if (onTeam.length === 1) return onTeam[0].user_id;
  if (onTeam.length === 0 && inDepartment.length === 1) return inDepartment[0].user_id;
  return null;
}

/** What the documents point to. Null where nothing in them says: the person simply chooses. */
export function suggestKind(files: BidFile[], requirements: Requirement[], actions: BidAction[]): { ask: BidAsk | null; ask_file: string | null; size: BidSize | null; reason: string | null } {
  const hints = files.filter((f) => f.kind === "client" && f.ask_hint);
  const both = hints.find((f) => f.ask_hint === "both");
  const hit = both ?? hints[0] ?? null;
  const documents = files.filter((f) => f.kind === "client").length;
  const mandatory = requirements.filter((r) => r.mandatory).length + actions.filter((a) => a.status === "suggested" && a.kind === "requirement" && a.mandatory).length;
  const complex = documents > 20 || mandatory > 2 || requirements.length > 8;
  const parts = [documents ? plural(documents, "document") : "", mandatory ? plural(mandatory, "mandatory item") : ""].filter(Boolean);
  return {
    ask: hit?.ask_hint ?? null,
    ask_file: hit?.name ?? null,
    size: documents || requirements.length ? (complex ? "complex" : "simple") : null,
    reason: parts.length ? parts.join(" and ") : null,
  };
}
