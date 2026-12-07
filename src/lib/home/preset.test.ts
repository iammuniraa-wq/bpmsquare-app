import { describe, expect, it } from "vitest";
import { resolveHomePreset, wantsClassicHome } from "./preset";

const on = { contract_projects: true, drawing_register: true, erp_insights: true } as const;

describe("resolveHomePreset", () => {
  it("needs the preset on the workspace and all three modules", () => {
    expect(resolveHomePreset({ home: { preset: "drawing_to_site" } }, on)).toBe("drawing_to_site");
    expect(resolveHomePreset({ home: { preset: "drawing_to_site" } }, { ...on, erp_insights: false })).toBeNull();
    expect(resolveHomePreset({ home: { preset: "drawing_to_site" } }, { ...on, drawing_register: undefined })).toBeNull();
    expect(resolveHomePreset({}, on)).toBeNull();
    expect(resolveHomePreset(null, on)).toBeNull();
  });
  it("ignores a value it does not know", () => {
    expect(resolveHomePreset({ home: { preset: "other" as never } }, on)).toBeNull();
  });
  it("lets the classic dashboard be opened on purpose", () => {
    expect(wantsClassicHome("classic")).toBe(true);
    expect(wantsClassicHome(["classic"])).toBe(true);
    expect(wantsClassicHome(undefined)).toBe(false);
  });
});
