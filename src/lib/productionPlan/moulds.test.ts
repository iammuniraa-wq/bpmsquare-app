import { describe, expect, it } from "vitest";
import { mouldFields, parseAccepts } from "./moulds";
import { tipTextProblems } from "@/lib/infoTip";
import { PLAN_TIPS } from "./tips";

describe("a mould from a request", () => {
  it("needs a name; the kind follows the board and a hollow-core line gets its 125 m", () => {
    expect(mouldFields({ name: " Table 1 mould A " }, true)).toEqual({ ok: true, value: { name: "Table 1 mould A", board: "precast", kind: "Casting table" } });
    expect(mouldFields({ name: "Bay 1 line 1", board: "hollow_core" }, true)).toEqual({ ok: true, value: { name: "Bay 1 line 1", board: "hollow_core", kind: "Hollow-core line", length_m: 125 } });
    expect(mouldFields({ kind: "Bay" }, true)).toEqual({ ok: false, error: "A mould needs a name" });
  });
  it("an update reads only the fields it was given, and nothing else", () => {
    expect(mouldFields({ casts_per_day: 2, tenant_id: "other", id: "x" }, false)).toEqual({ ok: true, value: { casts_per_day: 2 } });
  });
  it("keeps hours optional and inside a day when given", () => {
    expect(mouldFields({ name: "T", capacity_hours: 12 }, true)).toMatchObject({ ok: true, value: { capacity_hours: 12 } });
    expect(mouldFields({ capacity_hours: 0 }, false).ok).toBe(false);
    expect(mouldFields({ capacity_hours: 49 }, false).ok).toBe(false);
  });
  it("checks the table, the letter, the castings and the line length", () => {
    expect(mouldFields({ table_no: 14, slot: "B", bay: "Bay 1", length_m: 125 }, false)).toEqual({ ok: true, value: { table_no: 14, slot: "B", bay: "Bay 1", length_m: 125 } });
    expect(mouldFields({ table_no: 0 }, false).ok).toBe(false);
    expect(mouldFields({ slot: "ABCDE" }, false).ok).toBe(false);
    expect(mouldFields({ casts_per_day: 21 }, false).ok).toBe(false);
    expect(mouldFields({ casts_per_day: 1.5 }, false).ok).toBe(false);
    expect(mouldFields({ length_m: 1001 }, false).ok).toBe(false);
    expect(mouldFields({ board: "wall" }, false).ok).toBe(false);
  });
  it("checks the days a mould is down against each other and against what it already has", () => {
    expect(mouldFields({ down_from: "2026-12-22", down_to: "2026-12-24", down_note: "Heating" }, false)).toEqual({ ok: true, value: { down_from: "2026-12-22", down_to: "2026-12-24", down_note: "Heating" } });
    expect(mouldFields({ down_from: "2026-12-24", down_to: "2026-12-22" }, false).ok).toBe(false);
    expect(mouldFields({ down_to: "2026-12-22" }, false).ok).toBe(false);
    expect(mouldFields({ down_to: "2026-12-20" }, false, { down_from: "2026-12-22", down_to: null, board: "precast", length_m: null }).ok).toBe(false);
    expect(mouldFields({ down_from: "tomorrow" }, false).ok).toBe(false);
  });
  it("switching a mould back on clears the end day and the note", () => {
    expect(mouldFields({ down_from: null }, false, { down_from: "2026-12-22", down_to: "2026-12-24", board: "precast", length_m: null })).toEqual({ ok: true, value: { down_from: null, down_to: null, down_note: null } });
  });
  it("cleans the type list, typed or sent", () => {
    expect(parseAccepts("ipl, SPL ,ipl;pp")).toEqual(["IPL", "SPL", "PP"]);
    expect(parseAccepts(["a", " "])).toEqual(["A"]);
    expect(parseAccepts(undefined)).toEqual([]);
  });
});

describe("the Production plan explanations", () => {
  it("each stay inside the InfoTip limit", () => {
    for (const [key, text] of Object.entries(PLAN_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
  it("hold the keys the screens use", () => {
    for (const k of ["board", "casting", "line", "moulds", "toPlan", "suggested", "need", "plant", "accepts", "castsPerDay", "lineLength", "down", "workingDays", "closedDays", "hollowTypes", "orders", "release", "waiting", "projectTab", "size", "openings", "strands", "side", "building", "ask", "excel"]) expect(PLAN_TIPS, k).toHaveProperty(k);
  });
});
