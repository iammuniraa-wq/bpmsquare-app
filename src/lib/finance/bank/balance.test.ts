import { describe, expect, it } from "vitest";
import { statementBalance } from "./balance";

const last = { line_date: "2026-12-20", created_at: "2026-12-21T08:00:00.000000+00:00", balance: 245000 };

describe("statement balance", () => {
  it("adds lines imported without a running balance after the last known one (E2E 2027-01-02: difference stayed 900)", () => {
    const later = [
      { line_date: "2027-01-02", created_at: "2027-01-02T09:50:00.000000+00:00", amount: -1000 },
      { line_date: "2027-01-02", created_at: "2027-01-02T09:50:00.000000+00:00", amount: 100 },
    ];
    expect(statementBalance(last, later)).toBe(244100);
  });
  it("uses the import time to order lines of the same day", () => {
    expect(statementBalance(last, [
      { line_date: "2026-12-20", created_at: "2026-12-21T07:00:00.000000+00:00", amount: -50 },
      { line_date: "2026-12-20", created_at: "2026-12-22T07:00:00.000000+00:00", amount: 25 },
    ])).toBe(245025);
  });
  it("leaves out lines dated before the last balance, and knows nothing without one", () => {
    expect(statementBalance(last, [{ line_date: "2026-12-01", created_at: "2027-01-02T09:50:00.000000+00:00", amount: 500 }])).toBe(245000);
    expect(statementBalance(null, [{ line_date: "2027-01-02", created_at: "x", amount: 1 }])).toBeNull();
  });
});
