import { describe, expect, it } from "vitest";
import { checkEvent, pieceState, type PieceEvent } from "./pieceState";
import type { QualityStage } from "./types";

const check = (stage: QualityStage, outcome: "pass" | "fail", at = "2026-12-01", ref = "QC-0001"): PieceEvent => ({ kind: "check", stage, outcome, at, ref });
const ncr = (open: boolean, disposition: "scrap" | "rework" | null = null, hold = true): PieceEvent => ({ kind: "ncr", open, hold, disposition, ref: "NCR-0003" });
const failedTest: PieceEvent = { kind: "sample", status: "failed", ref: "TS-0004" };
const state = (e: PieceEvent[], holdOnFailedTest = true) => pieceState(e, { holdOnFailedTest }).state;

describe("pieceState", () => {
  it("advances to the furthest stage passed", () => {
    expect(state([])).toBe("not_checked");
    expect(state([check("pre_pour", "pass")])).toBe("pre_pour_ok");
    expect(state([check("pre_pour", "pass"), { kind: "cast" }])).toBe("cast");
    expect(state([check("demould", "pass"), { kind: "cast" }])).toBe("demould_ok");
    expect(state([check("demould", "pass"), check("before_delivery", "pass")])).toBe("released");
    expect(state([check("at_site", "pass"), check("before_delivery", "pass")])).toBe("received");
  });
  it("scrap beats hold, an open NCR beats a pass, a closed scrap ends it", () => {
    expect(state([ncr(false, "scrap"), ncr(true)])).toBe("scrapped");
    expect(state([check("before_delivery", "pass"), ncr(true)])).toBe("on_hold");
    expect(state([check("demould", "pass"), ncr(true, null, false)])).toBe("demould_ok");
  });
  it("a fail holds until a later pass at the same stage", () => {
    expect(state([check("pre_pour", "fail"), check("demould", "pass", "2026-12-03")])).toBe("on_hold");
    expect(state([check("pre_pour", "fail"), check("pre_pour", "pass", "2026-12-02")])).toBe("pre_pour_ok");
  });
  it("a failed test holds when the setting is on, until a closed rework NCR", () => {
    expect(state([failedTest])).toBe("on_hold");
    expect(state([failedTest], false)).toBe("not_checked");
    expect(state([failedTest, ncr(false, "rework")])).toBe("not_checked");
  });
  it("a pass counts only when signed and no inspection is waiting; a fail counts from review", () => {
    const base = { stage: "demould" as const, submitted_at: "2026-12-01T10:00:00Z", ref: "QC-1" };
    expect(checkEvent({ ...base, status: "draft", rfi_status: "none" }, "pass")).toBeNull();
    expect(checkEvent({ ...base, status: "cancelled", rfi_status: "none" }, "fail")).toBeNull();
    expect(checkEvent({ ...base, status: "in_review", rfi_status: "none" }, "pass")).toBeNull();
    expect(checkEvent({ ...base, status: "in_review", rfi_status: "none" }, "fail")).toMatchObject({ outcome: "fail" });
    expect(checkEvent({ ...base, status: "done", rfi_status: "requested" }, "pass")).toBeNull();
    expect(checkEvent({ ...base, status: "done", rfi_status: "refused" }, "pass")).toBeNull();
    expect(checkEvent({ ...base, status: "done", rfi_status: "accepted" }, "pass")).toMatchObject({ outcome: "pass" });
  });
});
