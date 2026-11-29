import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { previewEstimate } from "@/lib/estimator/preview";
import type { PriceView } from "@/lib/estimator/preview";
import { EXCAVATION_STARTER } from "@/lib/estimator/starterTemplatesCivil";
import { carriedUnitCosts, isDirty } from "./shown";
import { costsToApply, isPriced, priceBarState, NO_CATALOGUE } from "./priceBarState";
import PriceBar from "./PriceBar";
import PriceCard from "./PriceCard";

// The price that stays in view on the estimate page. Two things are proved here with the real preview code: changing only the Soil of
// the Excavation and backfill starter moves the price (owner's practice run, 2026-11-29: "nothing changes"), and a saved estimate
// that goes dirty never shows an old price as the current one, whether the catalogue is still answering or did not answer.

const tpl = { inputs: EXCAVATION_STARTER.inputs, rates: EXCAVATION_STARTER.rates, rules: EXCAVATION_STARTER.rules };
const run = (params: Record<string, unknown>, unit_costs?: Record<string, number>) => {
  const r = previewEstimate({ template: tpl, granularity: EXCAVATION_STARTER.quote_granularity, params, margin_pct: 15, vat_pct: 15, unit_costs });
  if (!r.ok) throw new Error(r.issues[0]?.message);
  return r;
};
const SAVED = { exc_m3: 62400, soil_type: "clay", backfill_m3: 350, import_fill_m3: 0, dump_km: 15 };
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const clean = (h: string) => h.replace(/<!-- -->/g, "");

describe("Excavation and backfill: Soil alone changes the price", () => {
  it("sand, stiff clay and rock give three different customer totals for the same 62,400 m3", () => {
    const total = (soil: string) => run({ ...SAVED, soil_type: soil }).view.total;
    const [sand, clay, rock] = [total("sand"), total("clay"), total("rock")];
    expect(sand).toBeLessThan(clay);
    expect(clay).toBeLessThan(rock);
    for (const r of ["sand", "clay", "rock"].map((s) => run({ ...SAVED, soil_type: s }))) expect(isPriced(r.view)).toBe(true);
    // Rock adds the breaker as well as the slower dig.
    expect(rock / sand).toBeGreaterThan(2);
  });

  it("a saved estimate whose Soil is changed is dirty, drops its carried unit costs and asks the catalogue again", () => {
    const edited = { ...SAVED, soil_type: "rock" };
    expect(isDirty(SAVED, edited, 15, "15")).toBe(true);
    expect(carriedUnitCosts({ storedParams: SAVED, unitCosts: { fill: 48 } }, edited)).toBeUndefined();
    expect(carriedUnitCosts({ storedParams: SAVED, unitCosts: { fill: 48 } }, { ...SAVED })).toEqual({ fill: 48 });
  });

  it("with no imported fill the new Soil is priced at once, before the catalogue answers (no product line carries a quantity)", () => {
    const before = run(SAVED, { fill: 48 }).view.total;
    const pending = run({ ...SAVED, soil_type: "rock" }, undefined);
    expect(isPriced(pending.view)).toBe(true);
    expect(pending.view.total).not.toBe(before);
    const bar = priceBarState({ view: pending.view, status: "pricing", notes: [], blocked: null, savedTotal: before });
    expect(bar).toEqual({ kind: "price", total: pending.view.total, updating: true, delta: null });
  });

  it("with imported fill there is no figure until the catalogue answers, never the saved one", () => {
    const pending = run({ ...SAVED, soil_type: "rock", import_fill_m3: 100 }, undefined);
    expect(isPriced(pending.view)).toBe(false);
    expect(pending.view.total).toBe(0);
    expect(priceBarState({ view: pending.view, status: "pricing", notes: [], blocked: "Waiting for the catalogue prices.", savedTotal: 1 }))
      .toEqual({ kind: "none", reason: "Waiting for the catalogue prices.", updating: true, warn: false });
    const answered = run({ ...SAVED, soil_type: "rock", import_fill_m3: 100 }, { fill: 48 });
    expect(isPriced(answered.view)).toBe(true);
  });
});

describe("the unit costs a preview may apply", () => {
  const old = { key: "A", unit_costs: { pipe: 10 } };
  it("a saved estimate's own costs always; the catalogue's answer for the inputs on screen", () => {
    expect(costsToApply({ pipe: 7 }, old, "B", true)).toEqual({ pipe: 7 });
    expect(costsToApply(undefined, old, "A", false)).toEqual({ pipe: 10 });
    expect(costsToApply(undefined, null, "A", false)).toBeUndefined();
  });
  it("an answer for other inputs is used only while the new one is on its way, and dropped once the request has failed", () => {
    expect(costsToApply(undefined, old, "B", false)).toEqual({ pipe: 10 });
    expect(costsToApply(undefined, old, "B", true)).toBeUndefined();
  });
  it("is what the live preview uses", () => {
    const src = readFileSync(path.join(__dirname, "useLivePreview.ts"), "utf8");
    expect(src).toContain("costsToApply(fixedUnitCosts, costs, settled.key, !!failed)");
    expect(src).not.toContain("fixedUnitCosts ?? costs?.unit_costs");
  });
});

