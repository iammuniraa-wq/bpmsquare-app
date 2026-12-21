import { describe, expect, it } from "vitest";
import { coverageProblems } from "./coverage";
import { MODULES } from "./defs";
import { isFloorId } from "./floors";
import type { ModuleDef, StepDef } from "./types";

const built = MODULES.filter((m) => m.available);
const ids = (m: ModuleDef): string[] => m.steps.map((s) => `${m.id}:${s.id}`);
const all = new Set<string>(MODULES.flatMap(ids));
const entity = (s: StepDef): s is Extract<StepDef, { kind: "entity" }> => s.kind === "entity";

describe("module definitions", () => {
  it("has unique step ids inside a module", () => {
    for (const m of MODULES) expect(new Set(m.steps.map((s) => s.id)).size, m.id).toBe(m.steps.length);
  });
  it("names real items in after and refs", () => {
    for (const m of built) for (const s of m.steps) {
      for (const a of s.after ?? []) expect(all.has(a), `${m.id}:${s.id} after ${a}`).toBe(true);
      if (entity(s)) for (const r of s.entity.refs ?? []) expect(all.has(r.item), `${m.id}:${s.id} ref ${r.item}`).toBe(true);
    }
  });
  it("has no cycle in after", () => {
    const edges = new Map<string, string[]>(built.flatMap((m) => m.steps.map((s) => [`${m.id}:${s.id}`, (s.after ?? []) as string[]] as const)));
    const state = new Map<string, number>();
    const visit = (n: string): void => {
      if (state.get(n) === 2) return;
      expect(state.get(n), `cycle at ${n}`).not.toBe(1);
      state.set(n, 1);
      for (const a of edges.get(n) ?? []) visit(a);
      state.set(n, 2);
    };
    for (const n of edges.keys()) visit(n);
  });
  it("gives every verified item a set and keys", () => {
    for (const m of built) for (const s of m.steps.filter(entity)) if (s.entity.verified) {
      expect(s.entity.set, `${m.id}:${s.id} set`).toBeTruthy();
      if (s.entity.shape !== "one") expect(s.entity.keys?.length, `${m.id}:${s.id} keys`).toBeGreaterThan(0);
    }
  });
  it("puts every step on a known floor", () => {
    for (const m of built) for (const s of m.steps) if (s.floor) expect(isFloorId(s.floor), `${m.id}:${s.id}`).toBe(true);
  });
  it("has no coverage problems", () => {
    for (const m of built) expect(coverageProblems(m), m.id).toEqual([]);
  });
});
