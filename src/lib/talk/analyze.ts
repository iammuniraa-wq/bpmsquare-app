import { formatMoney, formatMoneyCompact, type CurrencyDef } from "@/lib/currency";
import type { Explore, TalkRecord } from "./explore";
import { talkModel, type TalkDimension, type TalkModel } from "./model";

// Every figure and sentence of a full answer, worked out from the explore rows. PURE: the same rows and filters always give the same
// answer, and no model is asked for a number or a word of it. Drilling in is this function again with one more filter.

export const NONE_KEY = "(none)";
export const MAX_GROUPS = 12;
export const MONTHS_SHOWN = 12;
const PIVOT_ROWS = 8;
const SMALL_SAMPLE = 5;

export type TalkFilters = Record<string, string>;

/** What the question was about: the answer leads with it. */
export type TalkFocus = "margin" | "client" | "time" | null;

export function focusOf(question: string): TalkFocus {
  const q = question.toLowerCase();
  if (/margin|profit|\bcost/.test(q)) return "margin";
  if (/\bclients?\b|customers?\b|accounts?\b/.test(q)) return "client";
  if (/month|trend|over time|this year|last year|quarter/.test(q)) return "time";
  return null;
}

export type Item = { key: string; label: string; count: number; value: number; color: string | null; other?: boolean };
export type Breakdown = { dim: string; title: string; items: Item[]; donutOk: boolean };
export type Months = { title: string; series: { key: string; label: string }[]; rows: { month: string; label: string; values: number[] }[]; dated: number; total: number };
export type Pivot = { rowDim: string; colDim: string; rowLabel: string; colLabel: string; cols: { key: string; label: string }[]; rows: { key: string; label: string; cells: number[]; winRate: number | null }[]; max: number; more: number };
export type Kpi = { label: string; value: string; note: string; tone?: "good" | "bad" | "warn" };
export type Insight = { tone: "info" | "warn"; text: string };
export type MarginRow = { key: string; label: string; margin: number; pct: number; covered: number; coveredPct: number };
export type Margin = {
  /** The whole amount in view, the part of it that has a cost, that cost and the difference. */
  total: number; covered: number; cost: number; margin: number;
  /** Margin as a share of the covered amount; null when nothing is covered. */
  pct: number | null;
  coveredPct: number;
  costedLines: number; pricedLines: number;
  /** Margin grouped one way: only groups with a cost, each saying how much of it the cost covers. */
  groups: { dim: string; title: string; rows: MarginRow[] } | null;
  /** The records with a cost, thinnest margin first. */
  records: { id: string; title: string; ref: string | null; covered: number; cost: number; margin: number; pct: number }[];
};

export type Answer = {
  headline: string;
  /** "value" when the rows carry money, else "count": what every chart measures. */
  metric: "value" | "count";
  metricLabel: string;
  kpis: Kpi[];
  breakdowns: Breakdown[];
  months: Months | null;
  pivot: Pivot | null;
  margin: Margin | null;
  largest: { id: string; title: string; ref: string | null; value: number }[];
  insights: Insight[];
  followUps: string[];
  definitions: string[];
  analysed: number;
  focus: TalkFocus;
};

