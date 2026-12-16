// Which estimates the "Price with estimate" picker shows first: the ones made for this deal, then the ones for this deal's customer,
// then everything else (only on request or when searching). Pure and id-based: no names are looked at.

export type PickRow = { id: string; account_id: string | null; opportunity_id?: string | null };

export function orderEstimatePicks<T extends PickRow>(list: T[], ctx: { opportunityId?: string; accountId?: string }): { related: T[]; others: T[] } {
  const rank = (e: T) => (ctx.opportunityId && e.opportunity_id === ctx.opportunityId ? 0 : ctx.accountId && e.account_id === ctx.accountId ? 1 : 2);
  const sorted = list.map((e, i) => ({ e, i, r: rank(e) })).sort((a, b) => a.r - b.r || a.i - b.i);
  return { related: sorted.filter((x) => x.r < 2).map((x) => x.e), others: sorted.filter((x) => x.r === 2).map((x) => x.e) };
}
