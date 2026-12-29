import type { Card, Option } from "../modules/cardTypes";
import type { BuildingView, FloorCard, FloorView, ItemDetail } from "../modules/buildingView";
import { FLOORS } from "../modules/floors";
import type { ItemState } from "../modules/state";

export const ITEM_STATES: ItemState[] = ["na", "off", "shared", "asks", "ready", "loading", "loaded", "refused", "hand", "checked", "unread", "wait"];

// Made-up companies only: Source Co, North Co, South Co.
const TOTAL: Record<string, number> = { fnd: 14, gl: 46, tax: 18, inv: 23, hr: 11, ar: 37, ap: 34, fa: 24, cash: 21, pma: 29, wf: 5, budget: 18 };

export const floorCards = (over: Partial<Record<string, Partial<FloorCard>>> = {}): FloorCard[] =>
  FLOORS.map((f) => ({
    id: f.id, label: f.label, short: f.short, level: f.level, lane: f.lane, available: true, total: TOTAL[f.id], ready: 0, loaded: 0, open: 0, hand: 0, state: "empty" as const, may_load: false,
    ...over[f.id],
  }));

export const option = (id: string, label: string, over: Partial<Option> = {}): Option => ({ id, label, effects: [{ do: "answer", module: "ar", key: "k", value: id }], words: [label.toLowerCase()], ...over });

export const card = (over: Partial<Card> = {}): Card & { recommended: boolean } => ({
  id: "decide:ar:pp", rule: "decide", module: "ar", floor: "ar", company: null,
  title: "One receivables account for everyone, or one per customer group?", why: "Source Co uses one per group. The document says nothing.",
  options: [option("grp", "One per group, like Source Co", { sub: "Your reports keep working as they are", source: "d365" }), option("one", "One for everyone", { source: "standard" })],
  counts: { ar: 2 }, records: 0, blocks: true, later: true, recommended: true,
  ...over,
});

export const view = (over: Partial<BuildingView> = {}): BuildingView => ({
  project: { id: "p1", name: "Split Source Co into two companies", start: "copy", stage: "testing" },
  source: { code: "SRC", name: "Source Co" },
  companies: [{ code: "NEW1", name: "North Co", loaded: false }, { code: "NEW2", name: "South Co", loaded: false }],
  company: "NEW1", system: "test", floors: floorCards({ fnd: { ready: 14 }, gl: { ready: 20, open: 2 } }), total: 212, ready: 34, loaded: 0,
  card: card(), dots: { answered: 2, open: 4 }, undo: { label: "Yes, copy all 200" },
  reading: { state: "done", done: 61, lists: 61, at: "2026-12-21T09:40:00Z", wait_s: null, message: null },
  run: null, may_load: false, why_not: "One question is still open.", hand_open: 0, ai: true, needs_update: null,
  ...over,
});

export const floorView = (items = 9): FloorView => ({
  floor: floorCards({ ar: { ready: 12, open: 1, hand: 1 } }).find((f) => f.id === "ar")!, company: "NEW1",
  cards: [{ id: "decide:ar:pp", title: "One receivables account for everyone?", answered: null, may_change: true }, { id: "decide:ar:open", title: "Bring only the open invoices?", answered: "Yes, only open ones", may_change: true }],
  items: Array.from({ length: items }, (_, i) => ({
    id: `ar:i${i}`, module: "ar" as const, step: `i${i}`, label: `Item ${i + 1}`, state: (["ready", "loaded", "asks", "unread", "refused", "shared"] as const)[i % 6], how: "odata" as const, source: (["d365", "doc", "file", "standard"] as const)[i % 4],
    records: 14, new: 0, same: 14, differs: 0, left_alone: i % 2 ? 11 : 0, refused: 0, note: null, object: null,
  })),
  hand: [{ id: "h1", module: "ar", step: "h1", item: "ar:i0", label: "Posting profiles", path: "Accounts receivable > Setup", link: null, done: false, by: null, at: null }],
  not_used: [{ id: "n1", label: "Retention terms", why: "Source Co has none" }],
});

export const itemDetail = (over: Partial<ItemDetail> = {}): ItemDetail => ({
  id: "ar:terms", module: "ar", step: "terms", label: "Terms of payment", company: "NEW1", state: "ready", how: "odata", source: "d365",
  counts: { new: 1, same: 1, differs: 1, left_alone: 1, refused: 1 }, columns: [{ name: "Name", label: "Name" }, { name: "Days", label: "Days" }],
  rows: [
    { key: "N30", state: "new", values: { Name: "Net 30", Days: "30" }, message: null },
    { key: "N45", state: "refused", values: { Name: "Net 45", Days: "45" }, message: "D365 says the term does not exist." },
  ],
  more: 0, note: null, object: null, tip: null, ...over,
});
