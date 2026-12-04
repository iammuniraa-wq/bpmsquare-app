import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_WFM_CONFIG, type WfmConfig } from "@/lib/constants";

vi.mock("server-only", () => ({}));

const TABLES: Record<string, unknown[]> = {};
const CFG = vi.hoisted(() => ({ current: {} as WfmConfig }));

function builder(table: string) {
  const b: Record<string, unknown> = {
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: TABLES[table] ?? [], error: null }).then(res),
  };
  for (const m of ["select", "eq", "in", "is", "gte", "lte", "lt", "order", "range", "neq", "or"]) b[m] = () => b;
  return b;
}

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("./server", () => ({
  getWfmConfig: async () => CFG.current,
  dateKeyInTz: () => "2026-10-23",
}));

const { getSummaryForRange } = await import("./monthlySummary");
const summary = async (from: string, to: string) => (await getSummaryForRange("t1", from, to))!;

// 09:00-18:00 is a 9h span; 2026-10-05 is a Monday, 10-10 a Saturday, 10-11 a Sunday.
const SHIFT = { id: "s1", name: "Day", start_time: "09:00:00", end_time: "18:00:00", grace_minutes: 10, is_night_shift: false, crosses_midnight: false, night_allowance_amount: 0 };
const EMP = { id: "e1", employee_code: "EMP-0001", first_name: "Asha", last_name: "Rao", employment_type: "full_time", shift_id: "s1", site_id: null, status: "active", valid_to: null };
const cfg = (o: Partial<WfmConfig> = {}): WfmConfig => ({ ...DEFAULT_WFM_CONFIG, timezone: "UTC", week_off_days: [0], deduct_breaks: false, ...o });
const ev = (date: string, kind: string, t: string) => ({ employee_id: "e1", kind, ts: `${date}T${t}:00Z` });

beforeEach(() => {
  for (const k of Object.keys(TABLES)) delete TABLES[k];
  TABLES.wfm_shifts = [SHIFT];
  TABLES.employees = [EMP];
  TABLES.wfm_presence_events = [];
});

describe("a day that starts with a field or trip punch is a day worked", () => {
  beforeEach(() => {
    TABLES.wfm_presence_events = [
      ev("2026-10-05", "mobile_work_start", "09:00"), ev("2026-10-05", "mobile_work_end", "17:00"),
      ev("2026-10-06", "business_trip_start", "11:00"), ev("2026-10-06", "business_trip_end", "17:00"),
      ev("2026-10-07", "check_in", "09:30"), ev("2026-10-07", "check_out", "17:00"),
      ev("2026-10-08", "mobile_work_start", "08:00"), ev("2026-10-08", "mobile_work_end", "10:00"),
      ev("2026-10-08", "check_in", "11:00"), ev("2026-10-08", "check_out", "17:00"),
    ];
  });

  it("shows the start as Check In and never marks the day absent", async () => {
    CFG.current = cfg();
    const [r] = await summary("2026-10-05", "2026-10-09");
    const day = (d: string) => r.days.find((x) => x.date === d)!;

    expect(day("2026-10-05")).toMatchObject({ first_in: "2026-10-05T09:00:00Z", absent: false, late: false, gross_minutes: 480 });
    expect(day("2026-10-06")).toMatchObject({ first_in: "2026-10-06T11:00:00Z", absent: false, gross_minutes: 360 });
    expect(day("2026-10-08")).toMatchObject({ first_in: "2026-10-08T08:00:00Z", absent: false });
    expect(day("2026-10-09")).toMatchObject({ first_in: null, absent: true });
    expect(r.totals.days_present).toBe(4);
    expect(r.totals.absent_days).toBe(1);
    expect(r.totals.days_present + r.totals.absent_days).toBe(5);
  });

  it("marks late only a day whose first start is an office check-in", async () => {
    CFG.current = cfg();
    const [r] = await summary("2026-10-05", "2026-10-09");
    const late = r.days.filter((d) => d.late).map((d) => d.date);

    // 10-06 started on a trip at 11:00 and 10-08 came to the office at 11:00 after field work: neither is late.
    expect(late).toEqual(["2026-10-07"]);
    expect(r.totals.late_marks).toBe(1);
  });
});

describe("standard hours set by the workspace", () => {
  const range = () => summary("2026-10-05", "2026-10-11");

  it("left blank, a working day is the shift length exactly as before", async () => {
    CFG.current = cfg();
    const [r] = await range();
    const day = (d: string) => r.days.find((x) => x.date === d)!;
    expect(day("2026-10-05").standard_minutes).toBe(540);
    expect(day("2026-10-10").standard_minutes).toBe(540);
    expect(day("2026-10-11").standard_minutes).toBe(0);
    expect(r.totals.standard_minutes).toBe(540 * 6);
  });

  it("8h on weekdays and 6h on Saturday; week off and holiday stay 0", async () => {
    CFG.current = cfg({ standard_hours: { weekday: 8, saturday: 6 } });
    TABLES.wfm_holidays = [{ date: "2026-10-09", name: "Holiday", applies_to: "all" }];
    TABLES.wfm_presence_events = [ev("2026-10-06", "check_in", "09:00"), ev("2026-10-06", "check_out", "18:00")];
    const [r] = await range();
    const day = (d: string) => r.days.find((x) => x.date === d)!;

    expect(day("2026-10-05")).toMatchObject({ standard_minutes: 480, actual_minutes: -480, absent: true });
    expect(day("2026-10-06")).toMatchObject({ standard_minutes: 480, actual_minutes: 60 });
    expect(day("2026-10-09").standard_minutes).toBe(0);
    expect(day("2026-10-10").standard_minutes).toBe(360);
    expect(day("2026-10-11").standard_minutes).toBe(0);
    expect(r.totals.standard_minutes).toBe(480 * 4 + 360);
    expect(r.totals.actual_minutes).toBe(540 - (480 * 4 + 360));
  });

  it("only one value set: the other day kind keeps the shift length", async () => {
    CFG.current = cfg({ standard_hours: { weekday: null, saturday: 6 } });
    const [r] = await range();
    const day = (d: string) => r.days.find((x) => x.date === d)!;
    expect(day("2026-10-05").standard_minutes).toBe(540);
    expect(day("2026-10-10").standard_minutes).toBe(360);
  });

  it("does not move the late mark, which still follows the shift start", async () => {
    TABLES.wfm_presence_events = [ev("2026-10-06", "check_in", "09:11"), ev("2026-10-06", "check_out", "18:00"), ev("2026-10-07", "check_in", "09:10"), ev("2026-10-07", "check_out", "18:00")];
    CFG.current = cfg();
    const before = (await range())[0].days.map((d) => [d.date, d.late, d.absent]);
    CFG.current = cfg({ standard_hours: { weekday: 8, saturday: 6 } });
    const after = (await range())[0].days.map((d) => [d.date, d.late, d.absent]);
    expect(after).toEqual(before);
    expect(after.filter((d) => d[1]).map((d) => d[0])).toEqual(["2026-10-06"]);
  });
});
