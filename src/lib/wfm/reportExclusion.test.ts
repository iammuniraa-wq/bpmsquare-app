import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_WFM_CONFIG, type WfmConfig } from "@/lib/constants";

vi.mock("server-only", () => ({}));

// "Leave out of attendance reports" (0294): a flagged employee is in no report, still in their own view, and a missing
// column (migration pending) leaves nobody out.

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, columnMissing: false }));

function builder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  const run = () => {
    if (table === "employees" && state.columnMissing && eqs.some(([k]) => k === "exclude_from_reports")) {
      return { data: null, error: { code: "42703", message: "column employees.exclude_from_reports does not exist" } };
    }
    const rows = (state.tables[table] ?? []).filter((r) => eqs.every(([k, v]) => k === "tenant_id" || r[k] === v) && ins.every(([k, v]) => v.includes(r[k])));
    return { data: rows, error: null };
  };
  const b: Record<string, unknown> = {
    eq: (k: string, v: unknown) => { eqs.push([k, v]); return b; },
    in: (k: string, v: unknown[]) => { ins.push([k, v]); return b; },
    limit: async () => run(),
    maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  for (const m of ["select", "is", "gte", "lte", "lt", "order", "range", "neq", "or", "not"]) b[m] = () => b;
  return b;
}

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("./server", () => ({
  getWfmConfig: async () => ({ ...DEFAULT_WFM_CONFIG, timezone: "UTC", week_off_days: [0], deduct_breaks: true } as WfmConfig),
  dateKeyInTz: () => "2026-10-31",
}));

const { getMonthlySummary } = await import("./monthlySummary");
const { listSummaryEmployees } = await import("./timesheetServer");
const { createAdminSupabase } = await import("@/lib/supabase-server");

const emp = (id: string, flagged: boolean) => ({
  id, employee_code: id.toUpperCase(), first_name: id, last_name: "X", employment_type: "full_time", shift_id: "s1",
  site_id: null, status: "active", valid_to: null, exclude_from_reports: flagged,
});
const ids = (rows: { employee_id: string }[]) => rows.map((r) => r.employee_id).sort();
const OCT = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);

beforeEach(() => {
  state.columnMissing = false;
  state.tables = {
    employees: [emp("e1", false), emp("support", true)],
    wfm_shifts: [{ id: "s1", name: "Day", start_time: "09:00:00", end_time: "17:00:00", grace_minutes: 10, is_night_shift: false, crosses_midnight: false, night_allowance_amount: 0 }],
    wfm_presence_events: [
      { employee_id: "support", kind: "check_in", ts: "2026-10-05T09:00:00Z" },
      { employee_id: "support", kind: "check_out", ts: "2026-10-05T17:00:00Z" },
    ],
  };
});

describe("leave out of attendance reports", () => {
  it("a flagged employee is absent from the monthly summary and the timesheet list", async () => {
    expect(ids(await getMonthlySummary("t1", "2026-10"))).toEqual(["e1"]);
    expect(ids(await listSummaryEmployees(createAdminSupabase(), "t1", OCT))).toEqual(["e1"]);
  });

  it("but still in their own view (My Details, My timesheet)", async () => {
    const [own] = await getMonthlySummary("t1", "2026-10", ["support"], { includeExcluded: true });
    expect(own.employee_id).toBe("support");
    expect(own.totals.working_minutes).toBeGreaterThan(0);
    expect(await getMonthlySummary("t1", "2026-10", ["support"])).toEqual([]);
  });

  it("a missing column (0294 pending) leaves nobody out", async () => {
    state.columnMissing = true;
    expect(ids(await getMonthlySummary("t1", "2026-10"))).toEqual(["e1", "support"]);
    expect(ids(await listSummaryEmployees(createAdminSupabase(), "t1", OCT))).toEqual(["e1", "support"]);
  });
});
