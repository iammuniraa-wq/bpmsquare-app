import { describe, expect, it } from "vitest";
import { PRECAST_STARTER, starterRows } from "./starter";
import { parseTemplateDef } from "./template";

describe("precast starter set", () => {
  it("every definition passes the same door as the editor, unchanged", () => {
    for (const t of PRECAST_STARTER.templates) {
      const r = parseTemplateDef(t.definition);
      expect(r.ok ? "ok" : `${t.key}: ${r.error}`).toBe("ok");
      expect(t.name.length).toBeLessThanOrEqual(120);
    }
  });
  it("has ten templates with unique keys and names", () => {
    expect(PRECAST_STARTER.templates).toHaveLength(10);
    expect(new Set(PRECAST_STARTER.templates.map((t) => t.key)).size).toBe(10);
    expect(new Set(PRECAST_STARTER.templates.map((t) => t.name.toLowerCase())).size).toBe(10);
    expect(PRECAST_STARTER.ncrChain).toHaveLength(4);
  });
  it("names no client, supplier or person", () => {
    expect(JSON.stringify(PRECAST_STARTER)).not.toMatch(/pcbs|precast concrete building|vikas|bim|kamco|mr\.|eng\./i);
  });
});

describe("starterRows", () => {
  it("adds every template once: a second run adds none", () => {
    const first = starterRows("t", "u", new Set());
    expect(first).toHaveLength(10);
    expect(starterRows("t", "u", new Set(first.map((r) => r.starter_key)))).toEqual([]);
  });
});