describe("what the bar says", () => {
  const view = run(SAVED).view;
  const base = { view, status: "ready" as const, notes: [], blocked: null, savedTotal: null };

  it("the same total the Price card shows", () => {
    const bar = priceBarState(base);
    expect(bar).toEqual({ kind: "price", total: view.total, updating: false, delta: null });
    const card = clean(renderToString(createElement(PriceCard, { view, options: null, money, state: { status: "ready", catalogue: true, unsaved: false, notes: [] } })));
    const html = clean(renderToString(createElement(PriceBar, { state: bar, money })));
    expect(card).toContain(`>${money(view.total)}</b>`);
    expect(html).toContain(`>${money(view.total)}</b>`);
    expect(html).toContain("Total including VAT");
    expect(html).not.toContain("Save changes");
  });

  it("unsaved changes of a saved estimate: how far the price moved, up or down, and the page's Save and Discard", () => {
    const up = priceBarState({ ...base, savedTotal: view.total - 1200.5 });
    const down = priceBarState({ ...base, savedTotal: view.total + 300 });
    expect(up).toMatchObject({ kind: "price", delta: 1200.5 });
    expect(down).toMatchObject({ kind: "price", delta: -300 });
    const save = { saving: false, busy: false, blocked: false, onSave: () => {}, onDiscard: () => {} };
    const html = clean(renderToString(createElement(PriceBar, { state: up, money, save })));
    expect(html).toContain("▲ +1,201 vs saved");
    expect(html).toContain('aria-label="Up 1,201 against the saved price"');
    expect(clean(renderToString(createElement(PriceBar, { state: down, money, save })))).toContain("▼ −300 vs saved");
    expect(clean(renderToString(createElement(PriceBar, { state: priceBarState({ ...base, savedTotal: view.total }), money, save })))).toContain("Same as saved");
    expect(html).toMatch(/data-guide="estimate\.save"[^>]*>(?:<[^>]*>)*Save changes/);
    expect(html).toContain("Discard");
    for (const b of [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0])) expect(b).toContain("min-height:44px");
    // Customer figures only: no cost and no margin.
    expect(html.replace(/<[^>]*>/g, " ")).not.toMatch(/cost|margin/i);
  });

  it("while it is updating it says so and compares nothing", () => {
    const bar = priceBarState({ ...base, status: "pricing", savedTotal: 1 });
    expect(bar).toMatchObject({ kind: "price", updating: true, delta: null });
    const html = clean(renderToString(createElement(PriceBar, { state: bar, money })));
    expect(html).toContain("Updating…");
    expect(html).not.toContain("vs saved");
  });

  it("inputs that do not compute show the reason, not the last figure that did; the Price card does the same", () => {
    const bar = priceBarState({ ...base, issue: "Volume to excavate must be at least 0.1." });
    expect(bar).toEqual({ kind: "none", reason: "Volume to excavate must be at least 0.1.", updating: false, warn: true });
    const html = clean(renderToString(createElement(PriceBar, { state: bar, money })));
    expect(html).toContain("Volume to excavate must be at least 0.1.");
    expect(html).not.toContain(money(view.total));
    const card = clean(renderToString(createElement(PriceCard, { view, options: null, money, state: { status: "ready", catalogue: true, unsaved: true, issue: "Volume to excavate must be at least 0.1.", stale: true, notes: [] } })));
    expect(card).not.toContain(money(view.total));
    expect(card).toContain("Volume to excavate must be at least 0.1.");
  });

  it("the catalogue not answering: the reason when a product line needs a cost, the price when none does", () => {
    const noView: PriceView = { ...view, sections: [], total: 0, problems: ["1 line has no cost yet: Imported selected fill."] };
    expect(priceBarState({ ...base, view: noView, status: "unavailable", notes: ["Could not reach the server to price from the catalogue."] }))
      .toEqual({ kind: "none", reason: "Could not reach the server to price from the catalogue.", updating: false, warn: true });
    expect(priceBarState({ ...base, view: noView, status: "unavailable" })).toMatchObject({ reason: NO_CATALOGUE });
    expect(priceBarState({ ...base, status: "unavailable" })).toMatchObject({ kind: "price", total: view.total });
  });

  it("nothing to price yet says why", () => {
    expect(priceBarState({ ...base, view: null })).toEqual({ kind: "none", reason: "Fill in the details to see a price.", updating: false, warn: false });
  });
});

describe("the wiring on the estimate page", () => {
  const page = readFileSync(path.join(__dirname, "EstimateWorkspace.tsx"), "utf8");
  const bar = readFileSync(path.join(__dirname, "PriceBar.tsx"), "utf8");

  it("one Save for a saved estimate, in the bar: none under the inputs", () => {
    expect(page.match(/act\.saveChanges/g)!.length).toBe(1);
    expect(page.match(/draft\.reset/g)!.length).toBe(1);
    expect(page).not.toContain("Discard changes");
    expect(page).toMatch(/save=\{saved && dirty \? \{[^}]*onSave: \(\) => void act\.saveChanges\(\), onDiscard: draft\.reset \} : undefined\}/);
  });

  it("the bar is drawn only for someone who may edit an unlocked estimate, from the same view and status as the Price card", () => {
    expect(page).toMatch(/\{t && editable && !blank && \(\s*<PriceBar /);
    expect(page).toContain("priceBarState({ view, status: liveStatus,");
    expect(page).toContain("state={{ status: liveStatus,");
    expect(page).toContain("savedTotal: saved && dirty ? saved.view.total : null");
  });

  it("is the shared sticky form footer, clear of the assistant's launcher, with theme tokens only", () => {
    expect(bar).toContain('className="bpm-form-footer"');
    expect(bar).toMatch(/justifyContent: "flex-start", paddingRight: 84/);
    expect(bar).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(readFileSync(path.join(__dirname, "../../../app/(app)/pipeline/[id]/TenderOverview.tsx"), "utf8")).toContain('className="bpm-form-footer"');
  });
});
