import type { ReactNode } from "react";

type Tab = { id: string; label: string; count?: number; content: ReactNode };

/**
 * Arranges a record page's existing tabs for the Rich record header: the work first, a Related tab (the document flow as a list,
 * with whatever the page already had under "Related" beneath it), the detail tab late, Activity last. Nothing is dropped: a tab the
 * order does not name keeps its place before Activity. `rename` relabels a tab (Overview becomes Details).
 */
export function richTabs<T extends Tab>(tabs: T[], o: { order: string[]; rename?: Record<string, string>; related?: ReactNode }): Tab[] {
  let list: Tab[] = tabs.map((t) => (o.rename?.[t.id] ? { ...t, label: o.rename[t.id] } : t));
  if (o.related) {
    const had = list.find((t) => t.id === "related");
    list = had
      ? list.map((t) => (t.id === "related" ? { ...t, content: <>{o.related}{t.content}</> } : t))
      : [...list, { id: "related", label: "Related", content: o.related }];
  }
  // A tab the order does not name sits before a trailing Activity, never after it.
  const unnamed = o.order[o.order.length - 1] === "activity" ? o.order.length - 1.5 : o.order.length;
  const rank = (id: string) => { const i = o.order.indexOf(id); return i === -1 ? unnamed : i; };
  return list.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t.id) - rank(b.t.id) || a.i - b.i).map((x) => x.t);
}
