import { describe, expect, it } from "vitest";
import { classify, groupRefusals, refusalCard, stopsLoad } from "./refusals";

describe("refusals", () => {
  it("classifies", () => {
    expect(classify({ key: "k", status: 405, message: "" })).toBe("not_writable");
    expect(classify({ key: "k", status: 403, message: "" })).toBe("rights");
    expect(classify({ key: "k", status: 400, message: "Number sequence X is missing" })).toBe("sequence");
    expect(classify({ key: "k", status: 400, message: "Period is closed" })).toBe("closed");
    expect(classify({ key: "k", status: 400, message: "Customer group G does not exist" })).toBe("missing_ref");
    expect(classify({ key: "k", status: 500, message: "boom" })).toBe("unknown");
  });
  it("groups by kind", () => {
    const g = groupRefusals([{ key: "a", status: 403, message: "" }, { key: "b", status: 403, message: "" }, { key: "c", status: 500, message: "x" }] as never);
    expect(g.map((x) => [x.kind, x.records.length])).toEqual([["rights", 2], ["unknown", 1]]);
  });
  it("gives a refused record the key the item shows, so its row and a skip find it", () => {
    expect(groupRefusals([{ key: "fa-01|book1", status: 400, message: "x" }] as never)[0].records[0].key).toBe("fa-01 · book1");
  });
  it("shows the refused records with what D365 said, except for a personal item", () => {
    const c = refusalCard(input)!;
    expect(c.look).toEqual([{ label: "Customer groups", value: "1 refused", item: "ar:grp" }, { label: "G1", value: "", note: "x", item: "ar:grp" }]);
    expect(c.why).toBe("D365 says: x");
    const p = refusalCard({ ...input, personal: true })!;
    expect(p.look?.[1]).toEqual({ label: "G1", value: "", item: "ar:grp" });
    expect(p.why).not.toContain("D365 says");
  });
  it("lets a not-writable item through and stops on the rest", () => {
    expect(stopsLoad("not_writable")).toBe(false);
    expect(stopsLoad("unknown")).toBe(true);
  });
  const input = { module: "ar" as const, step: "grp", item: "ar:grp", label: "Customer groups", floor: "ar" as const, company: "NEW1", refItem: { label: "Terms", item: "ar:terms", keys: ["T1"] }, records: [{ key: "G1", status: 400, message: "x" }], kind: "missing_ref" as const, sourceName: "SRC" };
  it("makes one blocking card, never offering to bring a reference it does not have", () => {
    const c = refusalCard(input)!;
    expect(c.rule).toBe("refusal");
    expect(c.blocks).toBe(true);
    expect(c.options.length).toBeLessThanOrEqual(3);
    expect(c.options[0].effects[0]).toMatchObject({ do: "add", item: "ar:terms" });
    expect(refusalCard({ ...input, refItem: null })!.options.some((o) => o.effects.some((e) => e.do === "add"))).toBe(false);
    expect(refusalCard({ ...input, kind: "not_writable" })).toBeNull();
  });
});
