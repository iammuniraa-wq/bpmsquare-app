import type { FieldRule, Metric, ObjectId, RecordRow, Store } from "../contract";
import { METRICS } from "../contract";
import { METRIC_OBJECT, totalsFromRaw } from "../engine/totals";
import { sum } from "../engine/decimal";

const PAGE = 2000;

/**
 * The old side of a total, where the old system gives no separate one (files, an online metric outside the pack's ownTotals, a bridge pack without
 * totalSql): the sum of the rows read of that company, as they came, with the amount columns chosen on the Fields tab. Saved by OLD company.
 * 0 when the object was read and has no rows; nothing is saved for an object never read. Run it again when the rows or the amount rules change.
 */
export async function controlFromRows(store: Store, projectId: string, object: ObjectId, opts: { companies?: readonly string[]; metrics?: readonly Metric[] } = {}): Promise<void> {
  const metrics = (opts.metrics ?? METRICS).filter((m) => METRIC_OBJECT[m] === object);
  if (!metrics.length) return;
  const row = (await store.objects(projectId)).find((o) => o.object === object);
  const fields: FieldRule[] = row?.fields ?? [];
  const companies = opts.companies ?? (await store.companies(projectId)).filter((c) => c.mode !== "skip").map((c) => c.old_code);
  for (const company of companies) {
    const parts = new Map(metrics.map((m) => [m, [] as number[]]));
    let after: string | null = null;
    let seen = 0;
    for (;;) {
      const page: RecordRow[] = await store.records(projectId, { object, old_company: company, after, limit: PAGE });
      seen += page.length;
      const totals = totalsFromRaw(object, fields, page.map((r) => r.raw));
      for (const m of metrics) {
        const v = totals[m];
        if (typeof v === "number") parts.get(m)?.push(v);
      }
      if (page.length < PAGE) break;
      after = page[page.length - 1].id;
    }
    if (!seen && !row?.read_at) continue;
    await store.saveTotals(projectId, null, metrics.map((m) => ({ metric: m, company, old_amount: sum(parts.get(m) ?? []), new_amount: null })));
  }
}
