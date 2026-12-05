import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runPerTenant, softDeadline } from "./perTenant";

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const base = { job: "test", idOf: (t: string) => t, budgetMs: 2000, tenantMs: 80, concurrency: 1 };

function fakeAdmin(rows: { tenant_id: string; started_at: string }[], error: { message: string } | null = null) {
  const written: Record<string, unknown>[] = [];
  const admin = {
    from: () => ({
      select: () => ({ eq: async () => ({ data: error ? null : rows, error }) }),
      upsert: async (row: Record<string, unknown>) => { written.push(row); return { error }; },
    }),
  } as unknown as SupabaseClient;
  return { admin, written };
}

describe("runPerTenant", () => {
  it("a workspace that throws, and one that never finishes, do not stop a healthy one", async () => {
    const { outcomes, notStarted } = await runPerTenant(["broken", "hanging", "healthy"], {
      ...base,
      run: async (t) => {
        if (t === "broken") throw new Error("bad settings");
        if (t === "hanging") return new Promise<string>(() => {});
        return "done";
      },
    });
    const by = Object.fromEntries(outcomes.map((o) => [o.id, o]));
    expect(by.healthy).toEqual({ id: "healthy", ok: true, value: "done" });
    expect(by.broken).toMatchObject({ ok: false, error: "bad settings" });
    expect(by.hanging).toMatchObject({ ok: false });
    expect(notStarted).toEqual([]);
  });

  it("an error thrown before any await is caught too", async () => {
    const { outcomes } = await runPerTenant(["a"], { ...base, run: (() => { throw new RangeError("Invalid time zone"); }) as () => Promise<never> });
    expect(outcomes[0]).toMatchObject({ ok: false, error: "Invalid time zone" });
  });

  it("takes the longest-waiting workspace first and records the attempt before the work", async () => {
    const { admin, written } = fakeAdmin([{ tenant_id: "recent", started_at: "2026-12-05T00:00:00Z" }, { tenant_id: "old", started_at: "2026-12-01T00:00:00Z" }]);
    const seen: string[] = [];
    await runPerTenant(["recent", "old", "never"], {
      ...base,
      admin,
      run: async (t) => {
        expect(written.some((w) => w.tenant_id === t && w.finished_at === null)).toBe(true);
        seen.push(t);
      },
    });
    expect(seen).toEqual(["never", "old", "recent"]);
  });

  it("still runs everyone while the bookkeeping table is missing", async () => {
    const { admin } = fakeAdmin([], { message: 'relation "cron_tenant_runs" does not exist' });
    const { outcomes } = await runPerTenant(["a", "b"], { ...base, admin, run: async () => 1 });
    expect(outcomes.filter((o) => o.ok)).toHaveLength(2);
  });

  it("names the workspaces the budget did not reach", async () => {
    const { outcomes, notStarted } = await runPerTenant(["a", "b", "c"], { ...base, budgetMs: 30, tenantMs: 30, run: () => new Promise<never>(() => {}) });
    expect(outcomes.length + notStarted.length).toBe(3);
    expect(notStarted.length).toBeGreaterThan(0);
  });

  it("one slow workspace does not delay the others when they run side by side", async () => {
    const finished: string[] = [];
    await runPerTenant(["slow", "b", "c"], {
      ...base, concurrency: 3, tenantMs: 150,
      run: async (t) => {
        if (t === "slow") await new Promise((r) => setTimeout(r, 60));
        finished.push(t);
      },
    });
    expect(finished[finished.length - 1]).toBe("slow");
  });

  it("starts nothing new once told to stop, and says who was left", async () => {
    let slots = 2;
    const { outcomes, notStarted } = await runPerTenant(["a", "b", "c"], { ...base, shouldStart: () => slots-- > 0, run: async (t) => t });
    expect(outcomes).toHaveLength(2);
    expect(notStarted).toHaveLength(1);
  });

  it("orders by the job's own stamp while the bookkeeping table is missing", async () => {
    const { admin } = fakeAdmin([], { message: "missing" });
    const stamps: Record<string, string> = { a: "2026-12-04", b: "", c: "2026-12-01" };
    const seen: string[] = [];
    await runPerTenant(["a", "b", "c"], { ...base, admin, waitingSince: (t) => stamps[t], run: async (t) => { seen.push(t); } });
    expect(seen).toEqual(["b", "c", "a"]);
  });

  it("a soft deadline keeps a margin, but never more than half of what is left", () => {
    const now = Date.now();
    expect(softDeadline(now + 100_000, 10_000)).toBe(now + 90_000);
    expect(softDeadline(now + 4_000, 10_000)).toBeGreaterThanOrEqual(now + 1_900);
  });
});
