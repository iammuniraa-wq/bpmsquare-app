import { describe, expect, it } from "vitest";
import { applyDecision, canSendForApproval, mayDecide, nextStep, startApprovals } from "./ncr";

const who = { userId: "u1", name: "A" };

describe("NCR approvals", () => {
  it("needs disposition, correction and root cause", () => {
    expect(canSendForApproval({ status: "open", disposition: null, correction: "x", root_cause: " " })).toBe("Fill in a disposition, the root cause first");
    expect(canSendForApproval({ status: "open", disposition: "rework", correction: "x", root_cause: "y" })).toBeNull();
    expect(canSendForApproval({ status: "closed", disposition: "rework", correction: "x", root_cause: "y" })).not.toBeNull();
  });
  it("walks the chain in order and closes on the last approval", () => {
    const steps = startApprovals([{ label: "Manager", user_ids: ["u1"] }, { label: "CEO" }]);
    expect(nextStep(steps)!.step).toBe(1);
    expect(mayDecide(steps[0], "u1", "member")).toBe(true);
    expect(mayDecide(steps[0], "u2", "admin")).toBe(false);
    expect(mayDecide(steps[1], "u2", "admin")).toBe(true);
    expect(mayDecide(steps[1], "u2", "member")).toBe(false);
    const one = applyDecision(steps, 1, "approved", who, null, "now");
    expect(one.status).toBe("in_approval");
    expect(applyDecision(one.steps, 2, "approved", who, null, "now").status).toBe("closed");
  });
  it("a rejection reopens and empties the chain", () => {
    expect(applyDecision(startApprovals([{ label: "Manager" }]), 1, "rejected", who, "no", "now")).toEqual({ steps: [], status: "open" });
  });
});
