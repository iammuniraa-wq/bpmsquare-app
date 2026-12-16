import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { buildProposal, type ProductProposal, type SourceRef } from "./proposal";
import { readSheet } from "./sheetParse";
import { sheetFixture } from "./testing/sheetFixture";
import type { Evidence } from "./sheetTypes";
import { lineNotes, placesOf, whereRead, whereValueRead } from "./whereRead";

const ref = (no: string, rev: string): SourceRef => ({ drawing_id: no, drawing_no: no, revision_id: no, rev_label: rev });
const build = (edits: ProductProposal["edits"] = []) => buildProposal({
  cfg: PCBS_CAD_MAPPING, base: "V2C-IPL-1001", typeCode: "IPL", main: { ref: ref("V2C-IPL-1001", "C"), read: readSheet(sheetFixture("V2C-IPL-1001-C-EXTERNAL WALL")) },
  sheets: [], rebar: { ref: ref("V2C-IPL-1001R", "B"), read: readSheet(sheetFixture("V2C-IPL-1001R")) }, edits,
})!;
const ev = (o: Partial<Evidence> = {}): Evidence => ({ page: 1, quote: "x", origin: "text", ...o });
const p = build();
const bare = { kind: "accessory" as const, origin: "text" as const, source: "s" };

describe("where a line was read", () => {
  it("names the drawing and the page the reading recorded, for every line of a real product", () => {
    for (const l of p.lines) {
      const doc = l.read_from === "rebar" ? "V2C-IPL-1001R Rev B" : "V2C-IPL-1001 Rev C";
      expect(whereRead(p, l)).toEqual({ text: `${doc}, ${placesOf(l.evidence)}`, check: null });
    }
    expect(p.lines.filter((l) => l.kind === "rebar").every((l) => l.read_from === "rebar")).toBe(true);
    expect(p.lines.filter((l) => l.kind === "accessory").every((l) => l.read_from === "main")).toBe(true);
    expect(whereValueRead(p, p.spec.area_m2!.evidence).text).toBe("V2C-IPL-1001 Rev C, page 1");
  });
  it("lists each page once, and names the sheet of a DXF instead of a page", () => {
    expect(placesOf([ev({ page: 3 }), ev(), ev({ page: 3 })])).toBe("pages 1 and 3");
    expect(placesOf([ev({ sheet: "Sheet A1" }), ev({ page: 2, sheet: "Model space" })])).toBe("Sheet A1 and Model space");
  });
  it("never gives a page that was not recorded", () => {
    expect(whereRead(p, { ...bare, evidence: [] }).text).toBe("Page not recorded");
    expect(whereRead(p, { ...bare, origin: "user", evidence: [] }).text).toBe("Typed by a person, not read from the drawing");
  });
  it("leaves the drawing out when an older reading did not record which one a mesh came from", () => {
    expect(whereRead(p, { ...bare, kind: "mesh", evidence: [ev()] }).text).toBe("Page 1");
    expect(whereRead(p, { ...bare, kind: "rebar", evidence: [ev()] }).text).toBe("V2C-IPL-1001R Rev B, page 1");
  });
  it("asks for a look at the page when the AI's words are not in the page's text", () => {
    expect(whereRead(p, { ...bare, evidence: [ev({ origin: "ai", verified: false })] }).check).toContain("Look at the page");
    expect(whereRead(p, { ...bare, evidence: [ev({ origin: "ai", verified: true })] }).check).toBeNull();
  });
  it("says what a person changed and that the item code is not from the drawing", () => {
    const acc = p.lines.find((l) => l.kind === "accessory" && l.sku)!;
    expect(lineNotes(p, acc)).toEqual(["Item code from your item table, not from the drawing"]);
    const q = build([{ path: `line.${acc.id}.qty`, value: 9, by: null, at: "" }, { path: `line.${acc.id}.sku`, value: "ZZ1", by: null, at: "" }, { path: "spec.volume_m3", value: 4, by: null, at: "" }]);
    expect(lineNotes(q, q.lines.find((l) => l.id === acc.id)!)).toEqual(["Quantity changed by a person", "Item code picked by a person"]);
    expect(whereRead(q, q.lines.find((l) => l.kind === "concrete")!).text).toMatch(/^Quantity typed by a person/);
    expect(whereValueRead(q, q.spec.volume_m3!.evidence).text).toBe("Typed by a person, not read from the drawing");
  });
  it("is shown on every row of the review and beside the key figures", () => {
    const src = readFileSync(path.join(process.cwd(), "src/components/drawings/ReviewBoard.tsx"), "utf8");
    expect(src).toContain("from={whereRead(p, l)}");
    expect(src).toContain("whereValueRead(p, v!.evidence).text");
  });
});
