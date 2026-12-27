import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  scope: { unrestricted: true, employeeIds: null as string[] | null, siteIds: [] as string[], selfEmployeeId: null as string | null },
  employees: [] as Row[],
  summaryCalls: [] as (string[] | undefined)[],
}));

function builder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  const rows = () => {
    const src: Row[] = table === "employees" ? state.employees
      : table === "wfm_sites" ? [{ id: "s1", name: "Office", tenant_id: "t1" }, { id: "s2", name: "Yard", tenant_id: "t1" }]
        : table === "tenants" ? [{ id: "t1", name: "Acme" }] : [];
    return src.filter((r) => eqs.every(([k, v]) => k === "id" && table === "tenants" ? r.id === v : k !== "tenant_id" || r.tenant_id === v)
      && ins.every(([k, v]) => v.includes(r[k])));
  };
  const b: Record<string, unknown> = {
    eq: (k: string, v: unknown) => { eqs.push([k, v]); return b; },
    in: (k: string, v: unknown[]) => { ins.push([k, v]); return b; },
    maybeSingle: async () => ({ data: rows()[0] ?? null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
  };
  for (const m of ["select", "or", "order", "range"]) b[m] = () => b;
  return b;
}

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/lib/wfm/server", () => ({
  requireWfmSupervisor: async () => ({ tenantId: "t1" }),
  getWfmConfig: async () => ({ timezone: "UTC", deduct_breaks: true, timesheet_min_minutes: 0, employment_types: [{ code: "full_time", label: "Employee" }] }),
  dateKeyInTz: () => "2026-11-30",
}));
vi.mock("@/lib/wfm/scope", () => ({ resolveWfmScope: async () => state.scope }));
vi.mock("@/lib/wfm/monthlySummary", () => ({
  daysInMonth: () => ["2026-11-01", "2026-11-30"],
  getMonthlySummary: async (tenantId: string, _m: string, ids?: string[]) => {
    state.summaryCalls.push(ids);
    return state.employees
      .filter((e) => e.tenant_id === tenantId && (!ids || ids.includes(e.id as string)))
      .map((e) => ({
        employee_id: e.id, employee_code: e.employee_code, full_name: `${e.first_name} ${e.last_name}`,
        employment_type: e.employment_type, site_id: e.site_id, site_name: e.site_id === "s1" ? "Office" : "Yard",
        days: [{ date: "2026-11-02", sessions: [{ in: "2026-11-02T09:00:00Z", out: "2026-11-02T17:00:00Z", breaks: [], project_id: null }], standard_minutes: 480, absent: false, on_leave: null, holiday: null, is_week_off: false }],
      }));
  },
}));

const list = (await import("./list/route")).GET;
const person = (await import("./person/route")).GET;
const download = (await import("./route")).GET;
const req = (path: string) => new NextRequest(`https://x.test${path}`);

beforeEach(() => {
  state.scope = { unrestricted: true, employeeIds: null, siteIds: [], selfEmployeeId: null };
  state.summaryCalls = [];
  state.employees = Array.from({ length: 25 }, (_, i) => ({
    id: `e${String(i).padStart(2, "0")}`, tenant_id: "t1", employee_code: `EMP-${i}`, first_name: `P${String(i).padStart(2, "0")}`,
    last_name: "X", employment_type: "full_time", site_id: i % 2 ? "s1" : "s2", status: "active", valid_to: null,
  }));
  state.employees.push({ id: "other", tenant_id: "t2", employee_code: "B-1", first_name: "Bee", last_name: "Y", employment_type: "full_time", site_id: null, status: "active", valid_to: null });
});

async function sheetNames(res: Response) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  return wb.worksheets.map((s) => s.name);
}

