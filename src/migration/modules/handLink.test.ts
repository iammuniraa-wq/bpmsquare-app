import { describe, expect, it } from "vitest";
import { handLines, menuLink } from "./buildInput";
import type { ModuleDef, StepDef } from "./types";

describe("the link of a by-hand item", () => {
  it("is built from the system's address and the menu item, and from nothing else", () => {
    expect(menuLink("https://x.operations.dynamics.com/", "LedgerParameters", "NEW1")).toBe("https://x.operations.dynamics.com/?cmp=NEW1&mi=LedgerParameters");
    expect(menuLink("https://x.operations.dynamics.com", "LedgerParameters", null)).toBe("https://x.operations.dynamics.com/?mi=LedgerParameters");
    expect(menuLink("https://x.operations.dynamics.com", undefined, "NEW1")).toBeNull();
    expect(menuLink(null, "LedgerParameters", "NEW1")).toBeNull();
    expect(menuLink("http://x.example.com", "LedgerParameters", "NEW1")).toBeNull();
    expect(menuLink("https://x.example.com", "a b&c", "NEW1")).toBeNull();
    expect(menuLink("https://x.example.com", "Parameters", "N&W")).toBe("https://x.example.com/?mi=Parameters");
  });

  it("is on the hand line when the definition names the menu item, and null when it does not", () => {
    const step = { kind: "manual", id: "m", label: "Set by hand", group: "g", items: [{ id: "a", label: "A", detail: "", d365: "Menu > A", menuItem: "ItemA" }, { id: "b", label: "B", detail: "", d365: "Menu > B" }] } as unknown as StepDef;
    const def = { id: "gl", available: true, steps: [step], coverage: [] } as unknown as ModuleDef;
    const lines = handLines([def], new Map(), new Set(), () => false, (mi) => menuLink("https://x.example.com", mi, "NEW1"));
    expect(lines.map((l) => l.link)).toEqual(["https://x.example.com/?cmp=NEW1&mi=ItemA", null]);
  });
});