const sum = (rows: readonly TalkRecord[]) => rows.reduce((s, r) => s + (r.v ?? 0), 0);
const sumOf = (rows: readonly TalkRecord[], f: (r: TalkRecord) => number) => rows.reduce((s, r) => s + f(r), 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const plural = (n: number, m: { one: string; many: string }) => `${n.toLocaleString("en-US")} ${n === 1 ? m.one : m.many}`;
const raw = (r: TalkRecord, dim: string) => r.d[dim] ?? NONE_KEY;

export const applyFilters = (records: readonly TalkRecord[], filters: TalkFilters): TalkRecord[] =>
  records.filter((r) => Object.entries(filters).every(([dim, v]) => raw(r, dim) === v));

export function valueLabel(explore: Explore, dim: TalkDimension, key: string): string {
  if (key === NONE_KEY) return "Not set";
  return explore.labels?.[dim.key]?.[key] ?? dim.labels?.[key] ?? key;
}

export function winRateOf(records: readonly TalkRecord[]): { won: number; lost: number; rate: number | null } {
  const won = records.filter((r) => r.outcome === "won").length;
  const lost = records.filter((r) => r.outcome === "lost").length;
  return { won, lost, rate: won + lost ? pct(won, won + lost) : null };
}

/** Colour follows the entity: assigned from the whole answer, so filtering never repaints what is left. */
function colorsFor(explore: Explore, dim: TalkDimension, palette: readonly string[]): Map<string, string> {
  const totals = new Map<string, number>();
  for (const r of explore.records) totals.set(raw(r, dim.key), (totals.get(raw(r, dim.key)) ?? 0) + (r.v ?? 0) + 1e-9);
  const keys = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  return new Map(keys.map((k, i) => [k, dim.colors?.[k] ?? palette[i % palette.length]]));
}

function grouped(rows: readonly TalkRecord[], dim: string): Map<string, TalkRecord[]> {
  const groups = new Map<string, TalkRecord[]>();
  for (const r of rows) {
    const key = raw(r, dim);
    const list = groups.get(key);
    if (list) list.push(r); else groups.set(key, [r]);
  }
  return groups;
}

function breakdown(explore: Explore, rows: readonly TalkRecord[], dim: TalkDimension, metric: "value" | "count", palette: readonly string[]): Breakdown {
  const colors = colorsFor(explore, dim, palette);
  let items: Item[] = [...grouped(rows, dim.key)].map(([key, list]) => ({ key, label: valueLabel(explore, dim, key), count: list.length, value: sum(list), color: colors.get(key) ?? null }));
  const size = (i: Item) => (metric === "value" ? i.value : i.count);
  if (dim.order) {
    const at = (k: string) => { const i = dim.order!.indexOf(k); return i < 0 ? dim.order!.length : i; };
    items.sort((a, b) => at(a.key) - at(b.key) || size(b) - size(a));
  } else items.sort((a, b) => size(b) - size(a) || b.count - a.count || a.label.localeCompare(b.label));
  if (items.length > MAX_GROUPS) {
    const rest = items.slice(MAX_GROUPS - 1);
    items = [...items.slice(0, MAX_GROUPS - 1), { key: "__other__", label: `Other (${rest.length})`, count: rest.reduce((s, i) => s + i.count, 0), value: rest.reduce((s, i) => s + i.value, 0), color: null, other: true }];
  }
  const parts = items.filter((i) => size(i) > 0);
  return { dim: dim.key, title: dim.label, items, donutOk: parts.length >= 2 && parts.length <= 6 && items.every((i) => size(i) >= 0) };
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The twelve calendar months ending with today's, oldest first, as yyyy-mm. */
export function lastMonths(today: string, count = MONTHS_SHOWN): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1)).toISOString().slice(0, 7));
}

function monthly(explore: Explore, rows: readonly TalkRecord[], model: TalkModel, metric: "value" | "count"): Months | null {
  if (!model.time) return null;
  const split = model.outcomePath ? [{ key: "won", label: "Won" }, { key: "lost", label: "Lost" }] : [{ key: "all", label: model.many[0].toUpperCase() + model.many.slice(1) }];
  const months = lastMonths(explore.today);
  const relevant = model.outcomePath ? rows.filter((r) => r.outcome === "won" || r.outcome === "lost") : [...rows];
  const inWindow = relevant.filter((r) => r.at && months.includes(r.at.slice(0, 7)));
  if (inWindow.length === 0) return null;
  return {
    title: `${split.map((s) => s.label).join(" and ")} by month, by ${model.time.label}`,
    series: split,
    rows: months.map((month) => ({
      month, label: `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(2, 4)}`,
      values: split.map((s) => {
        const list = inWindow.filter((r) => r.at!.slice(0, 7) === month && (s.key === "all" || r.outcome === s.key));
        return metric === "value" ? sum(list) : list.length;
      }),
    })),
    dated: inWindow.length, total: relevant.length,
  };
}

function pivotOf(explore: Explore, rows: readonly TalkRecord[], model: TalkModel, metric: "value" | "count"): Pivot | null {
  if (!model.pivot) return null;
  const rowDim = model.dimensions.find((d) => d.key === model.pivot![0]);
  const colDim = model.dimensions.find((d) => d.key === model.pivot![1]);
  if (!rowDim || !colDim) return null;
  const size = (list: readonly TalkRecord[]) => (metric === "value" ? sum(list) : list.length);
  const byRow = grouped(rows, rowDim.key);
  let colKeys = [...new Set(rows.map((r) => raw(r, colDim.key)))];
  if (byRow.size < 2 || colKeys.length < 2 || colKeys.length > 8) return null;
  if (colDim.order) colKeys = [...colDim.order.filter((k) => colKeys.includes(k)), ...colKeys.filter((k) => !colDim.order!.includes(k))];
  const ranked = [...byRow].map(([key, list]) => ({ key, list })).sort((a, b) => size(b.list) - size(a.list) || a.key.localeCompare(b.key));
  const shown = ranked.slice(0, PIVOT_ROWS).map(({ key, list }) => ({
    key, label: valueLabel(explore, rowDim, key),
    cells: colKeys.map((c) => size(list.filter((r) => raw(r, colDim.key) === c))),
    winRate: model.outcomePath ? winRateOf(list).rate : null,
  }));
  return {
    rowDim: rowDim.key, colDim: colDim.key, rowLabel: rowDim.label, colLabel: colDim.label, cols: colKeys.map((k) => ({ key: k, label: valueLabel(explore, colDim, k) })),
    rows: shown, max: Math.max(0, ...shown.flatMap((r) => r.cells)), more: Math.max(0, ranked.length - shown.length),
  };
}

