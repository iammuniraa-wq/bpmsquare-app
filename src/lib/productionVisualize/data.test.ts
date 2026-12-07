import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { loadVisualize } from "./data";

// Migration 0275 (and 0270) pending: a missing table reads as "not read yet", never a crash.
function missingTable() {
  const err = { code: "42P01", message: 'relation "erp_production_orders" does not exist' };
  const q: Record<string, unknown> = {};
  const chain = () => q;
  for (const m of ["select", "eq", "order", "range", "in", "is", "limit"]) q[m] = chain;
  q.then = (res: (v: unknown) => void) => res({ data: null, error: err, count: null });
  return { from: () => q };
}

describe("loadVisualize", () => {
  it("answers not ready when the read-back table is missing", async () => {
    const d = await loadVisualize(missingTable() as never, "t1", { project: null, stage: null, late: false, q: "", page: 1, order: null });
    expect(d.ready).toBe(false);
    expect(d.rows).toEqual([]);
    expect(d.slots).toEqual([]);
  });
});
