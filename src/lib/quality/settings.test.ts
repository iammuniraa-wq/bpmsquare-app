import { describe, expect, it } from "vitest";
import { cleanCodes, DEFAULT_QUALITY_SETTINGS, resolveQualitySettings } from "./settings";

describe("quality settings", () => {
  it("fills every default for a missing or odd value", () => {
    expect(resolveQualitySettings(undefined)).toEqual(DEFAULT_QUALITY_SETTINGS);
    expect(resolveQualitySettings({ ncrChain: "x", rfiCodes: [], holdOnFailedTest: "no" })).toEqual(DEFAULT_QUALITY_SETTINGS);
  });
  it("keeps what was saved, with 'other' always on and an empty chain allowed", () => {
    const s = resolveQualitySettings({ stages: ["demould"], ncrChain: [], holdOnFailedTest: false, causes: [] });
    expect(s.stages).toEqual(["demould", "other"]);
    expect(s.ncrChain).toEqual([]);
    expect(s.holdOnFailedTest).toBe(false);
    expect(s.causes).toEqual([]);
  });
  it("refuses two codes with the same letter", () => {
    expect(cleanCodes([{ code: "A", label: "x" }, { code: "A", label: "y" }])).toBeNull();
  });
});
