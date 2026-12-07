// Production status of a drawing's elements, from the D365 read-back (erp_production_orders). Pure and client-safe: how an F&O status word
// becomes one of seven steps, which of several orders speaks for an element, and how the elements are counted. Which order belongs to which
// element is decided on the server (the item number of the element as it was pushed); this file only classifies what it is given.

import type { PillarKey } from "@/lib/theme";

export const ELEMENT_STATUS_IDS = ["created", "estimated", "scheduled", "released", "started", "finished", "ended"] as const;
export type ElementStatusId = (typeof ELEMENT_STATUS_IDS)[number];
/** The seven steps, "other" (a status word this list does not know) and "none" (no production order found for the element). */
export type ElementStatusKey = ElementStatusId | "other" | "none";

/** Every colour comes from a theme tone; the label and the glyph always travel with it, so colour is never the only signal. */
export const ELEMENT_STATUS_STYLE: Record<ElementStatusKey, { label: string; tone: PillarKey; icon: string }> = {
  created: { label: "Created", tone: "blue", icon: "○" },
  estimated: { label: "Estimated", tone: "purple", icon: "◔" },
  scheduled: { label: "Scheduled", tone: "amber", icon: "◑" },
  released: { label: "Released", tone: "teal", icon: "◕" },
  started: { label: "Started", tone: "purple", icon: "▶" },
  finished: { label: "Reported finished", tone: "green", icon: "✓" },
  ended: { label: "Completed", tone: "green", icon: "■" },
  other: { label: "Other status", tone: "blue", icon: "?" },
  none: { label: "No production order", tone: "blue", icon: "–" },
};

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIASES: Record<ElementStatusId, string[]> = {
  created: ["created"],
  estimated: ["estimated"],
  scheduled: ["scheduled"],
  released: ["released"],
  started: ["started", "startedup"],
  finished: ["reportedfinished", "reportedasfinished", "finished"],
  ended: ["ended", "completed"],
};

/** The step an F&O status word stands for, or "other". */
export function statusIdOf(raw: string | null | undefined): ElementStatusId | "other" {
  if (!raw) return "other";
  const n = norm(raw);
  for (const id of ELEMENT_STATUS_IDS) if (ALIASES[id].includes(n)) return id;
  return "other";
}

/** The one status that speaks for an element with several orders: the step furthest back among the orders still open (what still has to happen); only when every order is ended is the element ended. */
export function pickStatus(raws: readonly (string | null | undefined)[]): ElementStatusKey {
  if (raws.length === 0) return "none";
  const ids = raws.map(statusIdOf);
  const open = ids.filter((i) => i !== "ended");
  if (open.length === 0) return "ended";
  const known = open.filter((i) => i !== "other") as ElementStatusId[];
  if (known.length === 0) return "other";
  return known.reduce((a, b) => (ELEMENT_STATUS_IDS.indexOf(a) <= ELEMENT_STATUS_IDS.indexOf(b) ? a : b));
}

export type OrderStatusRow = { item_ref: string | null; status: string | null };

/** Orders grouped by item number, compared without case or surrounding spaces. */
export function ordersByItem(orders: readonly OrderStatusRow[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const o of orders) {
    const k = (o.item_ref ?? "").trim().toUpperCase();
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(o.status ?? ""); else out.set(k, [o.status ?? ""]);
  }
  return out;
}

export type StatusCounts = Record<ElementStatusKey, number>;
export const emptyCounts = (): StatusCounts => ({ created: 0, estimated: 0, scheduled: 0, released: 0, started: 0, finished: 0, ended: 0, other: 0, none: 0 });

/** The status of each element (by id) and the count per status. `keysOf` gives the item numbers an element can have in the ERP (the pushed number, first). */
export function classifyElements(elements: readonly { id: string; element_code: string | null }[], orders: Map<string, string[]>, keysOf: (code: string) => string[]): { byId: Record<string, ElementStatusKey>; counts: StatusCounts } {
  const byId: Record<string, ElementStatusKey> = {};
  const counts = emptyCounts();
  for (const e of elements) {
    const code = (e.element_code ?? "").trim();
    let found: string[] = [];
    if (code) for (const k of keysOf(code)) { const hit = orders.get(k.toUpperCase()); if (hit) { found = hit; break; } }
    const key = pickStatus(found);
    byId[e.id] = key;
    counts[key] += 1;
  }
  return { byId, counts };
}

export type ElementStatusAnswer = {
  /** false while migration 0270 is pending, or the ERP read-back is not set up: the elements are shown uncoloured. */
  available: boolean;
  /** When the read-back last looked (ISO), null when unknown. */
  asOf: string | null;
  byId: Record<string, ElementStatusKey>;
  counts: StatusCounts;
};
