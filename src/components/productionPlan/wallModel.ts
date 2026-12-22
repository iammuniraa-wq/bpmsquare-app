import { isDown, tableLabel } from "@/lib/productionPlan/rules";
import type { PlanEntry, PlanItem, PlanMould, Suggestion } from "@/lib/productionPlan/types";

// What each cell of the wall shows, as plain text tokens, so a cell that did not change is not drawn again.

export type Row = { key: string; label: string; numbered: boolean; moulds: PlanMould[] };
export type Seg = { tok: string; lens: string; drag: string; label: string; sub: string };
export type CellModel = { id: string; mould: string; day: string; segs: Seg[]; flags: string; first: boolean; span: number; sig: string };

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** One row per casting table, its moulds side by side (A, B, ...); a mould with no table number gets a row of its own, named. */
export function wallRows(moulds: readonly PlanMould[]): { rows: Row[]; slots: number } {
  const tables = new Map<number, PlanMould[]>(), loose: PlanMould[] = [];
  for (const m of moulds) {
    if (m.board !== "precast" || !m.active) continue;
    if (m.table_no === null) loose.push(m);
    else tables.set(m.table_no, [...(tables.get(m.table_no) ?? []), m]);
  }
  const rows: Row[] = [...tables].sort((a, b) => a[0] - b[0]).map(([n, list]) => ({ key: `t${n}`, label: tableLabel(n, list), numbered: true, moulds: list.sort((a, b) => natural.compare(a.slot ?? "", b.slot ?? "") || a.sort_order - b.sort_order) }));
  loose.sort((a, b) => a.sort_order - b.sort_order || natural.compare(a.name, b.name));
  for (const m of loose) rows.push({ key: m.id, label: m.name, numbered: false, moulds: [m] });
  return { rows, slots: Math.max(1, ...rows.map((r) => (r.numbered ? r.moulds.length : 1))) };
}

const TOK = { planned: "plan", released: "sent", cast: "cast", repair: "repair" } as const;

export type CellCtx = {
  entries: ReadonlyMap<string, PlanEntry[]>; suggestions: ReadonlyMap<string, Suggestion[]>; moving: ReadonlySet<string>; closed: ReadonlySet<string>;
  today: string; itemById: ReadonlyMap<string, PlanItem>; visible: (i: PlanItem | undefined) => boolean; names: boolean;
};

export function cellOf(m: PlanMould, day: string, c: CellCtx, first: boolean, span: number, cur: boolean): CellModel {
  const k = `${m.id}|${day}`, closed = c.closed.has(day), down = isDown(m, day);
  const segs: Seg[] = [];
  for (const e of c.entries.get(k) ?? []) {
    const i = c.itemById.get(e.element_item_id);
    segs.push({
      tok: TOK[e.status] + (c.visible(i) ? "" : " dim") + (c.moving.has(e.id) ? " leaving" : ""), lens: `${e.element_item_id}|${e.piece_no}|${e.id}|`,
      drag: e.status === "planned" ? `entry:${e.id}` : "", label: c.names ? e.sku : "", sub: c.names && i ? `${e.piece_no}/${i.pieces}` : "",
    });
  }
  for (const s of c.suggestions.get(k) ?? []) {
    const i = c.itemById.get(s.element_item_id);
    segs.push({ tok: `ghost${c.visible(i) ? "" : " dim"}`, lens: `${s.element_item_id}||${s.entry_id ?? ""}|${s.key}`, drag: "", label: c.names ? i?.sku ?? "" : "", sub: "" });
  }
  const free = closed || down ? 0 : Math.max(0, m.casts_per_day - segs.length);
  for (let n = 0; n < free; n++) segs.push({ tok: "free", lens: "", drag: "", label: "", sub: "" });
  if (!segs.length) segs.push({ tok: closed ? "closed" : "down", lens: "", drag: "", label: "", sub: "" });
  const real = segs.some((s) => s.lens);
  const flags = [down && "isdown", closed && "closed", day <= c.today && !real && "past", cur && "cur"].filter(Boolean).join(" ");
  return { id: k, mould: m.id, day, segs, flags, first, span, sig: `${flags}|${first}|${span}|${segs.map((s) => `${s.tok}~${s.lens}~${s.drag}~${s.label}~${s.sub}`).join(";")}` };
}
