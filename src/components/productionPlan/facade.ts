// A schematic building from the plan items of one PlanBuilding: the sides of the box, the levels as rows, the panels laid left to right with their true
// widths and heights. It is a picture made from what the items say (side, level, size), not the architect's model. Pure: no three.js, tested.

import type { PlanBuilding } from "@/lib/productionPlan/planners";
import type { Opening, PlanItem, Suggestion } from "@/lib/productionPlan/types";

export type PieceState = "none" | "planned" | "released" | "cast" | "repair" | "suggested";

export type FacadePanel = {
  itemId: string; pieceNo: number; sku: string;
  /** Metres from the face's left edge and from the floor of its row. */
  x: number; y: number; w: number; h: number; t: number;
  openings: Opening[] | null;
  /** The millimetre figures the piece was drawn from, so the same geometry is reused (null = nobody said; a default was drawn). */
  wMm: number | null; hMm: number | null; tMm: number | null;
  known: boolean;
};
export type FacadeFace = { index: 0 | 1 | 2 | 3; side: string | null; length: number; panels: FacadePanel[] };
export type FacadeRow = { level: string; y: number; h: number };

export type Facade = {
  /** Always four: 0 and 2 are opposite and as long as each other, so are 1 and 3. A face with no side has no panels and is left open. */
  faces: [FacadeFace, FacadeFace, FacadeFace, FacadeFace];
  rows: FacadeRow[];
  height: number;
  /** Length of faces 0 and 2, length of faces 1 and 3, in metres. */
  lengthA: number; lengthB: number;
  /** Items without a side, laid in lanes through the building. Drawn only when `showInner`. */
  inner: { lanes: FacadePanel[][]; items: PlanItem[] };
  showInner: boolean;
  /** Face index of each side name that is drawn. */
  sideFace: Record<string, number>;
  /** Sides beyond the fourth (by number): not drawn, named here so the screen can say so. */
  extra: string[];
  /** No item had a side: the pieces were spread over four faces and the picture says so. */
  assumed: boolean;
  /** Pieces drawn and pieces left out because of the cap. */
  shown: number; hidden: number;
};

export const DEFAULT_PANEL_W_M = 2.4;
export const DEFAULT_ROW_H_M = 3;
export const DEFAULT_THICKNESS_M = 0.2;
export const MIN_FACE_M = 6;
export const PANEL_CAP = 1500;

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byNatural = (a: string, b: string) => natural.compare(a, b);
const trailingNo = (s: string) => { const m = /(\d+)\s*$/.exec(s); return m ? Number(m[1]) : null; };

type Raw = { item: PlanItem; pieceNo: number; level: string; wMm: number | null; hMm: number | null; w: number; h: number };

const rawOf = (item: PlanItem, pieceNo: number): Raw => {
  const wMm = item.shape.width_mm && item.shape.width_mm > 0 ? item.shape.width_mm : null, hMm = item.shape.height_mm && item.shape.height_mm > 0 ? item.shape.height_mm : null;
  return { item, pieceNo, level: item.level ?? "", wMm, hMm, w: wMm ? wMm / 1000 : DEFAULT_PANEL_W_M, h: hMm ? hMm / 1000 : DEFAULT_ROW_H_M };
};

function piecesOf(items: readonly PlanItem[]): Raw[] {
  const out: Raw[] = [];
  for (const it of [...items].sort((a, b) => byNatural(a.sku, b.sku) || a.id.localeCompare(b.id)))
    for (let n = 1; n <= Math.max(0, it.pieces); n++) out.push(rawOf(it, n));
  return out;
}

/** The state of each piece of an item, piece 1 first. Suggested = the first not-planned pieces, as many as the item has suggestions that place a new piece. */
export function pieceStates(item: PlanItem, suggestions: readonly Suggestion[]): { state: PieceState; suggestionKey: string | null }[] {
  const keys = suggestions.filter((s) => s.element_item_id === item.id && !s.entry_id).map((s) => s.key);
  let k = 0;
  const map: Record<string, PieceState> = { ".": "none", p: "planned", r: "released", c: "cast", x: "repair" };
  return Array.from({ length: Math.max(0, item.pieces) }, (_, i) => {
    const st = map[item.states[i] ?? "."] ?? "none";
    if (st === "none" && k < keys.length) return { state: "suggested" as const, suggestionKey: keys[k++] };
    return { state: st, suggestionKey: null };
  });
}

type Placed = { raw: Raw; x: number; key: string };

/** Packs pieces left to right in the row of their level. `wrapAt` (a building nobody gave levels) wraps into a few rows instead of one endless one. */
function pack(list: readonly Raw[], wrapAt: number | null): { placed: Placed[]; keys: string[]; length: number } {
  const keys = new Set<string>(), placed: Placed[] = [], cursor = new Map<string, number>(), rowOf = new Map<string, number>();
  let length = 0;
  for (const r of list) {
    let row = rowOf.get(r.level) ?? 0, key = `${r.level}#${row}`, x = cursor.get(key) ?? 0;
    if (wrapAt && x > 0 && x + r.w > wrapAt) { row++; rowOf.set(r.level, row); key = `${r.level}#${row}`; x = 0; }
    keys.add(key);
    placed.push({ raw: r, x, key });
    cursor.set(key, x + r.w);
    length = Math.max(length, x + r.w);
  }
  return { placed, keys: [...keys], length };
}

