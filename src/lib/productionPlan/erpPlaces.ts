import { mouldLabel } from "./rules";
import type { PlanMould } from "./types";

// The places D365 knows: its resources ("Table" on an item requirement) and resource groups ("Bay"). Both come from the stored read-back
// (erp_production_resources, the resources entity of the D365 connection). PURE and client-safe.

export type ErpPlace = { id: string; name: string };
export type ErpPlaces = { tables: ErpPlace[]; bays: ErpPlace[] };
export type PlaceLink = { id: string; erp_id: string | null; erp_bay: string | null };

/** How a resource group is told apart from a resource in erp_production_resources. */
export const GROUP_TYPE = "Resource group";
export const groupExternalId = (id: string): string => `group|${id}`;

const byCode = (a: ErpPlace, b: ErpPlace) => a.id.localeCompare(b.id, undefined, { numeric: true });

/** Machines are tables; people and tools are not. A list read without a type keeps every resource. */
export function splitPlaces(rows: readonly { resource_ref: string; name: string | null; type: string | null }[]): ErpPlaces {
  const tables: ErpPlace[] = [], bays: ErpPlace[] = [];
  const typed = rows.some((r) => r.type && r.type !== GROUP_TYPE);
  for (const r of rows) {
    const place = { id: r.resource_ref, name: r.name?.trim() || r.resource_ref };
    if (r.type === GROUP_TYPE) bays.push(place);
    else if (!typed || /machine/i.test(r.type ?? "")) tables.push(place);
  }
  return { tables: tables.sort(byCode), bays: bays.sort(byCode) };
}

/** The place with this code as D365 writes it, or null. */
export function placeOf(list: readonly ErpPlace[], code: string | null | undefined): ErpPlace | null {
  const c = code?.trim().toLowerCase();
  return c ? list.find((p) => p.id.toLowerCase() === c) ?? null : null;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The bay a table most likely stands in: the bay the mould already names ("Bay 1" is BAY-1), else the first digit of a three-digit table number
 * (T413C stands in BAY-4). Only ever a suggestion a person sees before it is saved; null when nothing fits.
 */
export function suggestBay(table: string | null | undefined, bays: readonly ErpPlace[], mouldBay?: string | null): string | null {
  const named = mouldBay ? bays.find((b) => plain(b.id) === plain(mouldBay)) : undefined;
  if (named) return named.id;
  const digit = /^[A-Za-z]+-?(\d)\d{2}(?!\d)/.exec(table?.trim() ?? "")?.[1];
  if (!digit) return null;
  const hits = bays.filter((b) => /^[a-z]+(\d+)$/.exec(plain(b.id))?.[1] === digit);
  return hits.length === 1 ? hits[0].id : null;
}

export type RangeInput = { kind: "tables" | "lines"; from: number; to: number; first: string };
export type RangeResult = { links: PlaceLink[]; /** Moulds whose D365 place is not in the list: "14B (T314B)". */ missing: string[]; error?: string };

/**
 * Links a run of moulds to a run of D365 places: tables 1 to 42 from T301 gives 1A = T301A, 1B = T301B, 2A = T302A … Hollow-core lines count in
 * their own order (line 1 = the first line on the board) from BED-01. A place D365 does not have is left out and named, never made up.
 */
export function rangeLinks(moulds: readonly PlanMould[], r: RangeInput, places: ErpPlaces): RangeResult {
  const m = /^(.*?)(\d+)$/.exec(r.first.trim());
  if (!m) return { links: [], missing: [], error: "The first D365 table ends with its number, for example T301" };
  if (!(r.from >= 1 && r.to >= r.from)) return { links: [], missing: [], error: "Say the first and the last number, the last not before the first" };
  const [, prefix, digits] = m, start = Number(digits);
  const code = (n: number) => `${prefix}${String(start + n - r.from).padStart(digits.length, "0")}`;
  const numbered = r.kind === "tables"
    ? moulds.filter((x) => x.board === "precast" && x.table_no !== null).map((x) => ({ x, n: x.table_no as number }))
    : moulds.filter((x) => x.board === "hollow_core").sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)).map((x, i) => ({ x, n: i + 1 }));
  const links: PlaceLink[] = [], missing: string[] = [];
  for (const { x, n } of numbered) {
    if (n < r.from || n > r.to) continue;
    const want = `${code(n)}${r.kind === "tables" ? x.slot ?? "" : ""}`;
    const hit = placeOf(places.tables, want);
    if (!hit) { missing.push(`${mouldLabel(x)} (${want})`); continue; }
    links.push({ id: x.id, erp_id: hit.id, erp_bay: suggestBay(hit.id, places.bays, x.bay) });
  }
  if (!links.length && !missing.length) return { links, missing, error: r.kind === "tables" ? "No casting table has a number in that range" : "No hollow-core line has a number in that range" };
  return { links, missing };
}

