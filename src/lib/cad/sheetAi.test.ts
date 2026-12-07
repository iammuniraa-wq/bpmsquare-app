import { describe, expect, it } from "vitest";
import { mergeAiPage, parseAiSheet } from "./sheetAi";
import { readSheet } from "./sheetParse";
import { sheetFixture } from "./testing/sheetFixture";

const pageText = ["MESH O10@200 A393 WWM\nSPECIFICATION"];

describe("what the model says is kept only with its quote", () => {
  it("keeps a cited value and marks it verified when the quote is in the sheet text", () => {
    const out = parseAiSheet({ title: {}, spec: {}, catalogue: [], rebar_rows: [], rebar_total: null, mesh: [{ text: "A393 WWM", dia_mm: 10, spacing_mm: 200, ref: "A393", page: 1, quote: "MESH O10@200 A393 WWM" }], notes: "" }, pageText);
    expect(out.page.mesh).toHaveLength(1);
    expect(out.page.mesh[0].evidence).toMatchObject({ origin: "ai", verified: true });
  });
  it("drops a value with no quote", () => {
    const out = parseAiSheet({ title: {}, spec: {}, catalogue: [], rebar_rows: [], rebar_total: null, mesh: [{ text: "A393 WWM", dia_mm: 10, spacing_mm: 200, ref: null, page: 1, quote: "" }], notes: "" }, pageText);
    expect(out.page.mesh).toHaveLength(0);
    expect(out.dropped).toBeGreaterThan(0);
  });
  it("marks a quote that is not in the sheet text as not verified", () => {
    const out = parseAiSheet({ title: {}, spec: {}, catalogue: [], rebar_rows: [], rebar_total: null, mesh: [{ text: "Y", dia_mm: 8, spacing_mm: 150, ref: null, page: 1, quote: "SOMETHING ELSE ENTIRELY" }], notes: "" }, pageText);
    expect(out.page.mesh[0]?.evidence.verified).toBe(false);
  });
  it("survives nonsense", () => {
    expect(parseAiSheet(null, null).page.mesh).toEqual([]);
    expect(parseAiSheet("text", null).page.catalogue).toEqual([]);
  });
});

describe("the model fills gaps only", () => {
  it("never replaces a value the text gave", () => {
    const read = readSheet(sheetFixture("V2C-IPL-1001-C-EXTERNAL WALL"));
    const ai = parseAiSheet({ title: {}, spec: { volume_m3: { value: 99, page: 1, quote: "VOLUME 99" } }, catalogue: [], rebar_rows: [], rebar_total: null, mesh: [{ text: "A393 WWM", dia_mm: 10, spacing_mm: 200, ref: "A393", page: 1, quote: "MESH O10@200 A393 WWM" }], notes: "" }, pageText).page;
    const merged = mergeAiPage(read, ai);
    expect(merged.pages[0].spec.volume_m3?.value).toBe(3.92);
    expect(merged.pages.flatMap((p) => p.mesh)).toHaveLength(1);
    expect(merged.reader).toBe("text+ai");
  });
});
