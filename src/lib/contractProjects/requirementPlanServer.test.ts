import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
type Line = { id: string; sku: string; qty: number; plan_date: string | null; table_ref: string | null; bay_ref: string | null; status: string; from_plan: boolean };
let lines: Line[] = [], planReady = true, plan = true, entries: unknown[] = [], entriesFail = false;
vi.mock("./itemRequirementsServer", () => ({ listRequirements: async () => ({ pending: false, lines, planReady }) }));
vi.mock("@/lib/productionPlan/server", () => ({
  loadEntries: async (_a: unknown, tenant: string, f: { projectId: string }) => { if (entriesFail) throw new Error("x"); expect([tenant, f.projectId]).toEqual(["t1", "p1"]); return { pending: false, entries }; },
  loadMoulds: async () => ({ pending: false, moulds: [{ id: "m1", erp_id: "T301A", erp_bay: "BAY-3" }, { id: "m2", erp_id: "not; a code", erp_bay: null }] }),
}));
import { planLink, writeFromPlan } from "./requirementPlanServer";

const calls: { fn: string; args: Record<string, unknown> }[] = [];
let answers: unknown[] = [];
const filters: [string, string, unknown][] = [];
const admin = {
  from(table: string) {
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, eq: (k: string, v: unknown) => { filters.push([table, k, v]); return q; },
      range: async () => ({ data: [{ sku: "W1", pieces: 8 }], error: null }),
      maybeSingle: async () => ({ data: { features: { production_plan: plan } }, error: null }),
    };
    return q;
  },
  rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return answers.shift() ?? { data: true, error: null }; },
} as unknown as SupabaseClient;
const list = () => ({ lines: lines as never, planReady });

beforeEach(() => {
  calls.length = 0; filters.length = 0; answers = []; planReady = true; plan = true; entriesFail = false;
  lines = [{ id: "a", sku: "W1", qty: 8, plan_date: null, table_ref: null, bay_ref: null, status: "draft", from_plan: false }];
  entries = [{ sku: "W1", mould_id: "m1", plan_date: "2026-12-22" }, { sku: "W1", mould_id: "m1", plan_date: "2026-12-22" }];
});

describe("the plan and the item requirements of a project", () => {
  it("writes the plan in one call, with the lines it was worked out from", async () => {
    expect(await planLink(admin, "t1", "p1", list())).toEqual({ on: true, differs: true, moved: [] });
    expect(await writeFromPlan(admin, "t1", "p1", "u1")).toEqual({ ok: true, changed: 2 });
    expect(calls).toEqual([{ fn: "apply_requirement_plan", args: { p_tenant: "t1", p_project: "p1", p_user: "u1", p_seen: { a: 8 }, p_changes: [
      { kind: "update", id: "a", sku: "W1", qty: 6, plan_date: null, table_ref: null, bay_ref: null, from_plan: false },
      { kind: "insert", sku: "W1", qty: 2, plan_date: "2026-12-22", table_ref: "T301A", bay_ref: "BAY-3", from_plan: true },
    ] } }]);
    expect(filters).toContainEqual(["element_items", "tenant_id", "t1"]);
  });
  it("never sends a table code D365 could not hold", async () => {
    entries = [{ sku: "W1", mould_id: "m2", plan_date: "2026-12-22" }];
    await writeFromPlan(admin, "t1", "p1", "u1");
    expect((calls[0].args.p_changes as { kind: string }[]).find((c) => c.kind === "insert")).toMatchObject({ qty: 1, table_ref: null, bay_ref: null });
  });
  it("looks again once when a line changed in between, then gives up in a sentence", async () => {
    answers = [{ data: false, error: null }];
    expect(await writeFromPlan(admin, "t1", "p1", "u1")).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    answers = [{ data: false, error: null }, { data: false, error: null }];
    expect(await writeFromPlan(admin, "t1", "p1", "u1")).toMatchObject({ ok: false, status: 500 });
  });
  it("does nothing without the module, before the database update, or when the plan cannot be read", async () => {
    plan = false;
    expect(await planLink(admin, "t1", "p1", list())).toMatchObject({ on: false });
    expect(await writeFromPlan(admin, "t1", "p1", "u1")).toEqual({ ok: true, changed: 0 });
    plan = true; planReady = false;
    expect(await planLink(admin, "t1", "p1", list())).toMatchObject({ on: false });
    planReady = true; entriesFail = true;
    expect(await planLink(admin, "t1", "p1", list())).toMatchObject({ on: false });
    expect(await writeFromPlan(admin, "t1", "p1", "u1")).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });
});