describe("timesheet routes", () => {
  it("list total equals the workbook's sheet count, and hours are worked out for the page only", async () => {
    const res = await list(req("/api/wfm/summary/timesheet/list?month=2026-11&page_size=20"));
    const json = await res.json();
    expect(json.total).toBe(25);
    expect(json.rows).toHaveLength(20);
    expect(state.summaryCalls[0]).toHaveLength(20);
    const names = await sheetNames(await download(req("/api/wfm/summary/timesheet?month=2026-11")));
    expect(names.length - 1).toBe(json.total);
  });

  it("page 2 does not repeat page 1", async () => {
    const p1 = await (await list(req("/api/wfm/summary/timesheet/list?month=2026-11&page=1"))).json();
    const p2 = await (await list(req("/api/wfm/summary/timesheet/list?month=2026-11&page=2"))).json();
    const ids1 = p1.rows.map((r: { employee_id: string }) => r.employee_id);
    const ids2 = p2.rows.map((r: { employee_id: string }) => r.employee_id);
    expect(ids2).toHaveLength(5);
    expect(ids2.some((id: string) => ids1.includes(id))).toBe(false);
  });

  it("filters by site and search", async () => {
    const json = await (await list(req("/api/wfm/summary/timesheet/list?month=2026-11&site_id=s1&q=p0"))).json();
    expect(json.rows.map((r: { employee_id: string }) => r.employee_id)).toEqual(["e01", "e03", "e05", "e07", "e09"]);
  });

  it("a scoped supervisor's list holds only their people", async () => {
    state.scope = { ...state.scope, unrestricted: false, employeeIds: ["e01", "e02"] };
    const json = await (await list(req("/api/wfm/summary/timesheet/list?month=2026-11"))).json();
    expect(json.total).toBe(2);
  });

  it("a person outside scope is 404, so is another tenant's id", async () => {
    state.scope = { ...state.scope, unrestricted: false, employeeIds: ["e01"] };
    expect((await person(req("/api/wfm/summary/timesheet/person?month=2026-11&employee_id=e02"))).status).toBe(404);
    expect((await download(req("/api/wfm/summary/timesheet?month=2026-11&employee_id=e02"))).status).toBe(404);
    state.scope = { ...state.scope, unrestricted: true, employeeIds: null };
    expect((await person(req("/api/wfm/summary/timesheet/person?month=2026-11&employee_id=other"))).status).toBe(404);
  });

  it("a supervisor opens their own timesheet, still not a colleague outside scope", async () => {
    state.scope = { ...state.scope, unrestricted: false, employeeIds: ["e01"], selfEmployeeId: "e09" };
    expect((await person(req("/api/wfm/summary/timesheet/person?month=2026-11&employee_id=e09"))).status).toBe(200);
    expect((await download(req("/api/wfm/summary/timesheet?month=2026-11&employee_id=e09"))).status).toBe(200);
    expect((await person(req("/api/wfm/summary/timesheet/person?month=2026-11&employee_id=e02"))).status).toBe(404);
    const listed = await (await list(req("/api/wfm/summary/timesheet/list?month=2026-11"))).json();
    expect(listed.self_id).toBe("e09");
    expect(listed.total).toBe(1);
    const names = await sheetNames(await download(req("/api/wfm/summary/timesheet?month=2026-11")));
    expect(names).toEqual(["Summary", "P01 X"]);
  });

  it("a person in scope gets their sheet and the neighbours in list order", async () => {
    const json = await (await person(req("/api/wfm/summary/timesheet/person?month=2026-11&employee_id=e01"))).json();
    expect(json.full_name).toBe("P01 X");
    expect([json.prev_id, json.next_id]).toEqual(["e00", "e02"]);
    expect(json.totals.worked).toBe("8:00");
  });

  it("an employee_id download holds the Summary and one sheet", async () => {
    const res = await download(req("/api/wfm/summary/timesheet?month=2026-11&employee_id=e03"));
    expect(await sheetNames(res)).toEqual(["Summary", "P03 X"]);
    expect(res.headers.get("Content-Disposition")).toContain("timesheets-2026-11-EMP-3.xlsx");
  });
});
