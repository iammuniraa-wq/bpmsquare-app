import { describe, expect, it } from "vitest";
import { howOf, pacedSeconds } from "./how";
import type { StepDef } from "./types";

const ent = (over: Record<string, unknown> = {}): StepDef => ({ id: "x", kind: "entity", label: "X", group: "g", entity: { name: "X", ...over } } as unknown as StepDef);
const manual = { id: "m", kind: "manual", label: "M", group: "g", items: [] } as unknown as StepDef;

describe("howOf", () => {
  it("hands manual items", () => expect(howOf(manual, { listFound: null, planned: 0, writable: null })).toBe("hand"));
  it("hands an item with no list", () => expect(howOf(ent(), { listFound: false, planned: 3, writable: null })).toBe("hand"));
  it("hands journals", () => expect(howOf(ent({ journal: true }), { listFound: true, planned: 3, writable: true })).toBe("hand"));
  it("checks what cannot be written", () => {
    expect(howOf(ent({ write: "never" }), { listFound: true, planned: 3, writable: true })).toBe("checked");
    expect(howOf(ent(), { listFound: true, planned: 3, writable: false })).toBe("checked");
  });
  it("uses odata up to 500 and a package above", () => {
    expect(howOf(ent(), { listFound: true, planned: 500, writable: true })).toBe("odata");
    expect(howOf(ent(), { listFound: true, planned: 501, writable: true })).toBe("odata");
    expect(howOf(ent({ target: "T" }), { listFound: true, planned: 501, writable: true })).toBe("package");
  });
  it("paces by one request a second", () => expect(pacedSeconds(120)).toBe(120));
});
