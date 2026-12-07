import { describe, it, expect } from "vitest";
import { bomChip, isFinal, listStatus, routeChip, yes, type FoStateRow } from "./foState";

const row = (over: Partial<FoStateRow> = {}): FoStateRow => ({
  drawing_id: "d", revision_id: "r", item_number: "ZZ-X", bom_id: "PCBS-050138", bom_approved: false, bom_active: false, bom_approved_by: null,
  route_id: null, route_approved: null, route_active: null, route_approved_by: null, req_sent: 0, locked_at: null, checked_at: null, ...over,
});

describe("D365 approval chips", () => {
  it("reads Yes and No as F&O spells them", () => {
    expect([yes("Yes"), yes("no"), yes(true), yes(null), yes("maybe")]).toEqual([true, false, true, null, null]);
  });
  it("says what waits and for whom, in words", () => {
    expect(bomChip(row())).toEqual({ tone: "amber", text: "Waiting for approval in D365 (BOM PCBS-050138)", waiting: true });
    expect(bomChip(row({ bom_approved: true, bom_active: true, bom_approved_by: "Ali" }))?.text).toBe("Approved by Ali, active");
    expect(bomChip(row({ bom_approved: true, bom_active: false }))).toMatchObject({ waiting: true, text: "Approved, not active yet in D365 (BOM PCBS-050138)" });
    expect(bomChip(row({ bom_approved: null, bom_active: null }))?.waiting).toBe(false);
    expect(bomChip(row({ bom_id: null }))).toBeNull();
    expect(routeChip(row({ route_id: "PCBS-056370", route_approved: false }))?.text).toBe("Waiting for approval in D365 (Route PCBS-056370)");
  });
});

describe("final and the lock", () => {
  it("is final only with an approved, active BOM and a sent requirement", () => {
    expect(isFinal(row({ bom_approved: true, bom_active: true, req_sent: 1 }))).toBe(true);
    expect(isFinal(row({ bom_approved: true, bom_active: true, req_sent: 0 }))).toBe(false);
    expect(isFinal(row({ bom_approved: true, bom_active: false, req_sent: 2 }))).toBe(false);
    expect(isFinal(null)).toBe(false);
  });
  it("gives the list one status", () => {
    expect(listStatus(null)).toBe("none");
    expect(listStatus(row())).toBe("waiting");
    expect(listStatus(row({ bom_approved: true, bom_active: true }))).toBe("approved");
    expect(listStatus(row({ bom_approved: true, bom_active: true, req_sent: 1 }))).toBe("final");
    expect(listStatus(row({ bom_approved: true, bom_active: true, route_id: "R", route_approved: false }))).toBe("waiting");
    expect(listStatus(row({ locked_at: "2026-12-07T00:00:00Z" }))).toBe("final");
  });
});
