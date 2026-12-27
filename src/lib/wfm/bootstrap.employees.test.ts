import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => ({}) }));

const { wfmEmployeesPayload } = await import("./bootstrap");

/** A client whose employees select fails with 42703 when it names a column the "database" lacks. */
function client(missing: string[]) {
  const reads: string[] = [];
  const rows = [{ id: "e1", employee_code: "E1", custom_data: { login_username: "e1" }, self_service_override: true, remote_mode: "wfh" }];
  const from = (table: string) => {
    let cols = "";
    const b: Record<string, unknown> = {};
    for (const m of ["eq", "not", "order"]) b[m] = () => b;
    b.select = (c: string) => { cols = c; if (table === "employees") reads.push(c); return b; };
    b.range = (lo: number) => {
      if (table !== "employees") return Promise.resolve({ data: lo === 0 ? [{ employee_id: "e1", user_id: "u1" }] : [], error: null });
      const bad = missing.find((m) => cols.includes(m));
      if (bad) return Promise.resolve({ data: null, error: { code: "42703", message: `column employees.${bad} does not exist` } });
      const want = cols.split(",").map((s) => s.trim());
      const pick = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => want.includes(k))));
      return Promise.resolve({ data: lo === 0 ? pick : [], error: null });
    };
    return b;
  };
  return { db: { from } as never, reads };
}

describe("wfmEmployeesPayload reads the employees table once", () => {
  it("one read when both KAN-29 migrations are applied", async () => {
    const { db, reads } = client([]);
    const out = await wfmEmployeesPayload(db, "t1");
    expect(reads).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "e1", self_service_override: true, remote_mode: "wfh", has_login: true, login_username: "e1" });
    expect(out[0]).not.toHaveProperty("custom_data");
  });

  it("falls back to the split reads while 0127 is pending, keeping the override", async () => {
    const { db, reads } = client(["remote_mode"]);
    const out = await wfmEmployeesPayload(db, "t1");
    expect(reads.length).toBe(4);
    expect(out[0]).toMatchObject({ id: "e1", self_service_override: true, remote_mode: null, has_login: true });
  });
});
