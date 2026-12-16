// The tabs of a tender deal and where an old link lands (redesign, docs/design/gcc-tender-deals.md section 26). PURE.
//
// Overview | Bid breakdown | Bill of quantities | Costing | Technical bid | Bid | Interactions | Room | Competitors, in that order, and
// nothing else. "Bid breakdown" and "Technical bid" exist only with the technical_bid module (docs/design/technical-bid.md), and the kind of
// bid decides which tabs show (bidShowsTab). History is not a tab: it is a
// panel opened from the header "..." menu. The Quotes, Related, Estimates, Lines and Activity tabs are gone; a bookmark or a saved
// state that still names one lands on the nearest place instead of breaking.

export type TenderTabId = "overview" | "breakdown" | "boq" | "costing" | "technical" | "bid" | "interactions" | "room" | "competitors";
export const TENDER_TAB_ORDER: readonly TenderTabId[] = ["overview", "breakdown", "boq", "costing", "technical", "bid", "interactions", "room", "competitors"];

const OLD: Record<string, { tab: TenderTabId; history?: boolean }> = {
  tender: { tab: "overview" },
  lines: { tab: "boq" },
  estimates: { tab: "costing" },
  related: { tab: "costing" },
  bids: { tab: "bid" },
  quotes: { tab: "bid" },
  activity: { tab: "overview", history: true },
  history: { tab: "overview", history: true },
};

/** Where `raw` (a ?tab= value or a remembered tab) lands, given the tabs this deal has. A tab the deal does not have falls back to the nearest one. */
export function resolveTenderTab(raw: string | null | undefined, available: readonly TenderTabId[]): { tab: TenderTabId; history: boolean } {
  const has = (t: TenderTabId) => available.includes(t);
  const key = (raw ?? "").trim();
  let want: TenderTabId = "overview";
  let history = false;
  if ((TENDER_TAB_ORDER as readonly string[]).includes(key)) want = key as TenderTabId;
  else if (OLD[key]) { want = OLD[key].tab; history = !!OLD[key].history; }
  if (has(want)) return { tab: want, history };
  return { tab: want === "costing" && has("boq") ? "boq" : "overview", history };
}

/** The path + query of `href` with ?tab= set to `tab`; a stale boqfilter / row (they only mean something on the BOQ tab) goes with a switch away from it. */
export function tabHref(href: string, tab: string): string {
  const url = new URL(href, "http://x.invalid");
  url.searchParams.set("tab", tab);
  if (tab !== "boq") { url.searchParams.delete("boqfilter"); url.searchParams.delete("row"); }
  return url.pathname + url.search + url.hash;
}

// ---- Rich theme: eight tabs, the work first (docs/design/tender-revamp-rich-plan.md section 5.4). The functions above are untouched. ----

export type RichTenderTabId = "overview" | "breakdown" | "technical" | "boq" | "costing" | "bid" | "room" | "competitors" | "related" | "activity" | "details";
export const RICH_TENDER_TAB_ORDER: readonly RichTenderTabId[] = ["overview", "breakdown", "boq", "costing", "technical", "bid", "room", "competitors", "related", "activity", "details"];

const RICH_OLD: Record<string, RichTenderTabId> = {
  overview: "details", tender: "details",
  interactions: "activity", history: "activity",
  lines: "boq", estimates: "costing", bids: "bid", quotes: "bid",
};

/**
 * Where `raw` lands on a Rich tender, given the tabs this tender has. No tab asked for: Bill of quantities, or Bid once the tender is
 * closed. An old name (overview, interactions, history ...) lands on its new home; a tab this tender does not have falls back to the BOQ.
 */
export function resolveRichTenderTab(raw: string | null | undefined, available: readonly RichTenderTabId[], closed = false, first: RichTenderTabId = "boq"): RichTenderTabId {
  const has = (t: RichTenderTabId) => available.includes(t);
  const key = (raw ?? "").trim();
  let want: RichTenderTabId | null = null;
  // "overview" is the bid plan where the tender has one (the technical bid module), and the Details tab everywhere else.
  if ((RICH_TENDER_TAB_ORDER as readonly string[]).includes(key) && (key !== "overview" || has("overview"))) want = key as RichTenderTabId;
  else if (RICH_OLD[key]) want = RICH_OLD[key];
  if (want === null) want = closed && has("bid") ? "bid" : first;
  if (has(want)) return want;
  return has("boq") ? "boq" : available[0] ?? "details";
}
