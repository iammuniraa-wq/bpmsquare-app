import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { approvalBlock, approvalChip, approvalView, priceKey, proofType, recordInput, standingApproval, type ApprovalRequestRow } from "./rules";

const row = (p: Partial<ApprovalRequestRow>): ApprovalRequestRow => ({
  id: "r1", object_type: "drawings", object_id: "d1", kind: "drawing_revision", proposed_value: "revA", reason: null, requested_by: "u1", status: "pending", asked_of: "ceo",
  decided_by: null, decided_at: null, decision_comment: null, decided_name: null, decided_via: null, decided_on: null, recorded_by: null, proof_path: null, proof_name: null, created_at: "2026-12-16T08:00:00Z", ...p,
});
const names = (id: string | null) => ({ u1: "Sales", ceo: "The CEO" } as Record<string, string>)[id ?? ""] ?? null;
const view = (r: ApprovalRequestRow, stale = false, user = "u1") => approvalView({ row: r, stale }, names, user)!;

describe("which approval stands", () => {
  it("a drawing's approval belongs to its revision: a new revision starts empty", () => {
    const rows = [row({ status: "approved" })];
    expect(standingApproval(rows, "drawings", "revA")?.row.id).toBe("r1");
    expect(standingApproval(rows, "drawings", "revB")).toBeNull();
  });
  it("an estimate's answer is stale once the price moved", () => {
    const rows = [row({ object_type: "estimates", kind: "estimate_price", proposed_value: "100.00", status: "approved" })];
    expect(standingApproval(rows, "estimates", "100.00")?.stale).toBe(false);
    expect(standingApproval(rows, "estimates", "101.00")?.stale).toBe(true);
  });
  it("withdrawn requests and other kinds never count", () => {
    expect(standingApproval([row({ status: "cancelled" }), row({ kind: "budget" })], "drawings", "revA")).toBeNull();
  });
});

describe("what it holds", () => {
  it("nobody asked is never a reason to wait", () => { expect(approvalBlock(null)).toBeNull(); expect(approvalChip(null)).toBeNull(); });
  it("waiting and rejected hold, approved does not", () => {
    expect(approvalBlock(view(row({})))).toBe("Waiting for The CEO to approve.");
    expect(approvalBlock(view(row({ status: "rejected", decided_by: "ceo" })))).toBe("Rejected by The CEO.");
    expect(approvalBlock(view(row({ status: "approved", decided_by: "ceo" })))).toBeNull();
  });
  it("a rejection of an old price no longer holds", () => expect(approvalBlock(view(row({ status: "rejected" }), true))).toBeNull());
  it("only the asked person sees it as theirs to answer", () => {
    expect(view(row({}), false, "ceo").mine).toBe(true);
    expect(view(row({})).mine).toBe(false);
    expect(view(row({ status: "approved" }), false, "ceo").mine).toBe(false);
  });
  it("an answer written down says who recorded it", () => {
    expect(view(row({ status: "approved", decided_name: "Mr. Ali", decided_via: "phone", recorded_by: "u1" }))).toMatchObject({ who: "Mr. Ali", via: "Phone", recordedBy: "Sales" });
  });
});

describe("recording an answer", () => {
  const ok = { name: "Mr. Ali", via: "phone", on: "2026-12-16", answer: "approved" };
  it("takes a complete one", () => expect(recordInput(ok, "2026-12-16").ok).toBe(true));
  it.each([[{ name: "" }], [{ via: "app" }], [{ on: "2026-12-17" }], [{ on: "x" }], [{ answer: "rejected" }]])("refuses %j", (p) => expect(recordInput({ ...ok, ...p }, "2026-12-16").ok).toBe(false));
  it("knows a proof by its bytes, not its name", () => {
    expect(proofType(new Uint8Array([0x25, 0x50, 0x44, 0x46]))?.ext).toBe("pdf");
    expect(proofType(new TextEncoder().encode("<svg>"))).toBeNull();
  });
  it("ties a price to the halala and nothing to no price", () => { expect(priceKey(100)).toBe("100.00"); expect(priceKey(0)).toBeNull(); expect(priceKey(null)).toBeNull(); });
});

describe("migration 0280", () => {
  const sql = readFileSync(path.resolve(__dirname, "../../../supabase/migrations/0280_project_flow_approvals.sql"), "utf8");
  it("adds no way for a member to write, and keeps the function to the server", () => {
    expect(sql).not.toMatch(/create policy|disable row level security|grant (insert|update|delete|all)/i);
    expect(sql).toMatch(/revoke all on function replace_drawing_revision[^;]+from anon, authenticated/);
    expect(sql).toMatch(/grant execute on function replace_drawing_revision[^;]+to service_role/);
    expect(sql).toContain("set search_path = public");
  });
  it("keeps the guard's fixed points", () => {
    for (const t of ["that left draft cannot be deleted", "superseded drawing revision is final", "never un-released", "fixed once it was submitted"]) expect(sql).toContain(t);
  });
});
