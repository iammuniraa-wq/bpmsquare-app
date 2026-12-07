import { describe, it, expect } from "vitest";
import { buildConversions, tickProblem, tickableKeys, tickedConversions, cleanTicks, type Edit, type ProductProposal } from "./proposal";
import type { Spec } from "./sheetTypes";

const ev = (quote: string) => ({ page: 1, quote, origin: "text" as const });
const spec: Spec = { area_m2: { value: 3.33, evidence: ev("AREA 3.33") }, volume_m3: { value: 0.33, evidence: ev("VOLUME 0.33") } };

describe("unit conversions proposed from the sheet", () => {
  it("proposes one per value the sheet gives per piece", () => {
    const c = buildConversions(spec, []);
    expect(c.map((x) => [x.id, x.factor, x.unit])).toEqual([["area", 3.33, "m2"], ["volume", 0.33, "m3"]]);
  });
  it("keeps a person's factor and names it edited", () => {
    const edits: Edit[] = [{ path: "conv.area.factor", value: 3.5, by: null, at: "" }];
    expect(buildConversions(spec, edits)[0]).toMatchObject({ id: "area", factor: 3.5, edited: true });
  });
  it("can be ticked only when the sheet gave it, and only ticked ones are carried", () => {
    const p = { spec, lines: [], conversions: buildConversions(spec, []) } as unknown as ProductProposal;
    expect(tickProblem(p, "conv.area")).toBeNull();
    expect(tickProblem(p, "conv.weight")).toMatch(/not read/);
    expect(tickableKeys(p)).toContain("conv.volume");
    expect(cleanTicks(p, ["conv.area", "conv.weight"])).toEqual(["conv.area"]);
    expect(tickedConversions({ conversions: p.conversions, ticks: ["conv.volume"] }).map((x) => x.id)).toEqual(["volume"]);
  });
});