function marginOf(explore: Explore, rows: readonly TalkRecord[], model: TalkModel): Margin | null {
  if (explore.cost !== "yes" || !model.hasCost) return null;
  const total = sum(rows);
  const costed = rows.filter((r) => typeof r.cv === "number" && r.cv > 0);
  const covered = sumOf(costed, (r) => r.cv ?? 0);
  const cost = sumOf(costed, (r) => r.c ?? 0);
  const dimKey = explore.object === "tender_boq_lines" ? "source" : "client";
  const dim = model.dimensions.find((d) => d.key === dimKey)!;
  const groupRows = [...grouped(rows, dimKey)].flatMap(([key, list]): MarginRow[] => {
    const cv = sumOf(list, (r) => r.cv ?? 0);
    if (cv <= 0) return [];
    const m = cv - sumOf(list, (r) => r.c ?? 0);
    return [{ key, label: valueLabel(explore, dim, key), margin: m, pct: Math.round((m / cv) * 1000) / 10, covered: cv, coveredPct: pct(cv, sum(list)) }];
  }).sort((a, b) => b.margin - a.margin).slice(0, MAX_GROUPS);
  return {
    total, covered, cost, margin: covered - cost, pct: covered > 0 ? Math.round(((covered - cost) / covered) * 1000) / 10 : null,
    coveredPct: Math.min(100, pct(covered, total)),
    costedLines: sumOf(rows, (r) => r.nc ?? 0), pricedLines: sumOf(rows, (r) => r.n ?? 0),
    groups: groupRows.length ? { dim: dimKey, title: dim.label, rows: groupRows } : null,
    records: costed.map((r) => {
      const m = (r.cv ?? 0) - (r.c ?? 0);
      return { id: r.id, title: r.title, ref: r.ref, covered: r.cv ?? 0, cost: r.c ?? 0, margin: m, pct: Math.round((m / (r.cv ?? 1)) * 1000) / 10 };
    }).sort((a, b) => a.pct - b.pct || b.covered - a.covered).slice(0, 8),
  };
}

function followUps(explore: Explore, rows: readonly TalkRecord[]): string[] {
  const biggest = [...rows].sort((a, b) => (b.v ?? 0) - (a.v ?? 0))[0];
  if (explore.object === "tenders") {
    return [
      "Which clients give us the most tender value?",
      rows.some((r) => r.outcome === "open") ? "Show the tenders that are still open" : "Show the tenders we lost",
      ...(biggest?.ref ? [`Show all Bill of quantities lines of tender ${biggest.ref}`] : []),
    ];
  }
  if (explore.object === "tender_boq_lines") return ["How are our tenders doing?", ...(explore.parentRef ? [`Show the unpriced Bill of quantities lines of tender ${explore.parentRef}`] : [])];
  if (explore.object === "opportunities") return ["Which clients give us the most deal value?", "Show the deals that are still open"];
  if (explore.object === "cases") return ["Show open cases by status", "Which clients raise the most cases?"];
  return [];
}

