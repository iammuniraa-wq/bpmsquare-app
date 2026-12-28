import type { Start } from "./cardTypes";
import type { How } from "./how";

// The state of one item in one target company (section 5.4 of docs/design/migration-2050.md). One pure function; every input is a fact the caller read.

export type ItemState = "na" | "off" | "shared" | "asks" | "ready" | "loading" | "loaded" | "refused" | "hand" | "checked" | "unread" | "wait";

export type ItemInput = {
  /** The floor is not available (its module is not built). */
  floorUnavailable: boolean;
  /** Not used: its question is answered "No", a decision switched it off, or a copy source has 0 rows and no file was placed on it. */
  off: boolean;
  how: How;
  start: Start;
  sameSystem: boolean;
  /** D365 keeps the item once for every company. */
  shared: boolean;
  /** The item has a list in D365 and a reading is needed. */
  hasList: boolean;
  /** The reading has an answer for it (the source, and this company's target). false = never read, or the list could not be read. */
  read: boolean;
  /** Every planned key was read back as the same (or kept by a decision). */
  loaded: boolean;
  /** An item or load job of a running run is on it. */
  loading: boolean;
  /** The last load left refused records with no decision. */
  refused: boolean;
  /** An open card covers it. */
  asks: boolean;
  /** A one-record list was read and the company has no record yet: D365 makes it when the page is opened once. */
  noRecord?: boolean;
  plan: {
    /** The plan has a source (5.5). */
    hasSource: boolean;
    /** Field checks, per-company values and references that fail. */
    problems: number;
    /** Records that differ from the target and have no decision. */
    differsOpen: number;
  };
};

export function itemState(i: ItemInput): ItemState {
  if (i.floorUnavailable) return "na";
  if (i.off) return "off";
  if (i.how === "hand") return "hand";
  // A list every company shares is already there in a copy inside one D365, whether the cockpit may write it or only checks it.
  if (i.shared && i.start === "copy" && i.sameSystem) return i.read ? "shared" : "unread";
  if (i.how === "checked") return "checked";
  if (i.hasList && !i.read) return "unread";
  if (i.noRecord && !i.loading) return "wait";
  if (i.loaded) return "loaded";
  if (i.loading) return "loading";
  if (i.refused) return "refused";
  if (i.asks) return "asks";
  const ready = i.plan.hasSource && i.plan.problems === 0 && i.plan.differsOpen === 0;
  return ready ? "ready" : "asks";
}

export type FloorCounts = { total: number; ready: number; loaded: number; hand: number };

/** Floor numbers: `total` = items that are not na, off or by hand; `ready` counts ready, loading, loaded, shared and checked-and-there; `loaded` counts loaded, shared and checked-and-there. */
export function floorCounts(states: readonly { state: ItemState; there?: boolean }[]): FloorCounts {
  const out: FloorCounts = { total: 0, ready: 0, loaded: 0, hand: 0 };
  for (const s of states) {
    if (s.state === "hand") { out.hand += 1; continue; }
    if (s.state === "na" || s.state === "off") continue;
    out.total += 1;
    const there = s.state === "checked" && s.there === true;
    if (s.state === "ready" || s.state === "loading" || s.state === "loaded" || s.state === "shared" || there) out.ready += 1;
    if (s.state === "loaded" || s.state === "shared" || there) out.loaded += 1;
  }
  return out;
}
