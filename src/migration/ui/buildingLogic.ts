import type { Card, Effect, Option } from "../modules/cardTypes";
import type { BuildingView, FloorCard } from "../modules/buildingView";
import { FLOORS, type FloorId } from "../modules/floors";
import type { ItemState } from "../modules/state";
import type { SourceKind } from "../modules/types";
import { num, type Tone } from "./words";

// What the building screen decides, as pure functions: which face the right-hand side shows, what the status line says, how an option behaves.

export type Face = "update" | "floor" | "loading" | "reading" | "failed" | "card" | "hold";

/** The one thing the card column shows. Order matters: a database update, an open floor, a load, a reading, the question, then the hold button. */
export function faceOf(view: BuildingView, floorOpen: boolean): Face {
  if (view.needs_update) return "update";
  if (floorOpen) return "floor";
  if (view.run && view.run.state !== "stopped") return "loading";
  if (view.reading.state === "reading" || view.reading.state === "waiting") return "reading";
  if (view.card) return "card";
  if (view.reading.state === "failed") return "failed";
  return "hold";
}

/** "Carries on in 30 s." The wait D365 asked for, in words. */
export function waitLine(wait_s: number | null): string | null {
  if (wait_s === null || wait_s <= 0) return null;
  const when = wait_s >= 90 ? `${Math.round(wait_s / 60)} min` : `${Math.round(wait_s)} s`;
  return `D365 asks us to wait. Carries on in ${when}.`;
}

/** The big count under the building and its caption. */
export function countOf(view: Pick<BuildingView, "total" | "ready" | "loaded" | "reading">): { big: string; caption: string } {
  const loaded = view.loaded > 0;
  const n = loaded ? view.loaded : view.ready;
  const old = !loaded && view.reading.at && (view.reading.state === "old" || view.reading.state === "failed");
  return { big: `${num(n)} of ${num(view.total)}`, caption: loaded ? "in D365" : old ? "ready to load, from an older reading" : "ready to load" };
}

/** Open questions per floor, shown as pins once the first bulk question is answered. Nothing while the same-as-source card or a set-up card is the current one. */
export function pinsOf(view: Pick<BuildingView, "floors" | "card">): Partial<Record<FloorId, number>> {
  if (view.card && (view.card.rule === "same" || view.card.rule === "setup")) return {};
  const out: Partial<Record<FloorId, number>> = {};
  for (const f of view.floors) if (f.available && f.open > 0) out[f.id] = f.open;
  return out;
}

/** The status line after a view changed under the user: each floor that just became solid, said once. */
export function announce(prev: Pick<BuildingView, "floors"> | null, next: Pick<BuildingView, "floors">): string | null {
  if (!prev) return null;
  const was = new Map(prev.floors.map((f) => [f.id, f]));
  const fresh = next.floors.filter((f) => f.available && f.total > 0 && f.loaded >= f.total && (was.get(f.id)?.loaded ?? 0) < (was.get(f.id)?.total ?? 1));
  if (!fresh.length) return null;
  const names = fresh.map((f) => f.label);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `${list} ${names.length > 1 ? "are" : "is"} in D365`;
}

/** What the bar's placeholder says: an example taken from the question on screen. */
export function placeholderFor(card: Pick<Card, "options"> | null): string {
  const last = card?.options[card.options.length - 1];
  return last ? `Or say it: ${last.label.charAt(0).toLowerCase()}${last.label.slice(1)}` : "Or say what you want to do";
}

// ---- options ---------------------------------------------------------------------------------------------------------------------------

const LOCAL: ReadonlySet<Effect["do"]> = new Set(["open", "read", "sign", "company"]);
/** An option that only opens a panel, starts a reading, signs or switches company stores no decision: the screen does it and the server is not asked. */
export const isLocalOption = (o: Pick<Option, "effects">): boolean => o.effects.length > 0 && o.effects.every((e) => LOCAL.has(e.do));
/**
 * A card that has just come in takes no answer for this long. It slides in and the column re-centres, so the options move for a moment: a click or a
 * key meant for the card before would land on an option of this one. Longer than the slide (0.35 s).
 */
export const SETTLE_MS = 450;
export const settled = (shownAt: number, now: number): boolean => now - shownAt >= SETTLE_MS;
export const hasEffect = <K extends Effect["do"]>(o: Pick<Option, "effects">, kind: K): Extract<Effect, { do: K }> | undefined =>
  o.effects.find((e): e is Extract<Effect, { do: K }> => e.do === kind);

const SOURCE: Record<Exclude<SourceKind, "d365">, string> = { doc: "Document", file: "File", standard: "Standard", user: "You" };
/** The small chip on an option: where the value comes from. The company in D365 is named by its code. */
export const sourceChip = (kind: SourceKind | undefined, sourceCode: string | null): string | null =>
  !kind ? null : kind === "d365" ? sourceCode ?? "D365" : SOURCE[kind];

/** Share of "12 of 40" or a plain "12" next to "of 40": a bar when the row says what it is a share of. */
export function lookShare(value: string): { text: string; share: number | null } {
  const m = /^\s*([\d][\d.,]*)\s*(?:of|\/)\s*([\d][\d.,]*)/i.exec(value);
  if (!m) return { text: value, share: null };
  const a = Number(m[1].replace(/,/g, ""));
  const b = Number(m[2].replace(/,/g, ""));
  return { text: value, share: Number.isFinite(a) && b > 0 ? Math.max(0, Math.min(1, a / b)) : null };
}

