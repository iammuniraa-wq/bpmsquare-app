import { describe, expect, it } from "vitest";
import { cleanTicks, tickableKeys, tickedLines, tickProblem, type BomProposalLine, type ProductProposal } from "./proposal";
import { CAD_TIPS } from "./tips";

const line = (over: Partial<BomProposalLine>): BomProposalLine => ({
  id: "l", kind: "rebar", label: "Rebar", source: "s", qty: 10, unit: "kg", sku: "R1", bom_qty: 0.01, bom_uom: "t", status: "mapped", confidence: "high", origin: "text", evidence: [], ...over,
});
const ev = { page: 1, quote: "q", origin: "text" as const };
const p = (lines: BomProposalLine[], spec: ProductProposal["spec"] = { required_qty: { value: 4, evidence: ev } }): Pick<ProductProposal, "spec" | "lines"> => ({ spec, lines });

describe("what can be ticked", () => {
  it("a mapped line with a code and a quantity can; a line that needs either cannot, and the reason says what to do", () => {
    const x = p([line({ id: "a" }), line({ id: "b", status: "code_needed", sku: null, bom_qty: null }), line({ id: "c", status: "qty_needed", qty: null, bom_qty: null }), line({ id: "d", status: "mix_needed", sku: null, bom_qty: null })]);
    expect(tickProblem(x, "line.a")).toBeNull();
    expect(tickProblem(x, "line.b")).toMatch(/item code/);
    expect(tickProblem(x, "line.c")).toMatch(/quantity/);
    expect(tickProblem(x, "line.d")).toMatch(/item code/);
    expect(tickProblem(x, "line.zzz")).toMatch(/not on this product/);
  });

  it("a mapped status with a zero quantity is not enough", () => {
    expect(tickProblem(p([line({ id: "a", bom_qty: 0 })]), "line.a")).not.toBeNull();
  });

  it("only the values the sheet gave, and only the editable ones", () => {
    const x = p([], { required_qty: { value: 4, evidence: ev } });
    expect(tickProblem(x, "spec.required_qty")).toBeNull();
    expect(tickProblem(x, "spec.volume_m3")).toMatch(/not read/);
    expect(tickProblem(x, "spec.fc_mpa")).not.toBeNull();
    expect(tickProblem(x, "../etc")).not.toBeNull();
  });

  it("lists every tickable key, drops stale ticks and repeats, and returns only ticked mapped lines", () => {
    const x = p([line({ id: "a" }), line({ id: "b", status: "code_needed", sku: null, bom_qty: null })]);
    expect(tickableKeys(x)).toEqual(["spec.required_qty", "line.a"]);
    expect(cleanTicks(x, ["line.a", "line.a", "line.b", "spec.weight_t", "spec.required_qty"])).toEqual(["line.a", "spec.required_qty"]);
    expect(tickedLines({ lines: x.lines, ticks: ["line.a", "line.b"] }).map((l) => l.id)).toEqual(["a"]);
    expect(tickedLines({ lines: x.lines })).toEqual([]);
  });
});

describe("the explanations", () => {
  it("keep to the limit of two sentences and 160 characters", () => {
    for (const k of ["ticks", "send", "createProduct", "checkErp", "sendErp"] as const) {
      expect(CAD_TIPS[k].length).toBeLessThanOrEqual(160);
      expect(CAD_TIPS[k].split(/(?<=\.)\s/).length).toBeLessThanOrEqual(2);
    }
  });
});
