import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_WFM_CONFIG, type WfmConfig } from "@/lib/constants";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const TABLES: Record<string, Row[]> = {};
const IN_CALLS: { table: string; col: string; ids: unknown[] }[] = [];

function builder(table: string) {
  const ins: [string, unknown[]][] = [];
  const b: Record<string, unknown> = {
    then: (res: (v: unknown) => unknown) => {
      const rows = (TABLES[table] ?? []).filter((r) => ins.every(([col, ids]) => ids.includes(r[col])));
      return Promise.resolve({ data: rows, error: null }).then(res);
    },
    in: (col: string, ids: unknown[]) => { ins.push([col, ids]); IN_CALLS.push({ table, col, ids }); return b; },
  };
  for (const m of ["select", "eq", "is", "gte", "lte", "lt", "order", "range", "neq", "or"]) b[m] = () => b;
  return b;
}

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("./server", () => ({
  getWfmConfig: async () => ({ ...DEFAULT_WFM_CONFIG, timezone: "UTC", week_off_days: [0], deduct_breaks: true, ot_rate_per_hour: 100 } as WfmConfig),
  dateKeyInTz: () => "2026-10-31",
}));

const { getMonthlySummary } = await import("./monthlySummary");

const SHIFT = { id: "s1", name: "Day", start_time: "09:00:00", end_time: "17:00:00", grace_minutes: 10, is_night_shift: false, crosses_midnight: false, night_allowance_amount: 0 };
const NIGHT = { ...SHIFT, id: "s2", name: "Night", start_time: "21:00:00", end_time: "05:00:00", is_night_shift: true, crosses_midnight: true, night_allowance_amount: 50 };
const emp = (id: string, first: string) => ({ id, employee_code: id.toUpperCase(), first_name: first, last_name: "X", employment_type: "full_time", shift_id: "s1", site_id: null, status: "active", valid_to: null });
const punch = (e: string, date: string, i: string, o: string) => [
  { employee_id: e, kind: "check_in", ts: `${date}T${i}:00Z` },
  { employee_id: e, kind: "check_out", ts: `${date}T${o}:00Z` },
];

beforeEach(() => {
  for (const k of Object.keys(TABLES)) delete TABLES[k];
  IN_CALLS.length = 0;
  TABLES.wfm_shifts = [SHIFT, NIGHT];
  TABLES.employees = [emp("e1", "Asha"), emp("e2", "Ravi")];
  TABLES.wfm_presence_events = [...punch("e1", "2026-10-05", "09:30", "18:00"), ...punch("e2", "2026-10-05", "09:00", "17:00")];
  TABLES.wfm_ot_sessions = [
    { employee_id: "e1", ot_date: "2026-10-06", minutes: 60, status: "approved", started_at: "2026-10-06T18:00:00Z", ended_at: "2026-10-06T19:00:00Z" },
    { employee_id: "e2", ot_date: "2026-10-06", minutes: 90, status: "approved", started_at: "2026-10-06T18:00:00Z", ended_at: "2026-10-06T19:30:00Z" },
  ];
  TABLES.wfm_roster_assignments = [
    { employee_id: "e1", date: "2026-10-07", shift_id: null, is_day_off: true },
    { employee_id: "e2", date: "2026-10-08", shift_id: "s2", is_day_off: false },
  ];
  TABLES.wfm_leave_records = [
    { employee_id: "e1", leave_type_id: "lt", date_from: "2026-10-12", date_to: "2026-10-13", half_day: false, wfm_leave_types: { name: "Sick", category: "paid" } },
    { employee_id: "e2", leave_type_id: "lt", date_from: "2026-10-14", date_to: "2026-10-14", half_day: false, wfm_leave_types: { name: "Sick", category: "paid" } },
  ];
  TABLES.wfm_leave_types = [{ id: "lt", category: "paid", paid_days_per_month: null }];
});

describe("a scoped summary narrows roster, OT and leave reads without changing a figure", () => {
  it("one employee's summary equals that employee's row from the full run", async () => {
    const full = await getMonthlySummary("t1", "2026-10");
    const fullE1 = full.find((r) => r.employee_id === "e1");
    IN_CALLS.length = 0;
    const [own] = await getMonthlySummary("t1", "2026-10", ["e1"]);
    expect(own).toEqual(fullE1);
    expect(own.totals.ot_minutes).toBe(60);
    expect(own.totals.paid_leave_days).toBe(2);
  });

  it("the roster, OT and leave queries carry the employee filter", async () => {
    await getMonthlySummary("t1", "2026-10", ["e1"]);
    for (const t of ["wfm_roster_assignments", "wfm_ot_sessions", "wfm_leave_records"]) {
      expect(IN_CALLS.find((c) => c.table === t)).toEqual({ table: t, col: "employee_id", ids: ["e1"] });
    }
  });

  it("an unrestricted run and a large scope keep the tenant-wide read", async () => {
    await getMonthlySummary("t1", "2026-10");
    expect(IN_CALLS.some((c) => c.table === "wfm_ot_sessions")).toBe(false);
    IN_CALLS.length = 0;
    await getMonthlySummary("t1", "2026-10", Array.from({ length: 51 }, (_, i) => (i === 0 ? "e1" : `x${i}`)));
    expect(IN_CALLS.some((c) => c.table === "wfm_ot_sessions")).toBe(false);
  });

  it("an empty scope still yields nobody", async () => {
    expect(await getMonthlySummary("t1", "2026-10", [])).toEqual([]);
  });
});
