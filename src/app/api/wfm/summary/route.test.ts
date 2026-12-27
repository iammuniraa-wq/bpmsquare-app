import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  scope: { unrestricted: true, employeeIds: null as string[] | null },
  calls: [] as (string[] | undefined)[],
}));

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/wfm/server", () => ({
  requireWfmSupervisor: async () => ({ tenantId: "t1" }),
  getWfmConfig: async () => ({ deduct_breaks: true, timezone: "UTC" }),
}));
vi.mock("@/lib/wfm/scope", () => ({ resolveWfmScope: async () => state.scope }));
vi.mock("@/lib/wfm/monthlySummary", () => {
  const row = (id: string) => ({
    employee_id: id, full_name: id, totals: { days_present: 1 },
    days: [{ date: "2026-12-01", punches: 2, holiday: null, on_leave: null, is_week_off: false, incomplete: false, absent: false, late: false }],
  });
  const all = ["a", "b", "c"];
  return {
    MAX_RANGE_DAYS: 93,
    getMonthlySummary: async (_t: string, _m: string, ids?: string[]) => { state.calls.push(ids); return (ids ?? all).map(row); },
    getSummaryForRange: async (_t: string, _f: string, _to: string, ids?: string[]) => { state.calls.push(ids); return (ids ?? all).map(row); },
  };
});

const { GET } = await import("./route");
const get = async (qs: string) => {
  const res = await GET(new NextRequest(`https://x.test/api/wfm/summary?${qs}`));
  return { status: res.status, json: await res.json() };
};

beforeEach(() => {
  state.scope = { unrestricted: true, employeeIds: null };
  state.calls = [];
});

describe("GET /api/wfm/summary", () => {
  it("detail=totals carries no day records, but day counts and the overall mix", async () => {
    const { json } = await get("month=2026-12&detail=totals");
    expect(json.employees).toHaveLength(3);
    expect(json.employees.every((e: Record<string, unknown>) => !("days" in e))).toBe(true);
    expect(json.employees[0].day_counts.Present).toBe(1);
    expect(json.day_mix.Present).toBe(3);
  });

  it("without detail the old full shape is kept", async () => {
    const { json } = await get("month=2026-12");
    expect(json.employees[0].days).toHaveLength(1);
  });

  it("detail=days drops ids outside the caller's scope", async () => {
    state.scope = { unrestricted: false, employeeIds: ["a", "b"] };
    const { json } = await get("month=2026-12&detail=days&ids=a,c");
    expect(state.calls).toEqual([["a"]]);
    expect(json.employees.map((e: { employee_id: string }) => e.employee_id)).toEqual(["a"]);
  });

  it("more than 25 ids is refused", async () => {
    const ids = Array.from({ length: 26 }, (_, i) => `e${i}`).join(",");
    expect((await get(`month=2026-12&detail=days&ids=${ids}`)).status).toBe(400);
  });

  it("an empty scope returns nobody and reads nothing", async () => {
    state.scope = { unrestricted: false, employeeIds: [] };
    const { json } = await get("month=2026-12&detail=totals");
    expect(json.employees).toEqual([]);
    expect(state.calls).toEqual([]);
  });

  it("an unknown detail value is refused", async () => {
    expect((await get("month=2026-12&detail=everything")).status).toBe(400);
  });
});
