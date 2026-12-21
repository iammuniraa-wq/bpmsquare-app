import type { RequirementLine } from "./itemRequirements";

// From the production plan to the item requirements. PURE. D365 keeps one requirement per item, table and day, each with its own production order,
// so the plan's pieces are gathered the same way. The plan owns the lines it wrote until they are sent; a sent line is never changed from here.

export type PlannedPiece = { sku: string; plan_date: string; table: string | null; bay: string | null };
export type PlanLine = Pick<RequirementLine, "id" | "sku" | "qty" | "plan_date" | "table_ref" | "bay_ref" | "status"> & { from_plan: boolean };
export type LineValues = { qty: number; plan_date: string | null; table_ref: string | null; bay_ref: string | null; from_plan: boolean };
export type PlanChange =
  | { kind: "delete"; id: string; sku: string }
  | { kind: "update"; id: string; sku: string; set: LineValues }
  | { kind: "insert"; sku: string; set: LineValues };
export type PlanResult = { changes: PlanChange[]; /** Sent lines whose place or day in the plan is no longer the one that was sent. */ moved: string[] };

type Group = { plan_date: string; table_ref: string | null; bay_ref: string | null; qty: number };
const keyOf = (x: { plan_date: string | null; table_ref: string | null; bay_ref: string | null }) => [x.plan_date ?? "", x.table_ref ?? "", x.bay_ref ?? ""].join("|").toLowerCase();
const sum = (l: readonly { qty: number }[]) => l.reduce((a, x) => a + x.qty, 0);
const same = (l: PlanLine, v: LineValues) => l.qty === v.qty && keyOf(l) === keyOf(v) && l.from_plan === v.from_plan;

function gather(pieces: readonly PlannedPiece[]): Group[] {
  const by = new Map<string, Group>();
  for (const p of pieces) {
    const g = { plan_date: p.plan_date, table_ref: p.table, bay_ref: p.bay, qty: 0 };
    const k = keyOf(g), have = by.get(k) ?? g;
    have.qty++;
    by.set(k, have);
  }
  return [...by.values()].sort((a, b) => a.plan_date.localeCompare(b.plan_date) || (a.table_ref ?? "").localeCompare(b.table_ref ?? "", undefined, { numeric: true }));
}

/** Takes `n` pieces off the groups, the earliest first. */
function takeOff(groups: Group[], n: number): Group[] {
  return groups.map((g) => { const t = Math.min(g.qty, Math.max(0, n)); n -= t; return { ...g, qty: g.qty - t }; }).filter((g) => g.qty > 0);
}

function forItem(sku: string, lines: readonly PlanLine[], pieces: readonly PlannedPiece[], itemPieces: number | null): PlanResult {
  const sent = lines.filter((l) => l.status === "sent"), open = lines.filter((l) => l.status !== "sent");
  if (!pieces.length && !open.some((l) => l.from_plan)) return { changes: [], moved: sent.filter((l) => l.from_plan).map((l) => l.id) };

  // What was sent already is not asked for twice: first where it stands, then the pieces that moved after they were sent, then the item's own count.
  let groups = gather(pieces);
  const moved: string[] = [];
  let away = 0;
  for (const l of sent) {
    const g = groups.find((x) => keyOf(x) === keyOf(l)), t = Math.min(g?.qty ?? 0, l.qty);
    if (g) g.qty -= t;
    if (l.from_plan && t < l.qty) { moved.push(l.id); away += l.qty - t; }
  }
  groups = takeOff(groups.filter((g) => g.qty > 0), away);
  if (itemPieces !== null) groups = takeOff(groups, sum(groups) + sum(sent) - itemPieces);

  // The demand stays what it was: planning a piece moves it from the open rest to its own line, taking it off the plan moves it back.
  const demand = Math.max(sum(groups), sum(open));
  let rest = Math.round((demand - sum(groups)) * 1000) / 1000;

  const changes: PlanChange[] = [];
  const free = new Set(open);
  const put = (l: PlanLine, set: LineValues) => { free.delete(l); if (!same(l, set)) changes.push({ kind: "update", id: l.id, sku, set }); };

  const left: Group[] = [];
  for (const g of groups) {
    const hit = [...free].find((l) => l.from_plan && keyOf(l) === keyOf(g)) ?? [...free].find((l) => keyOf(l) === keyOf(g));
    if (hit) put(hit, { ...g, from_plan: true }); else left.push(g);
  }
  // The rest stays on the lines people keep, with their own day, table and bay.
  const users = [...free].filter((l) => !l.from_plan);
  users.forEach((l, i) => {
    if (rest <= 0) return;
    const qty = i === users.length - 1 || l.qty >= rest ? rest : l.qty;
    rest = Math.round((rest - qty) * 1000) / 1000;
    put(l, { qty, plan_date: l.plan_date, table_ref: l.table_ref, bay_ref: l.bay_ref, from_plan: false });
  });
  const blank: LineValues = { qty: rest, plan_date: null, table_ref: null, bay_ref: null, from_plan: false };
  const targets: LineValues[] = [...left.map((g) => ({ ...g, from_plan: true })), ...(rest > 0 ? [blank] : [])];
  for (const set of targets) {
    const reuse = [...free][0];
    if (reuse) put(reuse, set); else changes.push({ kind: "insert", sku, set });
  }
  for (const l of free) changes.push({ kind: "delete", id: l.id, sku });
  return { changes, moved };
}

/**
 * What has to change so the open lines say what the plan says. An item without a line is not on the list yet (its drawing was not pushed), and one the
 * plan never touched is left exactly as it is. Deletes come first and
 * inserts last, so the one-line-per-place key is never broken on the way.
 */
export function planChanges(lines: readonly PlanLine[], pieces: readonly PlannedPiece[], itemPieces: ReadonlyMap<string, number>): PlanResult {
  const skus = [...new Set(lines.map((l) => l.sku))].sort();
  const changes: PlanChange[] = [], moved: string[] = [];
  for (const sku of skus) {
    const r = forItem(sku, lines.filter((l) => l.sku === sku), pieces.filter((p) => p.sku === sku), itemPieces.get(sku) ?? null);
    changes.push(...r.changes);
    moved.push(...r.moved);
  }
  const rank = { delete: 0, update: 1, insert: 2 } as const;
  return { changes: changes.sort((a, b) => rank[a.kind] - rank[b.kind]), moved };
}
