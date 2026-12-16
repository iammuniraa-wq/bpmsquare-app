import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { tipTextProblems } from "@/lib/infoTip";
import { flowDrawingStage } from "@/lib/drawings/flowStatus";
import { odataContainsAny } from "@/lib/connectors/d365/mapping";
import { flowStage, flowStageLabel, isDrawingsFlow, lineProgress, measureOf, perPiece, sizeText, type DrawingSize } from "./flow";
import { FLOW_TIPS } from "./flowTips";

const size = (p: Partial<DrawingSize>): DrawingSize => ({ pieces: null, area_m2: null, volume_m3: null, weight_t: null, ...p });
const src = (f: string) => readFileSync(path.resolve(__dirname, "../..", f), "utf8");

describe("the switch", () => {
  it("is off unless the workspace says drawings", () => {
    for (const c of [null, undefined, {}]) expect(isDrawingsFlow(c)).toBe(false);
    expect(isDrawingsFlow({ contract_project_flow: "drawings" })).toBe(true);
  });
});

describe("stages", () => {
  it("project: engineering, sent, closed", () => {
    expect(flowStage({ closed: false, requirementSent: false })).toMatchObject({ current: 0, allDone: false });
    expect(flowStage({ closed: false, requirementSent: true }).current).toBe(1);
    expect(flowStage({ closed: true, requirementSent: false })).toMatchObject({ current: 2, allDone: true });
  });
  it("says the stage in the same word everywhere", () => {
    expect(flowStageLabel({ closed: false, requirementSent: false })).toBe("Engineering");
    expect(flowStageLabel({ closed: false, requirementSent: true })).toBe("Sent to D365");
    expect(flowStageLabel({ closed: true, requirementSent: true })).toBe("Closed");
  });
  it("drawing: uploaded, checked, in D365", () => {
    expect(flowDrawingStage({ checked: false, fo: "none" }).current).toBe(0);
    expect(flowDrawingStage({ checked: true, fo: "none" }).current).toBe(1);
    expect(flowDrawingStage({ checked: true, fo: "waiting" })).toMatchObject({ current: 2, allDone: false });
    expect(flowDrawingStage({ checked: true, fo: "final" }).allDone).toBe(true);
  });
});

describe("sold, drawn, left", () => {
  it("reads the units a quote uses and refuses the ones a drawing cannot answer", () => {
    expect(["m2", "SQM", "m²", "Sq.m"].map((u) => measureOf(u)?.measure)).toEqual(["area", "area", "area", "area"]);
    expect(measureOf("m³")?.measure).toBe("volume");
    expect(perPiece(size({ weight_t: 2.5 }), "kg")).toBe(2500);
    for (const u of ["m", "lot", "day", "", null]) expect(measureOf(u)).toBeNull();
  });
  it("adds size per piece times pieces", () => {
    expect(lineProgress({ qty: 1000, uom: "m2" }, [size({ pieces: 20, area_m2: 12.5 }), size({ pieces: 10, area_m2: 10 })]))
      .toEqual({ drawn: 350, left: 650, percent: 35, unknown: 0, otherUnit: false });
  });
  it("counts a drawing whose size or pieces were not read as unknown, never as a guess", () => {
    expect(lineProgress({ qty: 100, uom: "m2" }, [size({ pieces: 4 }), size({ area_m2: 9 })])).toMatchObject({ drawn: 0, left: 100, unknown: 2 });
  });
  it("never shows less than nothing left, and adds nothing for another unit", () => {
    expect(lineProgress({ qty: 10, uom: "pcs" }, [size({ pieces: 14 })])).toMatchObject({ drawn: 14, left: 0, percent: 100 });
    expect(lineProgress({ qty: 10, uom: "lot" }, [size({ pieces: 14 })])).toMatchObject({ otherUnit: true, drawn: 0, left: 10 });
  });
  it("says the size in words only when one was read", () => {
    expect(sizeText(size({ area_m2: 12.345 }))).toBe("12.35 m²");
    expect(sizeText(size({}))).toBeNull();
  });
});

describe("wiring", () => {
  it.each(Object.entries(FLOW_TIPS))("tip %s is short", (_k, text) => expect(tipTextProblems(text)).toEqual([]));
  it("every changed page asks the workspace setting before it draws the new flow", () => {
    for (const f of ["app/(app)/contract-projects/[id]/page.tsx", "app/(app)/drawings/[id]/page.tsx", "app/(app)/pipeline/[id]/page.tsx", "app/(app)/estimates/[id]/page.tsx", "app/api/drawings/options/route.ts", "app/api/drawings/[id]/revisions/route.ts", "app/api/contract-projects/[id]/route.ts"])
      expect(src(f), f).toContain("isDrawingsFlow(");
  });
  it("the server holds the push, the file and the quote for an approval, not only the button", () => {
    expect(src("lib/connectors/d365/itemPush/server.ts")).toContain("pushApprovalBlock(");
    expect(src("lib/drawings/writes.ts").match(/approvalFreezesFile\(ctx/g)).toHaveLength(2);
    expect(src("app/api/estimates/[id]/quote/route.ts")).toContain("estimateApprovalBlock(");
  });
});

describe("finding a D365 project by text", () => {
  it("uses asterisks on Finance and Operations, which has no contains()", () => {
    expect(odataContainsAny(["ProjectID", "ProjectName"], "Alfa", "fo")).toBe("(ProjectID eq '*Alfa*' or ProjectName eq '*Alfa*')");
    expect(odataContainsAny(["ProjectID"], " a*b? ", "fo")).toBe("(ProjectID eq '*a b*')");
  });
  it("keeps contains() elsewhere, escapes quotes and asks nothing for an empty text", () => {
    expect(odataContainsAny(["name", "name"], "O'Brien", "sales")).toBe("(contains(name,'O''Brien'))");
    expect(odataContainsAny(["name"], "**", "fo")).toBeNull();
    expect(odataContainsAny(["name"], "  ", "sales")).toBeNull();
  });
});
