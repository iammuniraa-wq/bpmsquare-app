import { describe, expect, it } from "vitest";
import { cfOnly, parseCheckCreate, parseNcrCreate, parseResults, parseRfi, parseSampleCreate, parseSubjects, pieceCodes, sanitizeResult } from "./writes";
import type { TemplateDef } from "./types";

const id = "11111111-1111-4111-8111-111111111111";
const def: TemplateDef = { signoffs: [], sections: [
  { id: "a", title: "A", items: [{ id: "p", label: "P", kind: "ok", per: "subject", na: false }, { id: "n", label: "N", kind: "number" }, { id: "c", label: "C", kind: "choice", options: ["x", "y"] }] },
  { id: "r", title: "R", repeat: { label: "R", min: 1, max: 2, start: 1 }, items: [{ id: "v", label: "V", kind: "number" }] },
] };

describe("writes", () => {
  it("keeps only answers the definition and the pieces can hold", () => {
    const r = sanitizeResult({ check: { n: { v: "12" }, c: { v: "z" }, p: { v: "ok" }, other: { v: 1 } }, subjects: { s1: { p: { v: "na" } }, stranger: { p: { v: "ok" } } }, rows: { r: [{ v: { v: 1 } }, {}, { v: { v: 3 } }], q: [] } }, def, ["s1"]);
    expect(r).toEqual({ check: { n: { v: 12 } }, subjects: {}, rows: { r: [{ v: { v: 1 } }, {}] } });
  });
  it("accepts at most 20 distinct pieces", () => {
    expect(parseSubjects([{ label: "a" }, { label: "A" }]).ok).toBe(false);
    expect(parseSubjects(Array.from({ length: 21 }, (_, i) => ({ label: `x${i}` }))).ok).toBe(false);
    expect(parseSubjects([{ element_item_id: id, piece_no: 2 }, { plan_entry_id: id }]).ok).toBe(true);
  });
  it("reads a typed piece code, whole first, then as code and piece number", () => {
    expect(pieceCodes("ZT-IPL-9001")).toEqual([{ sku: "ZT-IPL-9001", pieceNo: null }]);
    expect(pieceCodes(" ZT-IPL-9001 #3 ")).toEqual([{ sku: "ZT-IPL-9001 #3", pieceNo: null }, { sku: "ZT-IPL-9001", pieceNo: 3 }]);
    expect(pieceCodes("ZT-IPL-9001 12")[1]).toEqual({ sku: "ZT-IPL-9001", pieceNo: 12 });
    expect(pieceCodes("ZT-IPL-9001 #0")).toHaveLength(1);
  });
  it("needs a template and shaped ids", () => {
    expect(parseCheckCreate({}).ok).toBe(false);
    expect(parseCheckCreate({ template_id: id, project_id: "x" }).ok).toBe(false);
    expect(parseCheckCreate({ template_id: id }).ok).toBe(true);
  });
  it("defaults a sample to a 150 x 300 cylinder at 3, 7 and 28 days", () => {
    const r = parseSampleCreate({ mix_ref: "M40", cast_date: "2026-12-01", required_mpa: 40 });
    expect(r.ok && r.value).toMatchObject({ specimen: "cylinder", diameter_mm: 150, height_mm: 300, ages: [3, 7, 28], specimens_per_age: 3 });
    expect(parseSampleCreate({ mix_ref: "M40", cast_date: "2026-12-01", required_mpa: 0 }).ok).toBe(false);
  });
  it("never takes a typed strength, and refuses an unknown age or specimen", () => {
    const sample = { ages: [7], specimens_per_age: 2, cast_date: "2026-12-01" };
    const r = parseResults({ age_days: 7, tested_on: "2026-12-08", specimens: [{ no: 1, load_kn: 500, strength_mpa: 99 }, { no: 2 }] }, sample);
    expect(r.ok && r.value.specimens).toEqual([{ no: 1, load_kn: 500, weight_g: null }]);
    expect(parseResults({ age_days: 3, tested_on: "2026-12-08", specimens: [] }, sample).ok).toBe(false);
    expect(parseResults({ age_days: 7, tested_on: "2026-12-08", specimens: [{ no: 3, load_kn: 1 }] }, sample).ok).toBe(false);
  });
  it("checks an RFI's addresses and an NCR's copied photos", () => {
    expect(parseRfi({ to: "a@b.co, c@d.co", work: "slab" }).ok).toBe(true);
    expect(parseRfi({ to: ["nope"], work: "slab" }).ok).toBe(false);
    expect(parseNcrCreate({ title: "t", copy_file_ids: [id] }).ok).toBe(false);
    expect(cfOnly({ cf_a: 1, status: "done" })).toEqual({ cf_a: 1 });
  });
});
