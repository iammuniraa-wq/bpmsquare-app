import { fmtDay, findMould } from "./words";
import { fillLines, groupItems, plannableDays, suggestedOnBoard, suggestPrecast, type Board } from "./planners";
import { mouldLabel, placementProblem } from "./rules";
import type { ListRow } from "./importList";
import type { PlanItem, Suggestion } from "./types";

// Turns the matched rows of a person's Excel list into suggested places. A row that names a mould and a day goes exactly there when the rules allow it;
// every other row gets places from the same planners the buttons use, for just its quantity. Nothing is stored: the screen shows suggestions to accept.

export type ListPlan = { suggestions: Suggestion[]; /** Pieces that got a place. */ placed: number; /** Rows (or part of a row) that got none, with the reason. */ left: { row: number; sku: string; pieces: number; why: string }[]; message: string };

/** A rule names a day as 2026-12-25; people read Fri 25 Dec. */
const dayWords = (why: string, day: string) => why.replaceAll(day, fmtDay(day));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
let seq = 0;
const key = () => `x${Date.now().toString(36)}${++seq}`;

export function planFromList(rows: readonly ListRow[], items: ReadonlyMap<string, PlanItem>, b: Board & { weeks: readonly (readonly string[])[] }, castingDays: number, taken: readonly Suggestion[] = []): ListPlan {
  const out: Suggestion[] = [], left: ListPlan["left"] = [];
  const days = b.weeks.flat(), open = plannableDays(days, b.today, b.settings);
  const asked = new Map<string, number>();
  const onBoard = () => suggestedOnBoard([...taken, ...out], items);
  const later: string[] = [];

  const auto: { item: PlanItem; qty: number; date: string | null; row: number }[] = [];
  for (const r of rows) {
    const item = r.item_id ? items.get(r.item_id) : undefined;
    if (!item) continue;
    const already = asked.get(item.id) ?? 0;
    const room = Math.max(0, item.remaining - taken.filter((t) => t.element_item_id === item.id && !t.entry_id).length - already);
    const qty = Math.min(r.qty, room);
    if (r.qty > qty) left.push({ row: r.row, sku: item.sku, pieces: r.qty - qty, why: room === 0 ? "every piece is planned already" : `only ${plural(room, "piece")} left to plan` });
    asked.set(item.id, already + qty);
    if (qty < 1) continue;

    const mould = r.mould ? findMould(r.mould, b.moulds) : null;
    if (r.mould && !mould) { left.push({ row: r.row, sku: item.sku, pieces: qty, why: `no mould called "${r.mould}"` }); continue; }
    if (mould && r.date) {
      const date = r.date;
      for (let k = 0; k < qty; k++) {
        const entries = [...b.entries, ...onBoard()];
        const blocks = (day: string) => placementProblem({ element: item, mould, day, today: b.today, settings: b.settings, entries });
        const why = blocks(date);
        // A later day only when the day asked for is still to come: an old list must not fill next week by itself.
        const day = !why ? date : date > b.today ? open.find((d) => d > date && !blocks(d)) : undefined;
        if (!day) { left.push({ row: r.row, sku: item.sku, pieces: qty - k, why: `${mouldLabel(mould)} on ${fmtDay(date)}: ${dayWords(why!, date)}` }); break; }
        if (why) later.push(`${item.sku} on ${mouldLabel(mould)}, ${fmtDay(day)}`);
        out.push({ key: key(), element_item_id: item.id, mould_id: mould.id, plan_date: day, group: "excel", group_label: "From your list", why: why ? `Your list says ${fmtDay(date)}, but that place cannot be used. This is the next free day of the same mould.` : "Your list names this mould and day." });
      }
      continue;
    }
    auto.push({ item, qty, date: r.date, row: r.row });
  }

  const byDate = new Map<string, typeof auto>();
  for (const a of auto) byDate.set(a.date ?? "", [...(byDate.get(a.date ?? "") ?? []), a]);
  for (const [date, list] of [...byDate].sort(([a], [c]) => a.localeCompare(c))) {
    const from = date ? open.filter((d) => d >= date) : open;
    const copies = (board: PlanItem["board"]) => list.filter((a) => a.item.board === board).map((a) => ({ ...a.item, remaining: a.qty, lock: null }));
    const now = () => [...taken, ...out];
    const pre = copies("precast");
    if (pre.length) {
      const p = suggestPrecast(groupItems(pre, castingDays), { ...b, entries: b.entries }, from, castingDays, now());
      for (const s of p.suggestions) out.push({ ...s, group: "excel", group_label: "From your list" });
      if (p.unplaced) left.push({ row: list[0].row, sku: pre.length === 1 ? pre[0].sku : `${pre.length} items`, pieces: p.unplaced, why: "no free mould in the days shown" });
    }
    const hc = copies("hollow_core");
    if (hc.length) {
      const want = hc.reduce((s, i) => s + i.remaining, 0);
      let got = 0;
      for (const d of from) {
        if (got >= want) break;
        const p = fillLines(hc, { ...b, entries: [...b.entries, ...onBoard()] }, d, now());
        for (const s of p.suggestions) out.push({ ...s, group: "excel", group_label: "From your list" });
        got += p.suggestions.length;
      }
      if (got < want) left.push({ row: list[0].row, sku: hc.length === 1 ? hc[0].sku : `${hc.length} items`, pieces: want - got, why: "no line takes them (size, thickness or room)" });
    }
  }

  const pieces = left.reduce((s, l) => s + l.pieces, 0);
  const some = (list: readonly string[]) => `${list.slice(0, 2).join("; ")}${list.length > 2 ? `; and ${list.length - 2} more` : ""}`;
  const reasons = some(left.map((l) => `${l.sku} (${l.why})`));
  const message = out.length === 0
    ? `Nothing could be placed from the list.${left[0] ? ` ${left[0].sku}: ${left[0].why}.` : ""}`
    : `${plural(out.length, "place")} suggested from your list.${later.length ? ` ${plural(later.length, "piece")} moved to the next free day: ${some(later)}.` : ""}${pieces ? ` ${plural(pieces, "piece")} could not be placed: ${reasons}.` : ""}`;
  return { suggestions: out, placed: out.length, left, message };
}