/** D365 tables that more than one mould claims. */
export function sharedTables(moulds: readonly Pick<PlanMould, "erp_id">[]): string[] {
  const seen = new Map<string, number>();
  for (const m of moulds) if (m.erp_id) seen.set(m.erp_id, (seen.get(m.erp_id) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id).sort();
}

export type PlantRow = {
  /** The mould already standing for this D365 place, or null for a new one. */
  id: string | null;
  name: string; board: "precast" | "hollow_core"; table_no: number | null; slot: string | null; bay: string | null;
  erp_id: string; erp_bay: string | null; sort_order: number;
};
export type PlantFromErp = { rows: PlantRow[]; /** Numbered tables and hollow-core lines that D365 does not have: switched off, never deleted. */ off: string[] };

const TABLE_RE = /^T(\d{1,4})([A-Z]{0,2})$/i;
const BED_RE = /^BED-?\d{1,3}$/i;

/**
 * The plant as D365 has it: every casting table (T301A = table 301, mould A) and every casting bed (BED-01) becomes a mould named exactly as D365
 * names it, with the bay of its code (T413C stands in BAY-4, a bed in BAY-1). A mould already linked to, or named as, that place keeps its id, so
 * what is planned on it stays. Numbered tables and lines that are not D365 places are switched off; other moulds are left alone.
 */
export function plantFromErp(places: ErpPlaces, moulds: readonly PlanMould[]): PlantFromErp {
  const byKey = new Map<string, PlanMould>();
  for (const m of moulds) { byKey.set(m.name.trim().toLowerCase(), m); }
  for (const m of moulds) if (m.erp_id) byKey.set(m.erp_id.trim().toLowerCase(), m);
  const bed1 = places.bays.find((b) => plain(b.id) === "bay1")?.id ?? null;
  const rows: PlantRow[] = [], taken = new Set<string>();
  const tables = places.tables.map((p) => ({ p, t: TABLE_RE.exec(p.id) })).filter((x) => x.t)
    .sort((a, b) => Number(a.t![1]) - Number(b.t![1]) || a.t![2].localeCompare(b.t![2]));
  tables.forEach(({ p, t }, i) => {
    const hit = byKey.get(p.id.toLowerCase()) ?? null, bay = suggestBay(p.id, places.bays);
    if (hit) taken.add(hit.id);
    rows.push({ id: hit?.id ?? null, name: p.id, board: "precast", table_no: Number(t![1]), slot: t![2].toUpperCase() || null, bay, erp_id: p.id, erp_bay: bay, sort_order: i });
  });
  places.tables.filter((p) => BED_RE.test(p.id)).forEach((p, i) => {
    const hit = byKey.get(p.id.toLowerCase()) ?? null;
    if (hit) taken.add(hit.id);
    rows.push({ id: hit?.id ?? null, name: p.id, board: "hollow_core", table_no: null, slot: null, bay: bed1, erp_id: p.id, erp_bay: bed1, sort_order: 1000 + i });
  });
  const off = moulds.filter((m) => m.active && !taken.has(m.id) && ((m.board === "precast" && m.table_no !== null) || m.board === "hollow_core")).map((m) => m.id);
  return { rows, off };
}
