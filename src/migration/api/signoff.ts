import type { ObjectId, ProjectRow, RecordRow } from "../contract";
import { same, sum } from "../engine/decimal";
import { defsFor } from "../modules/copyDefs";
import type { ApiDeps } from "./deps";
import { reconOf } from "./moduleSteps";

// The comparisons that stand before the sign-off (section 10.3 of docs/design/migration-2050.md), made from what is loaded and what the old system said,
// with no figure typed in by anyone. A typed figure only adds a per-currency line to the receivables comparison.

async function loadedRecords(deps: ApiDeps, projectId: string, object: ObjectId): Promise<RecordRow[]> {
  const out: RecordRow[] = [];
  let after: string | null = null;
  for (;;) {
    const page: RecordRow[] = await deps.store.records(projectId, { object, states: ["ready", "loaded"], after, limit: 1000 });
    out.push(...page);
    if (page.length < 1000) return out;
    after = page[page.length - 1].id;
  }
}

const n = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);

/** Debit equals credit in what is loaded, and each side equals what the old system gave when it gave a figure. */
export async function trialBalanceMatches(deps: ApiDeps, p: ProjectRow): Promise<boolean> {
  const rows = (await loadedRecords(deps, p.id, "ledger_balances")).filter((r) => r.data);
  // Nothing loaded is fine only when the old system had nothing either.
  if (!rows.length) return ((await deps.store.objects(p.id)).find((o) => o.object === "ledger_balances")?.total ?? 0) === 0;
  const debit = sum(rows.map((r) => n(r.data?.debit)));
  const credit = sum(rows.map((r) => n(r.data?.credit)));
  if (!same(debit, credit)) return false;
  const old = await deps.store.totals(p.id, null);
  const companies = new Set(rows.map((r) => r.new_company ?? ""));
  for (const metric of ["debit", "credit"] as const) {
    const given = old.filter((t) => t.metric === metric && t.old_amount !== null && companies.has(t.company));
    if (!given.length) continue;
    if (!same(sum(given.map((t) => t.old_amount ?? 0)), metric === "debit" ? debit : credit)) return false;
  }
  return true;
}

/** Whether every comparison that applies to this migration holds. */
export async function signoffCompared(deps: ApiDeps, p: ProjectRow): Promise<boolean> {
  const defs = defsFor(p);
  // An object the cockpit does not load (a journal of a split, a list loaded as an entity) has nothing to compare; it is on the by-hand list instead.
  const loaded = new Set(defs.flatMap((d) => d.steps.flatMap((s) => (s.kind === "object" ? [s.object] : []))));
  const included = new Set((await deps.store.objects(p.id)).filter((o) => o.included && loaded.has(o.object)).map((o) => o.object));
  if (included.has("ledger_balances") && !(await trialBalanceMatches(deps, p))) return false;
  if (included.has("customer_invoices") && deps.modules) {
    const r = await reconOf(deps, p, defs.find((d) => d.id === "ar") ?? defs[0], deps.modules);
    if (!r.can_sign) return false;
  }
  return true;
}
