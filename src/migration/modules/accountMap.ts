import type { Scalar } from "../contract";
import type { Row } from "./compare";
import type { EntityDef } from "./types";

// The account map of a project: an old main account and the new one, either for every group or for one group only (an asset group). A group's own
// line wins over the line for every group. Pure. The rows are those of the map item (a file placed on it); nothing here guesses a new account, and an
// account the map does not name is never sent as it is.

export const ACCOUNT_MAP_ITEM = "gl:amap";
export const MAP_FIELDS = { old: "OldAccount", group: "Group", to: "NewAccount" } as const;

export type AccountHit = { to: string } | { conflict: string[] };
export type AccountMap = { size: number; lookup(old: string, group: string): AccountHit | null };
export type AccountMiss = { row: number; field: string; value: string; group: string; conflict?: string[] };

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const SEP = "\u0001";

/** One row may name several old accounts ("50901002; 50901004"), as a chart-of-accounts file does for merged accounts. */
export function accountMapOf(rows: readonly Row[]): AccountMap {
  const by = new Map<string, Set<string>>();
  for (const r of rows) {
    const to = text(r[MAP_FIELDS.to]);
    if (!to) continue;
    const group = text(r[MAP_FIELDS.group]).toLowerCase();
    for (const old of text(r[MAP_FIELDS.old]).split(/[;,]/).map((x) => x.trim()).filter(Boolean)) {
      const k = `${group}${SEP}${old.toLowerCase()}`;
      by.set(k, (by.get(k) ?? new Set()).add(to));
    }
  }
  return {
    size: by.size,
    lookup(old, group) {
      const g = group.trim().toLowerCase();
      for (const at of g ? [g, ""] : [""]) {
        const hit = by.get(`${at}${SEP}${old.trim().toLowerCase()}`);
        if (hit) return hit.size === 1 ? { to: [...hit][0] } : { conflict: [...hit].sort() };
      }
      return null;
    },
  };
}

/**
 * The rows with every account field translated. A display value with dimensions ("10101004-001") keeps its dimensions: the main account is its
 * first segment. `given` says a person already set that field of that row, so it stays as they set it.
 */
export function translateAccounts(rows: readonly Row[], spec: NonNullable<EntityDef["accounts"]>, map: AccountMap, given: (row: Row, field: string) => boolean): { rows: Row[]; misses: AccountMiss[] } {
  const misses: AccountMiss[] = [];
  const out = rows.map((r, n) => {
    const group = spec.group ? text(r[spec.group]) : "";
    let next: Row = r;
    for (const field of spec.fields) {
      const v = text(r[field]);
      if (!v || given(r, field)) continue;
      const at = v.indexOf("-");
      const whole = map.lookup(v, group);
      const head = !whole && at > 0 ? map.lookup(v.slice(0, at), group) : null;
      const hit = whole ?? head;
      if (hit && "to" in hit) next = { ...next, [field]: whole ? hit.to : `${hit.to}${v.slice(at)}` };
      else misses.push({ row: n, field, value: v, group, ...(hit ? { conflict: hit.conflict } : {}) });
    }
    return next;
  });
  return { rows: out, misses };
}