export function analyze(explore: Explore, filters: TalkFilters, cur: CurrencyDef, palette: readonly string[], focus: TalkFocus = null): Answer {
  const model = talkModel(explore.object)!;
  const rows = applyFilters(explore.records, filters);
  const total = sum(rows);
  const priced = rows.filter((r) => (r.v ?? 0) > 0);
  const metric: "value" | "count" = model.measure && sum(explore.records) > 0 ? "value" : "count";
  const money = (n: number) => formatMoneyCompact(n, cur, 1);
  const full = (n: number) => formatMoney(n, cur);
  const dims = model.dimensions.map((d) => breakdown(explore, rows, d, metric, palette));
  // A breakdown with one single group says nothing the headline does not, unless it is the one a filter was chosen from.
  const breakdowns = dims.filter((b) => b.items.length > 1 || b.dim in filters);

  const win = model.outcomePath ? winRateOf(rows) : null;
  const open = rows.filter((r) => r.outcome === "open");
  const won = rows.filter((r) => r.outcome === "won");
  const margin = marginOf(explore, rows, model);

  const kpis: Kpi[] = [{ label: model.many[0].toUpperCase() + model.many.slice(1), value: rows.length.toLocaleString("en-US"), note: "analysed" }];
  if (metric === "value") {
    if (model.outcomePath) {
      kpis.push({ label: "Won value", value: money(sum(won)), note: `${plural(won.length, model)} won` });
      kpis.push({ label: "Open value", value: money(sum(open)), note: `${plural(open.length, model)} open` });
    } else kpis.push({ label: `Total ${model.measure!.label.toLowerCase()}`, value: money(total), note: priced.length === rows.length ? "all with a value" : `${priced.length} of ${rows.length} with a value` });
  }
  if (win) kpis.push({ label: "Win rate", value: win.rate === null ? "—" : `${win.rate}%`, note: win.rate === null ? "nothing decided" : `${win.won} won, ${win.lost} lost` });
  if (margin) {
    kpis.push(margin.pct === null
      ? { label: "Margin", value: "—", note: "no cost recorded", tone: "warn" }
      : { label: "Margin on costed lines", value: `${margin.pct}%`, note: `${money(margin.margin)} on ${money(margin.covered)}`, tone: margin.margin < 0 ? "bad" : "good" });
    kpis.push({ label: "Value with a cost", value: `${margin.coveredPct}%`, note: `${margin.costedLines} of ${margin.pricedLines} priced lines`, ...(margin.coveredPct < 50 ? { tone: "warn" as const } : {}) });
  } else if (metric === "value" && priced.length > 1) kpis.push({ label: "Average", value: money(sum(priced) / priced.length), note: `across ${priced.length} with a value` });

  let headline: string;
  if (rows.length === 0) headline = `No ${model.many} match these filters.`;
  else if (explore.object === "tender_boq_lines") {
    const source = dims.find((d) => d.dim === "source")?.items.filter((i) => i.key !== NONE_KEY && !i.other).sort((a, b) => b.value - a.value)[0];
    headline = `${full(total)} across ${plural(rows.length, model)}${explore.parentRef ? ` of ${explore.parentRef}` : ""}.`;
    if (margin && margin.pct !== null) headline += margin.coveredPct >= 100 ? ` Margin is ${margin.pct}%, and all of it has a recorded cost.` : ` Margin is ${margin.pct}% on the ${margin.coveredPct}% of the amount that has a cost.`;
    else if (source && total > 0) headline += ` ${pct(source.value, total)}% of the amount is priced from ${source.label}.`;
  } else if (model.outcomePath && metric === "value") headline = `${money(sum(won))} won and ${money(sum(open))} open, across ${plural(rows.length, model)}.`;
  else if (metric === "value") headline = `${money(total)} across ${plural(rows.length, model)}.`;
  else {
    const top = [...(dims[0]?.items ?? [])].filter((i) => !i.other).sort((a, b) => b.count - a.count)[0];
    headline = `${plural(rows.length, model)}${top && rows.length > 1 ? `, most of them ${top.label} (${top.count})` : ""}.`;
  }

  // The question's own subject opens the answer, when the rows can speak to it.
  if (rows.length > 0 && focus === "margin" && margin && margin.pct !== null) {
    headline = `Margin is ${margin.pct}%, ${money(margin.margin)} on ${money(margin.covered)} of ${model.many} with a recorded cost. ${margin.coveredPct >= 100 ? "All of the value has a cost." : `That is ${margin.coveredPct}% of the value.`}`;
  } else if (rows.length > 0 && focus === "client") {
    const size = (i: Item) => (metric === "value" ? i.value : i.count);
    const whole = metric === "value" ? total : rows.length;
    const ranked = [...(dims.find((d) => d.dim === "client")?.items ?? [])].filter((i) => !i.other && i.key !== NONE_KEY && size(i) > 0).sort((a, b) => size(b) - size(a));
    const say = (i: Item) => (metric === "value" ? money(i.value) : plural(i.count, model));
    if (ranked.length > 0 && whole > 0) {
      headline = `${ranked[0].label} leads with ${say(ranked[0])}, ${pct(size(ranked[0]), whole)}% of ${metric === "value" ? "the value" : `the ${model.many}`}${ranked[1] ? `, followed by ${ranked[1].label} with ${say(ranked[1])}` : ""}.`;
    }
  }

  const insights: Insight[] = [];
  // A tender can sit at a closed stage while its result says otherwise; the stage chart and the won figures would then disagree.
  if (explore.object === "tenders") {
    const odd = rows.filter((r) => (r.d.stage === "awarded" && r.outcome !== "won") || (r.d.stage === "bid_lost" && r.outcome !== "lost"));
    if (odd.length > 0) {
      insights.push({ tone: "warn", text: `${odd.map((r) => r.ref ?? r.title).slice(0, 3).join(", ")}${odd.length > 3 ? ` and ${odd.length - 3} more` : ""}: the stage and the result disagree. Won, lost and win rate use the result; the stage chart uses the stage.` });
    }
  }
  const clientDim = dims.find((d) => d.dim === "client");
  if (clientDim && rows.length > 1) {
    const size = (i: Item) => (metric === "value" ? i.value : i.count);
    const whole = metric === "value" ? total : rows.length;
    const ranked = clientDim.items.filter((i) => !i.other && i.key !== NONE_KEY).sort((a, b) => size(b) - size(a));
    if (ranked.length > 1 && whole > 0) {
      insights.push({ tone: "info", text: `${ranked[0].label} holds ${pct(size(ranked[0]), whole)}% of the ${metric === "value" ? "value" : model.many}.` });
      if (ranked.length > 2) insights.push({ tone: "info", text: `The top two clients together hold ${pct(size(ranked[0]) + size(ranked[1]), whole)}%.` });
    }
  }
  const largest = [...priced].sort((a, b) => (b.v ?? 0) - (a.v ?? 0)).slice(0, 8).map((r) => ({ id: r.id, title: r.title, ref: r.ref, value: r.v ?? 0 }));
  if (metric === "value" && largest.length > 1 && total > 0) {
    insights.push({ tone: "info", text: `The largest ${model.one} is ${largest[0].title} at ${full(largest[0].value)}, ${pct(largest[0].value, total)}% of the total.` });
  }
  if (margin) {
    const losing = margin.records.filter((r) => r.margin < 0).length;
    if (losing > 0) insights.push({ tone: "warn", text: `${losing} of the thinnest ${model.many} sell below their recorded cost.` });
    if (margin.pct !== null && margin.coveredPct < 100) {
      insights.push({ tone: "warn", text: `Margin is known for ${margin.coveredPct}% of the value. The other ${full(Math.max(0, margin.total - margin.covered))} has no recorded cost, so its margin is unknown.` });
    }
    if (explore.object === "tender_boq_lines") {
      const bare = [...rows].filter((r) => !(r.cv ?? 0) && (r.v ?? 0) > 0).sort((a, b) => (b.v ?? 0) - (a.v ?? 0))[0];
      if (bare && total > 0) insights.push({ tone: "info", text: `Cost ${bare.title} next: ${full(bare.v ?? 0)}, ${pct(bare.v ?? 0, total)}% of the amount, has none.` });
    }
  }
  if (explore.cost === "failed") insights.push({ tone: "warn", text: "Cost could not be read just now, so no margin is shown. Ask again to retry." });
  if (win && win.rate !== null && win.won + win.lost < SMALL_SAMPLE) insights.push({ tone: "warn", text: `Only ${win.won + win.lost} decided here, so the win rate can swing widely.` });
  if (metric === "value" && rows.length > priced.length) {
    const n = rows.length - priced.length;
    insights.push({ tone: "warn", text: `${plural(n, model)} ${n === 1 ? "has" : "have"} no ${model.measure!.label.toLowerCase()}, so the totals leave ${n === 1 ? "it" : "them"} out.` });
  }

  const months = monthly(explore, rows, model, metric);
  return {
    headline, metric, metricLabel: metric === "value" ? model.measure!.label : `Number of ${model.many}`,
    kpis, breakdowns, months, pivot: pivotOf(explore, rows, model, metric), margin, largest, insights,
    followUps: followUps(explore, rows), focus,
    definitions: [
      ...model.definitions,
      ...(metric === "value" ? [`Amounts are added in the workspace currency, ${cur.code}. A record kept in another currency is not converted.`] : []),
      ...(months && months.dated < months.total ? [`The monthly chart holds ${months.dated} of ${months.total}: the rest have no date in the last ${MONTHS_SHOWN} months.`] : []),
    ],
    analysed: rows.length,
  };
}
