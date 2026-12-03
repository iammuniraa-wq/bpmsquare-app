// "Adapt tabs": a workspace admin chooses which tabs a record page shows. PURE, so the pages, the panel, the route and the tests share
// one rule. The choice is one row per object in page_layouts (layout = the ids of the HIDDEN tabs), so a tab added later shows by default.
// Hiding is tidiness, not access control: a hidden tab still opens when a button or a link leads to it, and shows in the strip while it
// is open, so no "Submit bid" or "Fix" button ever leads nowhere.

export const ADAPT_TAB_IDS = {
  tender_tabs: ["breakdown", "boq", "costing", "technical", "bid", "interactions", "room", "competitors"],
  contract_project_tabs: ["budget", "wbs", "buyout", "variations", "invoicing", "revisions", "handover", "activity"],
} as const;

export type AdaptTabsObject = keyof typeof ADAPT_TAB_IDS;

/** Always shown: the page opens on it. */
export const LOCKED_TAB = "overview";

export const isAdaptTabsObject = (object: string): object is AdaptTabsObject => Object.prototype.hasOwnProperty.call(ADAPT_TAB_IDS, object);

/** What was stored or sent, reduced to this object's own tab ids, each once. The locked tab is never among them. */
export function cleanHiddenTabs(object: AdaptTabsObject, raw: unknown): string[] {
  const asked = new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  return (ADAPT_TAB_IDS[object] as readonly string[]).filter((id) => asked.has(id));
}

/** The tabs of the strip: every one that is not hidden, plus the open one. */
export function shownTabs<T extends { id: string }>(tabs: readonly T[], hidden: readonly string[], activeId?: string | null): T[] {
  return tabs.filter((t) => t.id === LOCKED_TAB || t.id === activeId || !hidden.includes(t.id));
}
