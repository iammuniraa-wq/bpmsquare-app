import { describe, expect, it } from "vitest";
import { checksDue, pieceKey, templatesFor, type DueEntry } from "./today";
import { QUALITY_STAGES } from "./types";

const entry = (over: Partial<DueEntry>): DueEntry => ({ id: "e1", element_item_id: "i1", piece_no: 1, status: "planned", plan_date: "2026-12-10", cast_at: null, label: "W-1 #1", mould_id: "m1", mould_name: "T301", bay: "A", board: "precast", project_id: null, ...over });

describe("today", () => {
  it("lists pre-pour for the day's planned pieces and demould for the last three days, without the passed ones", () => {
    const entries = [
      entry({}), entry({ id: "e2", piece_no: 2, label: "W-1 #2", status: "released" }),
      entry({ id: "e3", piece_no: 3, label: "W-1 #3", status: "cast", plan_date: "2026-12-08", cast_at: "2026-12-08T09:00:00Z" }),
      entry({ id: "e4", piece_no: 4, label: "W-1 #4", status: "cast", plan_date: "2026-12-05", cast_at: "2026-12-05T09:00:00Z" }),
      entry({ id: "e5", piece_no: 5, label: "W-1 #5", plan_date: "2026-12-11" }),
    ];
    const due = checksDue(entries, new Set([`${pieceKey("i1", 2)}|pre_pour`]), "2026-12-10", QUALITY_STAGES);
    expect(due.map((g) => [g.stage, g.pieces.map((p) => p.plan_entry_id)])).toEqual([["pre_pour", ["e1"]], ["demould", ["e3"]]]);
    expect(checksDue(entries, new Set(), "2026-12-10", ["demould"]).map((g) => g.stage)).toEqual(["demould"]);
  });
  it("prefers the template of the mould's product group, else one without a group", () => {
    const t = [{ stage: "pre_pour", product_group: null, active: true, n: 1 }, { stage: "pre_pour", product_group: "hollow_core", active: true, n: 2 }, { stage: "pre_pour", product_group: "precast", active: false, n: 3 }];
    expect(templatesFor(t, "pre_pour", "hollow_core").map((x) => x.n)).toEqual([2]);
    expect(templatesFor(t, "pre_pour", "precast").map((x) => x.n)).toEqual([1]);
  });
});
