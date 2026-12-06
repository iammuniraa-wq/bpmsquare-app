import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PAGE_SIZE, readAllPages } from "@/lib/pagedRead";

// The one way a scheduled job walks the workspaces (bpmsquarecore.md section 0, rule 2): each runs on its own, with its
// own error handling and time limit, the longest-waiting first, and the attempt written down before the work so that a
// killed run does not put the same workspace first again. Without migration 0265 the order is shuffled instead.

export type TenantOutcome<R> = { id: string; ok: true; value: R } | { id: string; ok: false; error: string };

const TABLE = "cron_tenant_runs";

export async function runPerTenant<T, R>(items: T[], opts: {
  /** Stable name of the scheduled job; the waiting order is kept per job. */
  job: string;
  idOf: (item: T) => string;
  /** `deadline` (epoch ms) is when this workspace's turn ends: pass it on to anything that retries or loops. */
  run: (item: T, ctx: { deadline: number }) => Promise<R>;
  /** No workspace is started after this much of the run has passed. Keep it under the route's maxDuration. */
  budgetMs: number;
  /** The most one workspace may take. */
  tenantMs: number;
  concurrency?: number;
  admin?: SupabaseClient | null;
  /** Asked before each start. `budgetMs` is the hard end of the run, so "nothing new after X" and "at most N" go here. */
  shouldStart?: () => boolean;
  /** The job's own "last served" stamp (ISO, "" = never): breaks ties, and keeps the order while 0265 is not run. */
  waitingSince?: (item: T) => string;
}): Promise<{ outcomes: TenantOutcome<R>[]; notStarted: string[] }> {
  const end = Date.now() + opts.budgetMs;
  const queue = await longestWaitingFirst(items, opts);
  const outcomes: TenantOutcome<R>[] = [];

  const worker = async () => {
    while (queue.length > 0 && end - Date.now() > 0 && (opts.shouldStart?.() ?? true)) {
      const item = queue.shift()!;
      const id = opts.idOf(item);
      const startedAt = new Date().toISOString();
      await record(opts.admin, { job: opts.job, tenant_id: id, started_at: startedAt, finished_at: null, error: null });
      const ms = Math.max(1, Math.min(opts.tenantMs, end - Date.now()));
      let error: string | null = null;
      try {
        const value = await within(ms, () => opts.run(item, { deadline: Date.now() + ms }));
        outcomes.push({ id, ok: true, value });
      } catch (e) {
        error = ((e as Error)?.message || String(e)).slice(0, 500);
        outcomes.push({ id, ok: false, error });
        console.error(`cron ${opts.job}: workspace ${id}: ${error}`);
      }
      await record(opts.admin, { job: opts.job, tenant_id: id, started_at: startedAt, finished_at: new Date().toISOString(), error });
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));
  return { outcomes, notStarted: queue.map(opts.idOf) };
}

function within<R>(ms: number, work: () => Promise<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`stopped after ${Math.ceil(ms / 1000)}s`)), ms);
    Promise.resolve()
      .then(work)
      .then(
        (value) => { clearTimeout(timer); resolve(value); },
        (e) => { clearTimeout(timer); reject(e); },
      );
  });
}

async function longestWaitingFirst<T>(items: T[], opts: { job: string; idOf: (item: T) => string; admin?: SupabaseClient | null; waitingSince?: (item: T) => string }): Promise<T[]> {
  const shuffled = items.map((item) => ({ item, tie: Math.random() })).sort((a, b) => a.tie - b.tie).map((x) => x.item);
  const last = await lastStarted(opts.admin, opts.job);
  const key = (item: T) => `${last.get(opts.idOf(item)) ?? ""}|${opts.waitingSince?.(item) ?? ""}`;
  return shuffled.sort((a, b) => key(a).localeCompare(key(b)));
}

type RunRow = { tenant_id: string; started_at: string };

/** Empty when it cannot be read: the order is then the caller's own stamp, or shuffled. */
async function lastStarted(admin: SupabaseClient | null | undefined, job: string): Promise<Map<string, string>> {
  const empty = new Map<string, string>();
  if (!admin) return empty;
  try {
    const query = () => admin.from(TABLE).select("tenant_id, started_at").eq("job", job);
    let { data, error }: { data: unknown; error: unknown } = await query();
    // One request holds 1000 rows, one per workspace: past that, read the whole table in pages.
    if (!error && (data as RunRow[] | null)?.length === PAGE_SIZE) ({ data, error } = await readAllPages<RunRow>((from, to) => query().order("tenant_id").range(from, to)));
    if (error) return empty;
    return new Map(((data ?? []) as RunRow[]).map((r) => [r.tenant_id, r.started_at]));
  } catch {
    return empty;
  }
}

/**
 * Where a loop inside a turn should stop on its own, a little before the turn is cut off, so it can still save its
 * place. Never takes more than half of what is left.
 */
export function softDeadline(deadline: number, marginMs: number): number {
  return deadline - Math.min(marginMs, Math.max(0, (deadline - Date.now()) / 2));
}

/** Bookkeeping only: a failure to write it must not stop the work. */
async function record(admin: SupabaseClient | null | undefined, row: Record<string, unknown>): Promise<void> {
  if (!admin) return;
  try {
    await admin.from(TABLE).upsert(row, { onConflict: "job,tenant_id" });
  } catch (e) {
    console.error("cron bookkeeping:", (e as Error).message);
  }
}
