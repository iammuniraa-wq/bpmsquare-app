import { describe, it, expect } from "vitest";
import {
  boundList, historyCutoff, listBody, readListParams, recentOrOpenFilter, countOption, MAX_LIST_PAGE_SIZE,
} from "./pagedList";

const NOW = new Date("2026-12-27T10:00:00Z");
const sp = (qs: string) => new URLSearchParams(qs);

type Call = [string, ...unknown[]];
function recorder() {
  const calls: Call[] = [];
  const q = {
    or(f: string) { calls.push(["or", f]); return q; },
    range(a: number, b: number) { calls.push(["range", a, b]); return q; },
  };
  return { q, calls };
}

describe("history lists: last 12 months by default, older on demand", () => {
  it("cuts off at the same day twelve months back", () => {
    expect(historyCutoff(NOW)).toBe("2025-12-27");
    expect(historyCutoff(new Date("2026-03-31T00:00:00Z"))).toBe("2025-03-31");
  });

  it("bounds by default, not with older=1, and never a pending queue", () => {
    expect(readListParams(sp(""), { now: NOW }).since).toBe("2025-12-27");
    expect(readListParams(sp("older=1"), { now: NOW }).since).toBeNull();
    expect(readListParams(sp(""), { now: NOW, pending: true }).since).toBeNull();
  });

  it("keeps anything still open however old", () => {
    expect(recentOrOpenFilter("created_at", "2025-12-27", ["pending"])).toBe("created_at.gte.2025-12-27,status.in.(pending)");
    expect(recentOrOpenFilter("date_to", "2025-12-27")).toBe("date_to.gte.2025-12-27");
    const { q, calls } = recorder();
    boundList(q, readListParams(sp(""), { now: NOW }), "created_at", ["pending", "responded"]);
    expect(calls).toEqual([["or", "created_at.gte.2025-12-27,status.in.(pending,responded)"]]);
  });

  it("older=1 adds no date filter", () => {
    const { q, calls } = recorder();
    boundList(q, readListParams(sp("older=1"), { now: NOW }), "created_at", ["pending"]);
    expect(calls).toEqual([]);
  });

  it("pages only when asked, with a capped page size", () => {
    expect(readListParams(sp(""), { now: NOW }).page).toBeNull();
    expect(readListParams(sp("page=3"), { now: NOW }).page).toEqual({ page: 3, pageSize: 20 });
    expect(readListParams(sp("page=0&page_size=9999"), { now: NOW }).page).toEqual({ page: 1, pageSize: MAX_LIST_PAGE_SIZE });
    const { q, calls } = recorder();
    boundList(q, readListParams(sp("page=2&page_size=10&older=1"), { now: NOW }), "created_at");
    expect(calls).toEqual([["range", 10, 19]]);
  });

  it("keeps the plain array unless paged", () => {
    const plain = readListParams(sp(""), { now: NOW });
    expect(listBody([1, 2], 2, plain)).toEqual([1, 2]);
    expect(countOption(plain)).toBeUndefined();
    const paged = readListParams(sp("page=1"), { now: NOW });
    expect(listBody([1, 2], 42, paged)).toEqual({ rows: [1, 2], total: 42, page: 1, page_size: 20, since: "2025-12-27" });
    expect(countOption(paged)).toEqual({ count: "exact" });
  });
});
