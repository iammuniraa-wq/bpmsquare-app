// What the conversation opens with. PURE: only questions about lists the caller may query.

/** The conversation screen is on for every workspace with Talk to data; only a literal false in features.talk_v2 brings the old panel back. */
export const talkV2On = (features: object | null | undefined): boolean => (features as Record<string, unknown> | null | undefined)?.talk_v2 !== false;

export function talkStarters(may: (object: string) => boolean): string[] {
  const all: [string, string][] = [
    ["tenders", "How are our tenders doing?"],
    ["tenders", "Which clients give us the most tender value?"],
    ["tenders", "What margin do we have on our tenders?"],
    ["opportunities", "How is our pipeline doing?"],
    ["cases", "How are our service cases doing?"],
    ["quotations", "Quotes by status this year"],
    ["invoices", "Total outstanding invoice value"],
  ];
  // A tender workspace opens on its tenders only: the questions that get a full answer.
  if (may("tenders")) return all.filter(([object]) => object === "tenders").map(([, q]) => q);
  const out = all.filter(([object]) => may(object)).map(([, q]) => q);
  return [...out.slice(0, 4), "How is my business doing?"];
}
