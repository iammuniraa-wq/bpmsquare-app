// Which product each Inventory item becomes when a workspace switches logistics on (design section 13). Pure and repeatable:
// an item already linked is left alone, a unique SKU match is linked, no match creates a product, and a doubtful match is
// reported for the admin to fix.

export type TakeoverItem = { id: string; sku: string | null; name: string; product_id: string | null };
export type TakeoverProduct = { id: string; sku: string | null };

export type TakeoverPlan<T extends TakeoverItem> = {
  linked: T[];
  link: { item: T; productId: string }[];
  create: T[];
  ambiguous: T[];
};

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function planTakeover<T extends TakeoverItem>(items: readonly T[], products: readonly TakeoverProduct[]): TakeoverPlan<T> {
  const bySku = new Map<string, string[]>();
  for (const p of products) {
    const k = norm(p.sku);
    if (k) bySku.set(k, [...(bySku.get(k) ?? []), p.id]);
  }
  const taken = new Set(items.map((i) => i.product_id).filter(Boolean) as string[]);
  const itemSkus = new Map<string, number>();
  for (const i of items) if (!i.product_id && norm(i.sku)) itemSkus.set(norm(i.sku), (itemSkus.get(norm(i.sku)) ?? 0) + 1);

  const plan: TakeoverPlan<T> = { linked: [], link: [], create: [], ambiguous: [] };
  for (const item of items) {
    if (item.product_id) { plan.linked.push(item); continue; }
    const k = norm(item.sku);
    const matches = k ? bySku.get(k) ?? [] : [];
    if ((k && (itemSkus.get(k) ?? 0) > 1) || matches.length > 1 || (matches.length === 1 && taken.has(matches[0]))) plan.ambiguous.push(item);
    else if (matches.length === 1) plan.link.push({ item, productId: matches[0] });
    else plan.create.push(item);
  }
  return plan;
}