export function buildFacade(b: PlanBuilding, opts: { cap?: number } = {}): Facade {
  const cap = opts.cap ?? PANEL_CAP;
  const sided = b.items.filter((i) => i.side);
  const innerItems = b.items.filter((i) => !i.side);
  const assumed = sided.length === 0 && b.items.length > 0;

  const names = [...new Set(sided.map((i) => i.side as string))].sort(byNatural);
  const kept = names.slice(0, 4), extra = names.slice(4);
  const nos = kept.map(trailingNo);
  const numbered = kept.length > 0 && nos.every((n) => n !== null && n >= 1 && n <= 4) && new Set(nos).size === nos.length;
  const sideFace: Record<string, number> = {};
  kept.forEach((s, i) => { sideFace[s] = numbered ? (nos[i] as number) - 1 : i; });

  let remaining = cap, hidden = extra.length ? sided.filter((i) => extra.includes(i.side as string)).reduce((s, i) => s + i.pieces, 0) : 0;
  const take = (list: Raw[]) => { const out = list.slice(0, remaining); hidden += list.length - out.length; remaining -= out.length; return out; };

  const perFace: Raw[][] = [[], [], [], []];
  if (assumed) {
    const all = piecesOf(b.items);
    const per = Math.max(1, Math.ceil(all.length / 4));
    all.forEach((r, i) => perFace[Math.min(3, Math.floor(i / per))].push(r));
  } else {
    for (const s of kept) perFace[sideFace[s]] = piecesOf(sided.filter((i) => i.side === s));
  }
  const innerPieces = assumed ? [] : piecesOf(innerItems);
  const faceRaw = perFace.map((f) => take(f));
  const innerRaw = take(innerPieces);

  const everyPiece = [...faceRaw.flat(), ...innerRaw];
  const levelless = everyPiece.length > 0 && everyPiece.every((r) => r.level === "");
  const wrapFor = (list: readonly Raw[]) => (levelless ? Math.max(8, Math.ceil(list.reduce((s, r) => s + r.w, 0) / Math.min(5, Math.max(1, Math.ceil(list.reduce((s, r) => s + r.w, 0) / 24))))) : null);

  // A piece nobody gave a level joins the levels the others have, in turn: a row of its own would be a storey the building does not have.
  if (!levelless) {
    const named = [...new Set(everyPiece.map((r) => r.level).filter(Boolean))].sort(byNatural);
    for (const list of [...faceRaw, innerRaw]) { let n = 0; for (const r of list) if (!r.level) r.level = named[n++ % named.length] ?? ""; }
  }

  const packs = faceRaw.map((f) => pack(f, wrapFor(f)));
  const innerPack = pack(innerRaw, null);

  // Rows: the union of the levels named anywhere, natural order, lowest first; wrapped level-less rows are numbered in the order met.
  const rowNames = new Set<string>();
  for (const p of [...packs, innerPack]) for (const l of p.keys) rowNames.add(l);
  const rowList = [...rowNames].sort(byNatural);
  const rowH = new Map<string, number>(rowList.map((l) => [l, 0]));
  for (const p of [...packs.flatMap((q) => q.placed), ...innerPack.placed]) rowH.set(p.key, Math.max(rowH.get(p.key) ?? 0, p.raw.h));
  const rows: FacadeRow[] = [];
  let y = 0;
  for (const l of rowList) { const h = (rowH.get(l) ?? 0) || DEFAULT_ROW_H_M; rows.push({ level: l.replace(/#\d+$/, ""), y, h }); y += h; }
  const rowY = new Map(rowList.map((l, i) => [l, rows[i]]));

  const lenOf = (i: number) => packs[i].length;
  const A = Math.max(MIN_FACE_M, lenOf(0), lenOf(2)), B = Math.max(MIN_FACE_M, lenOf(1), lenOf(3));
  const lengthA = lenOf(0) || lenOf(2) ? A : Math.max(A, B), lengthB = lenOf(1) || lenOf(3) ? B : Math.max(A, B);

  const panelOf = (p: Placed, scale: number): FacadePanel => {
    const r = p.raw, row = rowY.get(p.key) as FacadeRow, tMm = r.item.shape.thickness_mm && r.item.shape.thickness_mm > 0 ? r.item.shape.thickness_mm : null;
    return {
      itemId: r.item.id, pieceNo: r.pieceNo, sku: r.item.sku, x: p.x * scale, y: row.y, w: r.w * scale, h: r.h, t: tMm ? tMm / 1000 : DEFAULT_THICKNESS_M,
      openings: r.item.shape.openings, wMm: r.wMm, hMm: r.hMm, tMm, known: r.wMm !== null && r.hMm !== null,
    };
  };

  const faces = [0, 1, 2, 3].map((i) => {
    const target = i % 2 === 0 ? lengthA : lengthB, own = packs[i].length, scale = own > 0 ? target / own : 1;
    const side = Object.keys(sideFace).find((s) => sideFace[s] === i) ?? null;
    return { index: i as 0 | 1 | 2 | 3, side: assumed ? null : side, length: target, panels: packs[i].placed.map((p) => panelOf(p, scale)) };
  }) as Facade["faces"];

  // Items with no side: lanes through the building, each as long as a face.
  const lanes: FacadePanel[][] = [];
  for (const p of innerPack.placed) {
    const lane = Math.max(0, Math.floor((p.x + p.raw.w / 2) / lengthA));
    (lanes[lane] ??= []).push({ ...panelOf(p, 1), x: Math.max(0, Math.min(p.x - lane * lengthA, lengthA - p.raw.w)) });
  }
  for (let i = 0; i < lanes.length; i++) lanes[i] ??= [];

  const drawn = faces.reduce((s, f) => s + f.panels.length, 0) + lanes.reduce((s, l) => s + l.length, 0);
  return {
    faces, rows, height: y || DEFAULT_ROW_H_M, lengthA, lengthB, inner: { lanes, items: innerItems },
    showInner: lanes.length > 0 && faces.some((f) => f.panels.length > 0), sideFace, extra, assumed, shown: drawn, hidden,
  };
}
