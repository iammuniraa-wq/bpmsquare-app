import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { ZATCA_TIPS } from "./tips";
import { ZATCA_CODE_TEXT } from "./messages";

describe("ZATCA screen texts", () => {
  it("every InfoTip text holds to the limit", () => {
    expect(Object.entries(ZATCA_TIPS).flatMap(([k, t]) => tipTextProblems(t).map((p) => `${k}: ${p}`))).toEqual([]);
  });
  it("every plain reason is one short sentence or two", () => {
    expect(Object.entries(ZATCA_CODE_TEXT).flatMap(([k, m]) => tipTextProblems(m.text).map((p) => `${k}: ${p}`))).toEqual([]);
  });
});
