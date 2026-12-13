import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { estimationLate, estimationState, parseEstimationAction } from "./estimationRequest";
import { nextFollowUp } from "@/lib/tender/calls";

const U = "11111111-2222-3333-4444-555555555555";

describe("parseEstimationAction", () => {
  it("accepts a request with an estimator, a date and a note", () => {
    expect(parseEstimationAction({ action: "request", assignee: U, due: "2026-12-20", note: "  Price the bay roof  " }))
      .toEqual({ ok: true, value: { action: "request", assignee: U, due: "2026-12-20", note: "Price the bay roof" } });
  });
  it("needs an estimator id, refuses a bad date and a long note", () => {
    expect(parseEstimationAction({ action: "request" }).ok).toBe(false);
    expect(parseEstimationAction({ action: "request", assignee: "bob" }).ok).toBe(false);
    expect(parseEstimationAction({ action: "request", assignee: U, due: "20/12/2026" }).ok).toBe(false);
    expect(parseEstimationAction({ action: "request", assignee: U, note: "x".repeat(1001) }).ok).toBe(false);
  });
  it("a blank due date and note are none", () => {
    expect(parseEstimationAction({ action: "request", assignee: U, due: "", note: "" })).toEqual({ ok: true, value: { action: "request", assignee: U, due: null, note: null } });
  });
  it("ready and cancel need nothing else; anything else is refused", () => {
    expect(parseEstimationAction({ action: "ready" })).toEqual({ ok: true, value: { action: "ready" } });
    expect(parseEstimationAction({ action: "cancel" })).toEqual({ ok: true, value: { action: "cancel" } });
    expect(parseEstimationAction({ action: "delete" }).ok).toBe(false);
    expect(parseEstimationAction(null).ok).toBe(false);
  });
});

describe("estimation state", () => {
  it("none, open, ready, and late only while open past the due day", () => {
    expect(estimationState({})).toBe("none");
    expect(estimationState({ estimation_requested_at: "2026-12-10T08:00:00Z" })).toBe("open");
    expect(estimationState({ estimation_requested_at: "2026-12-10T08:00:00Z", estimation_ready_at: "2026-12-12T08:00:00Z" })).toBe("ready");
    expect(estimationLate({ estimation_requested_at: "x", estimation_due: "2026-12-12" }, "2026-12-13")).toBe(true);
    expect(estimationLate({ estimation_requested_at: "x", estimation_due: "2026-12-13" }, "2026-12-13")).toBe(false);
    expect(estimationLate({ estimation_requested_at: "x", estimation_ready_at: "y", estimation_due: "2026-12-01" }, "2026-12-13")).toBe(false);
  });
});

describe("nextFollowUp", () => {
  const call = (next_step: string | null, next_step_due: string | null, next_step_done_at: string | null = null) => ({ next_step, next_step_due, next_step_done_at });
  it("is the open next step due first; a done one or one without a step does not count", () => {
    const f = nextFollowUp([call("Send drawings", "2026-12-18"), call("Call back", "2026-12-11"), call("Old", "2026-12-01", "2026-12-02"), call(null, null)], "2026-12-13");
    expect(f).toEqual({ text: "Call back", due: "2026-12-11", late: true, today: false });
  });
  it("one without a date comes after dated ones; none open is null", () => {
    expect(nextFollowUp([call("Someday", null), call("Today", "2026-12-13")], "2026-12-13")).toMatchObject({ text: "Today", today: true, late: false });
    expect(nextFollowUp([call("Done", "2026-12-01", "2026-12-02")], "2026-12-13")).toBeNull();
  });
});

describe("estimation route wiring", () => {
  const src = readFileSync(join(process.cwd(), "src/app/api/opportunities/[id]/estimation/route.ts"), "utf8");
  it("resolves the deal through the session, checks the estimator is in this workspace and scopes the write", () => {
    expect(src).toContain("openDealRequest(id, false)");
    expect(src).toMatch(/from\("tenant_users"\)\.select\("user_id"\)\.eq\("tenant_id", tenantId\)\.eq\("user_id", act\.assignee\)/);
    expect(src).toMatch(/from\("opportunities"\)\.update\(patch\)\.eq\("id", id\)\.eq\("tenant_id", tenantId\)/);
    expect(src).toContain('tenantHasFeature(supabase, tenantId, "estimator")');
    expect(src).toContain("logChange(");
  });
});
