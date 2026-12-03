import { describe, expect, it } from "vitest";
import { clip, itemKey, mergeReadings, newSuggestions, parseReading, quoteInText, validDate, type Reading } from "./parse";
import { readSchema } from "./prompt";

const TEXT = "The bidder  shall submit a Method Statement\nbefore 2026-12-20. Liquidated damages are 1% per week.";
const source = { departments: ["Engineering", "Quality & HSE"], text: TEXT, pages: null };
const item = (over: Record<string, unknown> = {}) => ({
  kind: "requirement", title: "Method statement", detail: "", department: "", due_date: "", points: 0, mandatory: false, page: 0, quote: "shall submit a Method Statement", ...over,
});
const one = (over: Record<string, unknown> = {}, from: Parameters<typeof parseReading>[1] = source) => parseReading({ items: [item(over)] }, from)!.items[0];

describe("holding an answer to the database's shape", () => {
  it("refuses an answer that is not the shape asked for", () => {
    for (const raw of [null, "text", {}, { items: "none" }]) expect(parseReading(raw, source)).toBeNull();
  });

  it("drops an item without a known kind, a title or a quote", () => {
    const r = parseReading({ items: [item({ kind: "price" }), item({ title: "  " }), item({ quote: "" }), null, "x", item()] }, source)!;
    expect(r.items).toHaveLength(1);
  });

  it("clamps every text to its CHECK length", () => {
    const long = "a".repeat(5000);
    const r = parseReading({ doc_type: long, summary: long, items: [item({ kind: "task", title: long, detail: long, quote: long })] }, source)!;
    expect([r.doc_type!.length, r.summary!.length]).toEqual([80, 4000]);
    expect([r.items[0].title.length, r.items[0].detail!.length, r.items[0].source_quote.length]).toEqual([300, 2000, 800]);
    // A requirement's title also has to fit tender_requirements.title.
    expect(one({ title: long }).title).toHaveLength(200);
  });

  it("removes control characters and never leaves half of a surrogate pair", () => {
    expect(clip("a\u0000b\u0007c", 10)).toBe("a b c");
    expect(clip("ab\u{1F600}", 3)).toBe("ab");
    expect(clip(12, 3)).toBeNull();
  });

  it("keeps only a department of the workspace, in the workspace's spelling", () => {
    expect(one({ department: "  quality &  hse " }).department).toBe("Quality & HSE");
    expect(one({ department: "Finance" }).department).toBeNull();
  });

  it("keeps only real dates and sensible points", () => {
    expect(validDate("2026-12-20")).toBe("2026-12-20");
    for (const bad of ["2026-02-30", "20-12-2026", "2026-13-01", "0001-01-01", "soon", ""]) expect(validDate(bad)).toBeNull();
    expect(one({ points: 12.345 }).points).toBe(12.35);
    for (const bad of [0, -1, 1001, Number.NaN, "10"]) expect(one({ points: bad }).points).toBeNull();
    expect(one({ mandatory: "yes" }).mandatory).toBe(false);
    expect(one({ mandatory: true }).mandatory).toBe(true);
  });

  it("gives a page only to a PDF, and only a page it has", () => {
    const pdf = { departments: [], text: null, pages: 4 };
    expect(one({ page: 3 }, pdf).source_page).toBe(3);
    for (const bad of [0, 5, 2.5, -1, "2"]) expect(one({ page: bad }, pdf).source_page).toBeNull();
    expect(one({ page: 3 }).source_page).toBeNull();
  });

  it("keeps an ask hint only when it is one of the three", () => {
    expect(parseReading({ ask_hint: "both", items: [] }, source)!.ask_hint).toBe("both");
    expect(parseReading({ ask_hint: "none", items: [] }, source)!.ask_hint).toBeNull();
  });
});

describe("the quote check", () => {
  it("finds a quote whatever the spacing and line breaks", () => {
    expect(quoteInText("shall submit a Method Statement before 2026-12-20.", TEXT)).toBe(true);
    expect(one().source_checked).toBe(true);
  });

  it("does not claim a quote that is not there, is too short to prove anything, or comes from a PDF", () => {
    expect(one({ quote: "shall submit a Quality Plan" }).source_checked).toBe(false);
    expect(quoteInText("The", TEXT)).toBe(false);
    expect(one({}, { departments: [], text: null, pages: 2 }).source_checked).toBe(false);
  });
});

describe("parts and repeats", () => {
  const reading = (over: Partial<Reading>): Reading => ({ doc_type: null, summary: null, ask_hint: null, items: [], ...over });

  it("joins the parts of one document", () => {
    const merged = mergeReadings([reading({ summary: "One.", ask_hint: "technical" }), reading({ doc_type: "Scope", summary: "Two.", ask_hint: "commercial", items: [one()] })]);
    expect(merged).toMatchObject({ doc_type: "Scope", summary: "One.\n\nTwo.", ask_hint: "both" });
    expect(merged.items).toHaveLength(1);
    expect(mergeReadings([reading({}), reading({ ask_hint: "commercial" })]).ask_hint).toBe("commercial");
  });

  it("does not repeat a line, nor propose one a person already decided", () => {
    const items = [one(), one({ title: "method  STATEMENT." }), one({ kind: "task" }), one({ title: "Quality plan" })];
    const r = newSuggestions(items, [{ kind: "requirement", title: "Quality Plan" }]);
    expect(r.items.map((i) => itemKey(i))).toEqual(["requirement|method statement", "task|method statement"]);
    expect(r.over).toBe(0);
  });

  it("caps one file's lines and says how many were left out", () => {
    const many = Array.from({ length: 75 }, (_, i) => one({ title: `Item ${i}` }));
    const r = newSuggestions(many, []);
    expect([r.items.length, r.over]).toEqual([60, 15]);
  });
});

describe("the schema", () => {
  it("has no unions, which the model service refuses in numbers, and no length keywords it does not accept", () => {
    const json = JSON.stringify(readSchema());
    expect(json).not.toMatch(/anyOf|oneOf|"type":\[|maxLength|maxItems|"maximum"|"minimum"/);
  });
});
