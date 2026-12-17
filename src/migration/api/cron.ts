import type { Gate } from "./deps";
import { cut } from "./http";
import { syncStage } from "./actions";
import { tick } from "../runner/tick";

export const CRON_BUDGET_MS = 50_000;
const PER_PROJECT_MS = 20_000;

export type CronResult = { tenants: number; projects: number; worked: number; errors: string[] };

/** A slice of work for every workspace with the module. One failing workspace or project never stops the others. */
export async function runCron(gate: Gate, tenants: string[], budgetMs = CRON_BUDGET_MS, nowMs: () => number = Date.now): Promise<CronResult> {
  const end = nowMs() + budgetMs;
  const out: CronResult = { tenants: 0, projects: 0, worked: 0, errors: [] };
  // A run that fills the budget must not always be the same workspace's: the start moves on by one every minute.
  const first = tenants.length ? Math.floor(nowMs() / 60_000) % tenants.length : 0;
  for (const tenantId of [...tenants.slice(first), ...tenants.slice(0, first)]) {
    if (end - nowMs() < 2000) break;
    try {
      const deps = await gate.forTenant(tenantId);
      const ids = await deps.store.projectsWithWork();
      out.tenants += 1;
      for (const id of ids) {
        const left = end - nowMs();
        if (left < 2000) break;
        try {
          const r = await tick(deps.runner, id, Math.min(left, PER_PROJECT_MS));
          out.projects += 1;
          out.worked += r.worked;
          const p = await deps.store.project(id);
          if (p) await syncStage(deps, p);
        } catch (e) {
          out.errors.push(cut(`${id}: ${(e as Error).message}`, 200));
        }
      }
    } catch (e) {
      // A workspace whose tables are not there yet is simply skipped.
      out.errors.push(cut(`${tenantId}: ${(e as Error).message}`, 200));
    }
  }
  return out;
}