/** The bar under a card: how many cards are done, as segments up to 14 and one continuous bar above. */
export function dotsOf(dots: { answered: number; open: number }): { total: number; answered: number; segments: boolean; label: string } {
  const total = dots.answered + dots.open;
  return { total, answered: dots.answered, segments: total > 0 && total <= 14, label: `${dots.answered} of ${total} answered` };
}

// ---- items -----------------------------------------------------------------------------------------------------------------------------

export const ITEM_PILL: Record<ItemState, { label: string; tone: Tone }> = {
  na: { label: "Not available", tone: "neutral" },
  off: { label: "Not used", tone: "neutral" },
  shared: { label: "Shared", tone: "info" },
  asks: { label: "Asks", tone: "warn" },
  ready: { label: "Ready", tone: "ok" },
  loading: { label: "Loading", tone: "info" },
  loaded: { label: "In D365", tone: "ok" },
  refused: { label: "Refused", tone: "bad" },
  hand: { label: "By hand", tone: "neutral" },
  checked: { label: "Checked", tone: "info" },
  unread: { label: "Not read", tone: "neutral" },
  wait: { label: "Open it once", tone: "warn" },
};

/** "57 of 58 lists read · 1 not given: Payment terms". Null when every list was given. */
export function notGivenLine(r: BuildingView["reading"]): string | null {
  if (!r.failed) return null;
  const names = r.not_given?.length ? `: ${r.not_given.join(", ")}` : "";
  return `${num(Math.max(0, r.done - r.failed))} of ${num(r.lists)} lists read · ${num(r.failed)} not given${names}`;
}

/** "14 same · 11 left alone": only the counts that say something, the three most telling. */
export function itemCounts(i: { records: number; new: number; same: number; differs: number; left_alone: number; refused: number }): string {
  const parts: string[] = [];
  if (i.refused) parts.push(`${num(i.refused)} refused`);
  if (i.differs) parts.push(`${num(i.differs)} differ`);
  if (i.new) parts.push(`${num(i.new)} new`);
  if (i.same) parts.push(`${num(i.same)} same`);
  if (i.left_alone) parts.push(`${num(i.left_alone)} left alone`);
  return parts.slice(0, 3).join(" · ");
}

/** The one sentence under a floor's name. */
export function floorSummary(f: Pick<FloorCard, "available" | "total" | "ready" | "loaded">): string {
  if (!f.available) return "Not available yet.";
  if (f.total > 0 && f.loaded >= f.total) return `All ${num(f.total)} items are in D365.`;
  if (f.total > 0 && f.ready >= f.total) return `All ${num(f.total)} items are ready. Nothing for you here.`;
  return `${num(f.ready)} of ${num(f.total)} items are ready.`;
}

/** The first floor that still has something to set by hand. */
export function floorWithHand(view: Pick<BuildingView, "floors">): FloorId | null {
  return view.floors.find((f) => f.hand > 0)?.id ?? null;
}

/** The outline of the building before anything is known: every floor, empty and open. */
export function skeletonFloors(): FloorCard[] {
  return FLOORS.map((f) => ({ id: f.id, label: f.label, short: f.short, level: f.level, lane: f.lane, available: true, total: 0, ready: 0, loaded: 0, open: 0, hand: 0, state: "empty" as const, may_load: false }));
}

// ---- starts, left-out answers and the split -----------------------------------------------------------------------------------------------

/** A fresh set-up or a move has nothing to read before the person has dropped the document and the files (or said there are none). */
export function needsFiles(view: Pick<BuildingView, "project" | "card" | "reading">, skipped: boolean): boolean {
  return !skipped && view.project.start !== "copy" && view.reading.state === "none" && view.card?.rule === "setup" && view.card.id.endsWith(":read");
}

/** Which rows of a card can be left out, and what leaving one out is called in the answer: a "same" card names items, a "confirm" card names `module:key`. */
export function leaveOutKind(card: Pick<Card, "rule">): "except" | "notThese" | null {
  return card.rule === "same" || card.rule === "finished" ? "except" : card.rule === "confirm" ? "notThese" : null;
}

/** The id a row is left out by: the item of a "same" row (floor rows have none), or the `module:key` a confirm row starts with. */
export function leaveOutId(card: Pick<Card, "rule">, row: { label: string; item?: string }): string | null {
  const kind = leaveOutKind(card);
  if (kind === "except") return row.item ?? null;
  if (kind === "notThese") { const k = row.label.split(" = ")[0].trim(); return k.includes(":") ? k : null; }
  return null;
}

/** "2 left out", said next to "Look inside". */
export const leftOutLine = (n: number): string | null => (n > 0 ? `${num(n)} left out` : null);

export type SplitMap = Record<string, string[]>;
/** What a field option of a split card proposes: the field and which companies each value goes to. null for an option that is not a field. */
export function splitProposal(o: Pick<Option, "effects">): { field: string; map: SplitMap } | null {
  const e = o.effects.find((x): x is Extract<Effect, { do: "assign" }> => x.do === "assign");
  return e && e.by !== "all" ? { field: e.by.field, map: e.by.map } : null;
}
/** Every value goes to at least one company, and only to companies that exist. */
export const splitComplete = (map: SplitMap, companies: readonly string[]): boolean => {
  const values = Object.keys(map);
  return values.length > 0 && values.every((v) => map[v].length > 0 && map[v].every((c) => companies.includes(c)));
};
