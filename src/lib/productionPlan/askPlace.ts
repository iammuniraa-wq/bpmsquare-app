import { plannableDays, suggestedOnBoard } from "./planners";
import { mouldLabel, placementProblem } from "./rules";
import { findDay, fmtDay, mouldsNamed, norm } from "./words";
import type { AskAnswer, BoardKind, PlanBoard, PlanEntry, PlanItem, PlanMould, Suggestion } from "./types";

// Two things people ask the board in plain words: put this piece there, and what is not planned yet. Both are worked out from the board and its rules, so
// the sentence and the button can only name places that are free now. Nothing is written: the person presses the button.

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const answer = (say: string): AskAnswer => ({ say, action: { kind: "answer" } });
const and = (list: readonly string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/** The item with this element number. "many" when more than one project has it. */
export function resolveItem(sku: string, items: readonly PlanItem[]): PlanItem | "many" | null {
  const n = norm(sku);
  const hit = n ? items.filter((i) => i.id === sku || norm(i.sku) === n) : [];
  return hit.length > 1 ? "many" : hit[0] ?? null;
}

// ── Put a piece on a mould ───────────────────────────────────────────────

const PLACE = /^(?:please\s+|can you\s+|could you\s+)?(plan|put|place|schedule|cast|move|shift)\b/i;
const IN_DAYS = /\b(?:in|over|within)\s+\d{1,2}\s+(?:casting\s+|working\s+)?days?\b/i;
export type Wanted = { /** The words that name the mould, table or line. */ where: string; day: string | null; count: number; move?: boolean };

/** What a sentence such as "plan 2 pieces of ZT-1 on table 20 next Sunday" asks for. Null when it is not such a sentence. Without the item it only tells that. */
export function wantsPlace(q: string, item?: PlanItem, today?: string): Wanted | null {
  const verb = PLACE.exec(q);
  if (!verb || IN_DAYS.test(q)) return null;
  const move = /^(?:move|shift)$/i.test(verb[1]);
  if (!item || !today) return { where: "", day: null, count: 1, move };
  // The element number holds letters and figures of its own: it is taken out before moulds, counts and days are read.
  const code = new RegExp([...norm(item.sku)].join("[^a-z0-9]*"), "i");
  const rest = q.slice(verb[0].length).replace(code, " ").replace(/[?!]+|\.(?=\s|$)/g, " ");
  const n = /\b(\d{1,3})\s*(?:pieces?|pcs?)\b/i.exec(rest);
  const count = n ? Number(n[1]) : /\b(?:both|all)\b/i.test(rest) ? item.remaining : 1;
  const noCount = rest.replace(/\b\d{1,3}\s*(?:pieces?|pcs?)\b/i, " ");
  const noMould = noCount.replace(/\b(?:table|mould|mold|line|bay)\s*0*\d{1,3}(?:\s?-?\s?[a-z]\b)?/gi, " ").replace(/\b\d{1,3}\s?[a-z]\b/gi, " ");
  return { where: noCount, day: findDay(noMould, today), count: Math.max(1, count), move };
}

type Place = { mould_id: string; day: string };

/** The places for a piece, or the reason there are none and the next free day. */
export function placeAnswer(b: PlanBoard, sug: readonly Suggestion[], item: PlanItem, want: Wanted): AskAnswer {
  const by = new Map(b.moulds.map((m) => [m.id, m])), items = new Map(b.items.map((i) => [i.id, i]));
  const days = b.weeks.flat(), last = days[days.length - 1];
  const at = (p: Place) => `${mouldLabel(by.get(p.mould_id)!)}, ${fmtDay(p.day)}`;

  // Every piece is planned, or the person said "move": the one piece on the board moves.
  let moving: PlanEntry | null = null;
  if (want.move || item.remaining < 1) {
    const mine = b.entries.filter((e) => e.element_item_id === item.id && e.status !== "cast");
    if (mine.length === 1) moving = mine[0];
    else if (item.remaining < 1 || mine.length > 1) return { say: `${item.sku} has ${plural(mine.length, "piece")} on these weeks${mine.length ? `: ${and(mine.slice(0, 4).map((e) => at({ mould_id: e.mould_id, day: e.plan_date })))}. Drag the one you mean.` : " that can move, and none left to plan."}`, action: { kind: "find", element_item_id: item.id } };
  }
  if (!moving && item.lock) return answer(`${item.sku} cannot be planned yet. ${item.lock_why ?? item.lock}`);

  const named = want.where.trim() ? mouldsNamed(want.where, b.moulds) : null;
  if (named && named.length === 0) return answer("I could not find that mould. Say it like 14A, table 14 or line 3.");
  const candidates = named ?? b.moulds.filter((m) => m.board === item.board && m.active);
  if (want.day && !days.includes(want.day) && (want.day > last || want.day < days[0])) return answer(`${fmtDay(want.day)} is not on the board, which shows ${fmtDay(days[0])} to ${fmtDay(last)}. Choose another week in Filters first.`);

  const count = moving ? 1 : Math.min(want.count, item.remaining);
  const places: Place[] = [];
  const problem = (m: PlanMould, day: string): string | null => {
    const mineToo: Suggestion[] = places.map((p, k) => ({ key: `ask${k}`, element_item_id: item.id, mould_id: p.mould_id, plan_date: p.day, group: "", group_label: "", why: "" }));
    if (moving && moving.mould_id === m.id && moving.plan_date === day) return "It is already there";
    return placementProblem({ element: moving ? { ...item, lock: null } : item, mould: m, day, today: b.today, settings: b.settings, entries: [...b.entries, ...suggestedOnBoard([...sug, ...mineToo], items)], movingId: moving?.id ?? null });
  };
  const firstFree = (from: string | null, only: boolean): Place | null => {
    for (const d of only && from ? [from] : plannableDays(days, b.today, b.settings).filter((x) => !from || x >= from)) for (const m of candidates) if (!problem(m, d)) return { mould_id: m.id, day: d };
    return null;
  };

  const what = moving ? `Move ${item.sku} to` : `Plan ${count === 1 ? "one piece" : `${count} pieces`} of ${item.sku} on`;
  const act = (say: string): AskAnswer => ({ say, action: { kind: "place", element_item_id: item.id, places: [...places], ...(moving ? { entry_id: moving.id } : {}) } });
  const first = firstFree(want.day, true);
  if (!first) {
    const day = want.day ?? plannableDays(days, b.today, b.settings)[0];
    const why = candidates[0] && day ? problem(candidates[0], day)?.replaceAll(day, fmtDay(day)) ?? "" : "";
    const next = want.day ? firstFree(want.day, false) : null;
    const reason = want.day && named ? `${mouldLabel(candidates[0])} on ${fmtDay(want.day)}: ${why.replace(/\.$/, "")}.` : want.day && !named && why ? `Nothing is free on ${fmtDay(want.day)}. ${why.replace(/\.$/, "")}.` : `No free place was found. ${why.replace(/\.$/, "")}${why ? "." : ""}`;
    if (!next || count > 1) return answer(reason.trim());
    places.push(next);
    return act(`${reason} The next free place is ${at(next)}.`);
  }
  places.push(first);
  while (places.length < count) { const p = firstFree(want.day, false); if (!p) break; places.push(p); }
  const short = !moving && want.count > item.remaining ? ` Only ${item.remaining} ${item.remaining === 1 ? "is" : "are"} left to plan.` : places.length < count ? ` ${plural(count - places.length, "piece")} found no free place.` : "";
  const list = places.length > 4 ? `${plural(places.length, "place")} from ${at(places[0])}` : and(places.map(at));
  return act(`${what} ${list}?${short}`);
}

// ── What is not planned yet ──────────────────────────────────────────────

const NOT_PLANNED = /\b(?:not|isn'?t|aren'?t)\s+(?:yet\s+|been\s+)*planned\b|\bun-?planned\b|\b(?:left|still|remaining)\s+to\s+(?:be\s+)?plan(?:ned)?\b|\bpieces?\s+to\s+plan\b/i;
/** "Which pieces are not planned yet?" and its many wordings. A question about the future ("will ...") is not one. */
export const wantsUnplanned = (q: string): boolean => NOT_PLANNED.test(q) && /^(?:which|what|list|show|how many|why|are there|is there|any|give|tell|un-?planned|not planned|pieces?)\b/i.test(q);

type Waiting = { sku: string; left: number; why: string };
const split = (items: readonly PlanItem[]) => {
  const left = items.filter((i) => i.remaining > 0);
  return { ready: left.filter((i) => !i.lock), waiting: left.filter((i) => i.lock) };
};
const pieces = (list: readonly PlanItem[]) => list.reduce((n, i) => n + i.remaining, 0);
const some = (list: readonly PlanItem[], max = 6) => {
  const sorted = [...list].sort((a, c) => (a.need_by ?? "9999").localeCompare(c.need_by ?? "9999") || a.sku.localeCompare(c.sku));
  return `${sorted.slice(0, max).map((i) => (i.remaining > 1 ? `${i.sku} (${i.remaining})` : i.sku)).join(", ")}${list.length > max ? ` and ${list.length - max} more` : ""}`;
};

/** For the model: the unplanned pieces with their reasons, capped, with the full totals beside them. */
export function unplannedFacts(items: readonly PlanItem[], cap = 40): { can_be_planned_pieces: number; can_be_planned: { sku: string; left: number }[]; waiting_pieces: number; waiting: Waiting[] } {
  const { ready, waiting } = split(items);
  return {
    can_be_planned_pieces: pieces(ready), can_be_planned: ready.slice(0, cap).map((i) => ({ sku: i.sku, left: i.remaining })),
    waiting_pieces: pieces(waiting), waiting: waiting.slice(0, cap).map((i) => ({ sku: i.sku, left: i.remaining, why: i.lock_why ?? i.lock ?? "" })),
  };
}

export function unplannedAnswer(all: readonly PlanItem[], project: { id: string; name: string } | null, side: string | null): AskAnswer {
  const items = all.filter((i) => (!project || i.project_id === project.id) && (!side || i.side === side));
  const { ready, waiting } = split(items);
  const where = side ? ` on ${side}` : project ? ` in ${project.name}` : "";
  if (!ready.length && !waiting.length) return answer(`Every piece${where} is planned.`);
  const by = new Map<string, PlanItem[]>();
  for (const i of waiting) by.set(i.lock!, [...(by.get(i.lock!) ?? []), i]);
  const parts = [
    ready.length ? `${plural(pieces(ready), "piece")}${where} can be planned now: ${some(ready)}.` : `No piece${where} can be planned now.`,
    ...[...by].map(([lock, list]) => `${plural(pieces(list), "piece")} ${pieces(list) === 1 ? "waits" : "wait"} (${lock.toLowerCase()}): ${some(list)}.`),
  ];
  const shown = ready.length ? ready : waiting;
  const board: BoardKind = shown.filter((i) => i.board === "hollow_core").length > shown.length / 2 ? "hollow_core" : "precast";
  return { say: parts.join(" "), action: { kind: "todo", board, ...(project ? { project_id: project.id } : {}) } };
}
