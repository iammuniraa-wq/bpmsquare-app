import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, type CardsInput } from "./cards";
import type { Row } from "./compare";
import { MODULES, MODULE_BY_ID } from "./defs";
import { floorOf } from "./floors";
import { howOf } from "./how";
import { loadPlan, type LoadItem } from "./loadPlan";
import { emptyEvidence, type ItemEvidence } from "./plan";
import type { Answer, StepDef } from "./types";

// Made-up companies only: SRC copied to NEW1 inside one D365.
const defs = MODULES.filter((m) => m.available);
const INV = MODULE_BY_ID.inv;
const step = (id: string): StepDef => INV.steps.find((s) => s.id === id)!;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });

/** A source that holds one record in every list of the inventory floor, unless told otherwise. */
function fixture(source: Partial<Record<string, Row[]>> = {}): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  for (const m of defs) for (const s of m.steps) {
    if (s.kind === "questions") continue;
    const id = `${m.id}:${s.id}`;
    const rows = source[id] ?? (m.id === "inv" && s.kind === "entity" ? [{ Name: "X" }] : []);
    evidence[id] = s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: [] } }) : ev({ source: [], sourceCount: 0 });
  }
  return { defs, start: "copy", source: SRC, targets: [NEW1], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers: [], decisions: [] };
}
const answer = (key: string, value: string): Answer & { module: "inv" } => ({ module: "inv", key, value, source: { kind: "user" } });
const stateOf = (input: CardsInput, id: string) => buildPicture(input).items.find((i) => i.id === `inv:${id}` && i.company === "NEW1")!;

describe("the questions of the products and warehouses floor", () => {
  it("has two questions: the codes are asked once the set-up is copied", () => {
    expect(INV.questions.map((q) => q.key)).toEqual(["scope", "codes"]);
    const ids = cardsOf(fixture()).map((c) => c.id);
    expect(ids).toContain("decide:inv:scope");
    expect(ids).not.toContain("decide:inv:codes");
    expect(cardsOf({ ...fixture(), answers: [answer("scope", "Copy")] }).map((c) => c.id)).toContain("decide:inv:codes");
  });

  it("switches every item off for Leave out, and only then", () => {
    for (const s of INV.steps) {
      if (s.kind === "questions") continue;
      expect(s.on, s.id).toBe("scope");
      if (s.kind !== "entity") continue;
      for (const value of INV.questions[0].options) {
        const item = stateOf({ ...fixture(), answers: [answer("scope", value)] }, s.id);
        expect(item.state === "off", `${s.id} with scope = ${value}`).toBe(value === "Leave out");
      }
    }
  });

  it("recommends Copy when the source has warehouses, and Leave out when it has none", () => {
    const rec = (input: CardsInput) => cardsOf(input).find((c) => c.id === "decide:inv:scope")?.options[0].label;
    expect(rec(fixture())).toBe("Copy");
    expect(rec(fixture({ "inv:wh": [] }))).toBe("Leave out");
  });
});

describe("the load order and how each item is written", () => {
  const order = (): string[] => {
    const items: LoadItem[] = [];
    for (const m of defs) m.steps.forEach((s, n) => {
      if (s.kind === "questions" || s.kind === "manual") return;
      items.push({ id: `${m.id}:${s.id}`, floor: s.floor ?? floorOf(s, m.id), state: "ready", how: "odata", order: n, after: [...(s.after ?? [])], reconcile: s.kind === "reconcile" });
    });
    return loadPlan(items).map((i) => i.id);
  };

  it("loads sites, warehouses and locations in the order D365 needs, before receivables", () => {
    const all = order();
    const at = (id: string) => all.indexOf(id);
    for (const [a, b] of [["site", "wh"], ["wh", "loc"], ["lprof", "loc"], ["zone", "loc"], ["zgrp", "zone"], ["lfmt", "lprof"]]) expect(at(`inv:${a}`), `${a} before ${b}`).toBeLessThan(at(`inv:${b}`));
    const lastInv = Math.max(...all.map((id, n) => (id.startsWith("inv:") ? n : -1)));
    const firstAr = all.findIndex((id) => id.startsWith("ar:"));
    expect(lastInv).toBeLessThan(firstAr);
  });

  it("checks the shared lists, writes sites, and keeps an item whose list is unknown by hand", () => {
    const facts = { listFound: true, planned: 3, writable: null };
    for (const id of ["uom", "cat", "hier"]) expect(howOf(step(id), facts), id).toBe("checked");
    expect(howOf(step("site"), facts)).toBe("odata");
    expect(howOf(step("site"), { ...facts, listFound: false })).toBe("hand");
    expect(howOf(step("loc"), { ...facts, listFound: false })).toBe("hand");
  });

  it("shows a shared list as already there in a copy inside one D365", () => {
    const input = { ...fixture(), answers: [answer("scope", "Copy")] };
    for (const id of ["uom", "uomc", "tdg", "hier", "cat", "role"]) expect(stateOf(input, id).state, id).toBe("shared");
  });
});

describe("references between the lists", () => {
  it("finds a warehouse whose site is not in the plan", () => {
    const input = { ...fixture({ "inv:site": [{ SiteId: "S1" }], "inv:wh": [{ WarehouseId: "W1", OperationalSiteId: "S9" }, { WarehouseId: "W2", OperationalSiteId: "S1" }] }), answers: [answer("scope", "Copy")] };
    const wh = stateOf(input, "wh");
    const refs = wh.plan!.problems.filter((p) => p.kind === "ref");
    expect(refs.map((p) => p.key)).toEqual(["W1"]);
    expect(refs[0].item).toBe("inv:site");
  });

  it("keeps the set-up D365 offers no list for as ticks by hand, read and written by nobody", () => {
    const ids = INV.steps.map((x) => x.id);
    const hand = INV.steps.find((x) => x.id === "hand");
    const ticks = hand?.kind === "manual" ? hand.items : [];
    for (const id of ["sdg", "img", "ig", "igpcheck", "ijn", "par"]) {
      expect(ids, id).not.toContain(id);
      const tick = ticks.find((x) => x.id === id);
      expect(tick?.d365, id).toBeTruthy();
      expect(tick?.assist, id).toBeUndefined();
      expect(INV.coverage.find((c) => c.state === "manual" && c.step === "hand" && c.tick === id), id).toBeTruthy();
    }
    expect(INV.steps.some((x) => (x.after ?? []).some((a) => /^inv:(sdg|img|ig|igp|ijn|par)$/.test(a)))).toBe(false);
  });

  it("uses the list names read on the live system, and trusts none of them before it is read", () => {
    const set = (id: string) => { const x = step(id); return x.kind === "entity" ? x.entity.set : null; };
    expect(["lfmt", "lprof", "zgrp", "zone", "aisle", "loc", "tdg"].map(set)).toEqual(["WarehouseLocationFormats", "WarehouseLocationProfiles", "WarehouseZoneGroups", "WarehouseZones", "WarehouseAisles", "WarehouseLocations", "TrackingDimensionGroups"]);
    expect(INV.steps.some((x) => x.kind === "entity" && x.entity.verified)).toBe(false);
  });
});
