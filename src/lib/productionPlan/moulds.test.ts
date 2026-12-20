import { describe, expect, it } from "vitest";
import { mouldFields, parseAccepts } from "./moulds";
import { tipTextProblems } from "@/lib/infoTip";
import { PLAN_TIPS } from "./tips";

describe("a mould from a request", () => {
  it("needs a name and a kind to be made, and defaults to eight hours", () => {
    expect(mouldFields({ name: " Bay B1 ", kind: "Bay" }, true)).toEqual({ ok: true, value: { name: "Bay B1", kind: "Bay", capacity_hours: 8 } });
    expect(mouldFields({ kind: "Bay" }, true)).toEqual({ ok: false, error: "A mould needs a name" });
    expect(mouldFields({ name: "B1" }, true)).toEqual({ ok: false, error: "Say what kind of mould it is" });
  });
  it("an update reads only the fields it was given, and nothing else", () => {
    const r = mouldFields({ capacity_hours: 12, tenant_id: "other", id: "x" }, false);
    expect(r).toEqual({ ok: true, value: { capacity_hours: 12 } });
  });
  it("refuses hours outside a day", () => {
    expect(mouldFields({ capacity_hours: 0 }, false).ok).toBe(false);
    expect(mouldFields({ capacity_hours: 49 }, false).ok).toBe(false);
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
});
