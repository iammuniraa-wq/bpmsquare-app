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
import QuantitiesPanel from "./QuantitiesPanel";
import { quantityGroups, quantityText } from "./quantities";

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
    expect(page).toMatch(/const barSave = saved && editable && dirty \? \{[^}]*onSave: \(\) => void act\.saveChanges\(\), onDiscard: draft\.reset \} : undefined;/);
  });

  it("the bar is drawn only for someone who may edit an unlocked estimate, from the same view and status as the Price card", () => {
    expect(page).toContain("{t && editable && !blank && <PriceBar money={money} state={barState} save={barSave} stage={stage} label={figureLabel} />}");
    expect(page).toContain("const barState = priceBarState({ view, status: liveStatus,");
    expect(page).toContain("state={{ status: liveStatus,");
    expect(page).toContain("savedTotal: saved && dirty ? saved.view.total : null");
  });

  it("is the shared sticky form footer, clear of the assistant's launcher, with theme tokens only", () => {
    expect(bar).toContain('"bpm-form-footer est-pricebar"');
    expect(bar).toMatch(/justifyContent: "flex-start", paddingRight: 84/);
    expect(bar).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(readFileSync(path.join(__dirname, "../../../app/(app)/pipeline/[id]/TenderOverview.tsx"), "utf8")).toContain('className="bpm-form-footer tender-savebar"');
  });
});

describe("the wide model layout (after the Fence Design Studio)", () => {
  const page = readFileSync(path.join(__dirname, "EstimateWorkspace.tsx"), "utf8");
  const css = readFileSync(path.join(__dirname, "../../../app/globals.css"), "utf8").split("\r").join("");
  const wide = css.slice(css.indexOf("@media (min-width: 1280px) {\n  .est-grid[data-stage"));
  const view = run(SAVED).view;
  const lines = run({ ...SAVED, soil_type: "rock", import_fill_m3: 120 }, { fill: 48 });

  it("the quantities are the estimate's lines in their groups, with no money line among the rows, and each group carries its cost", () => {
    const groups = quantityGroups(lines.lines, lines.summary.by_group);
    expect(groups.map((g) => g.name)).toEqual(["31 23 16 Excavation", "31 23 23 Fill and compaction", "Disposal of surplus", "Overhead"]);
    // The groups' costs are the summary's own and add up to the estimate's cost; the overhead is a cost with no quantity row.
    expect(groups.map((g) => g.cost)).toEqual(lines.summary.by_group.map((g) => g.cost));
    expect(groups[3].rows).toEqual([]);
    expect(groups.every((g) => g.change === null)).toBe(true);
    // Against the saved estimate (stiff clay, no rock breaking): excavation went up, disposal did not move.
    const moved = quantityGroups(lines.lines, lines.summary.by_group, run({ ...SAVED, import_fill_m3: 120 }, { fill: 48 }).summary.by_group);
    expect(moved[0].change).toBeGreaterThan(0);
    expect(moved[2].change).toBe(0);
    expect(groups[0].rows.map((r) => r.name)).toEqual(["Excavation (excavator with operator)", "Rock breaking (hydraulic breaker)"]);
    expect(groups.flatMap((g) => g.rows).some((r) => /overhead/i.test(r.name) || r.uom === "cost")).toBe(false);
    // Sand has no rock breaking: a line with no quantity is not listed.
    const sand = quantityGroups(run({ ...SAVED, soil_type: "sand" }).lines, []);
    expect(sand.flatMap((g) => g.rows).map((r) => r.name)).not.toContain("Rock breaking (hydraulic breaker)");
    expect(quantityText(1163437.5)).toBe("1,163,438");
    expect(quantityText(12.345)).toBe("12.35");
  });

  it("the panel ends with the customer total, the same figure and wording as the Price card, and says when it is updating or cannot price", () => {
    const groups = quantityGroups(lines.lines, lines.summary.by_group);
    const panel = (state: Parameters<typeof priceBarState>[0]) => clean(renderToString(createElement(QuantitiesPanel, { groups, state: priceBarState(state), money, initialOpen: true })));
    const base = { view, status: "ready" as const, notes: [], blocked: null, savedTotal: null };
    const open = panel(base);
    expect(open).toMatch(/aria-expanded="true"/);
    expect(open).toContain("Rock breaking (hydraulic breaker)");
    expect(open.indexOf("est-qty-total")).toBeGreaterThan(open.indexOf("est-qty-rows"));
    expect(open).toMatch(new RegExp(`Total including VAT</span><b[^>]*>${money(view.total)}</b>`));
    // Each group's figure is its cost and says so; the customer total is the only figure called a total. No margin anywhere.
    expect(open).toMatch(new RegExp(`31 23 16 Excavation</span><span[^>]*class="est-qty-cost"[^>]*>Cost ${money(groups[0].cost!)}`));
    expect(open.match(/Total including VAT/g)!.length).toBe(1);
    expect(open.replace(/<[^>]*>/g, " ")).not.toMatch(/margin/i);
    const moved = quantityGroups(lines.lines, lines.summary.by_group, run({ ...SAVED, import_fill_m3: 120 }, { fill: 48 }).summary.by_group);
    expect(clean(renderToString(createElement(QuantitiesPanel, { groups: moved, state: priceBarState(base), money, initialOpen: true })))).toMatch(/aria-label="Up [\d,]+ against the saved estimate"/);
    expect(panel({ ...base, status: "pricing" })).toContain("Updating…");
    const none = panel({ ...base, issue: "Volume to excavate must be at least 0.1." });
    expect(none).toContain("Volume to excavate must be at least 0.1.");
    expect(none).not.toContain(money(view.total));
    // No current price: the groups' costs are not shown as current either.
    expect(none).not.toContain("est-qty-cost");
    // Closed (the default before the browser is asked): only the toggle; and nothing at all without quantities.
    const closed = clean(renderToString(createElement(QuantitiesPanel, { groups, state: priceBarState(base), money })));
    expect(closed).toContain("Quantities");
    expect(closed).not.toContain("est-qty-panel");
    expect(renderToString(createElement(QuantitiesPanel, { groups: [], state: priceBarState(base), money }))).toBe("");
  });

  it("the head above the model is the same price bar, with the one Save; the bottom bar steps aside there", () => {
    const save = { saving: false, busy: false, blocked: false, onSave: () => {}, onDiscard: () => {} };
    const head = clean(renderToString(createElement(PriceBar, { variant: "head", state: priceBarState({ view, status: "ready", notes: [], blocked: null, savedTotal: view.total - 10 }), money, save })));
    expect(head).toContain('class="est-pricehead"');
    expect(head).toContain(money(view.total));
    expect(head).toContain("Save changes");
    expect(page.match(/<PriceBar /g)!.length).toBe(2);
    expect(page).toContain('<PriceBar variant="head" money={money} state={barState} save={barSave} label={figureLabel} />');
    expect(wide).toContain('.est-pricebar[data-stage="true"] { display: none; }');
    expect(css).toContain(".est-pricehead, .est-qty { display: none; }");
  });

  it("only a page with a model gets the stage; the inputs and the price card are one column that scrolls by itself", () => {
    expect(page).toContain('<div className="est-grid" data-stage={stage || undefined}>');
    expect(page).toMatch(/const stage = !!t && !!picture\.model && /);
    expect(wide).toMatch(/\.est-grid\[data-stage="true"\] > \.est-side \{[^}]*max-height: var\(--est-fit\); overflow-y: auto;/);
    expect(wide).toContain("--est-viewer-h:");
    expect(readFileSync(path.join(__dirname, "../BuildingViewer.tsx"), "utf8")).toContain('height: "var(--est-viewer-h, clamp(300px, 52vw, 520px))"');
    // Below the wide layout the wrapper is no box at all, so the page is laid out as before.
    expect(css).toContain(".est-side { display: contents; }");
  });

  it("a changed group cost is marked for a moment, and not at all for someone who asked for reduced motion", () => {
    expect(readFileSync(path.join(__dirname, "QuantitiesPanel.tsx"), "utf8")).toContain('<span key={g.cost} className="est-qty-cost"');
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .est-qty-cost { animation: none !important; } }");
    // The panel is drawn by the working page only: never in the customer preview.
    expect(readFileSync(path.join(__dirname, "CustomerPreview.tsx"), "utf8")).not.toMatch(/QuantitiesPanel|quantityGroups/);
  });

  it("the bars are opaque and the total is the largest figure on them", () => {
    expect(css).toContain(".bpm-form-footer.est-pricebar { background-color: var(--panel);");
    expect(css).toMatch(/\.est-price-fig > b \{ font-size: 24px; font-weight: 700;[^}]*color: var\(--ink\); font-variant-numeric: tabular-nums;/);
    expect(css).toMatch(/\.est-price-delta \{[^}]*color: var\(--ink\); background: var\(--panel2\);/);
  });
});

describe("a tender estimate shows the cost the BOQ is priced from, not a total with VAT (owner decision 2026-11-29)", () => {
  const LABEL = "Cost for BOQ, excl. VAT";
  const view = run(SAVED).view;
  const tender = { view, status: "ready" as const, notes: [], blocked: null, savedTotal: null };

  it("the bar, the quantities panel and the card all show the cost, named so, and never the total including VAT", () => {
    const state = priceBarState({ ...tender, cost: { now: 192084.07, saved: null } });
    expect(state).toEqual({ kind: "price", total: 192084.07, updating: false, delta: null });
    const bar = clean(renderToString(createElement(PriceBar, { state, money, label: LABEL })));
    expect(bar).toContain(LABEL);
    expect(bar).toContain(money(192084.07));
    expect(bar).not.toContain("Total including VAT");
    expect(bar).not.toContain(money(view.total));
    const groups = quantityGroups([{ code: "a", group_key: "g", description: "Dig", uom: "h", qty: 320 }], [{ key: "g", name: "Excavation", cost: 46400 }]);
    const panel = clean(renderToString(createElement(QuantitiesPanel, { groups, state, money, initialOpen: true, totalLabel: LABEL })));
    expect(panel).toMatch(new RegExp(`${LABEL}</span><b[^>]*>${money(192084.07)}</b>`));
    expect(panel).not.toContain("Total including VAT");
    const card = clean(renderToString(createElement(PriceCard, { view, options: null, money, boqCost: 192084.07, state: { status: "ready", catalogue: false, unsaved: false, notes: [] } })));
    expect(card).toContain(LABEL);
    expect(card).toContain(money(192084.07));
    expect(card).not.toContain("Total including VAT");
    expect(card).not.toContain("Total before VAT");
    expect(card).not.toMatch(/VAT \d+%/);
  });

  it("the move against the saved estimate is the move of the cost", () => {
    const state = priceBarState({ ...tender, savedTotal: 999999, cost: { now: 200000, saved: 192084.07 } });
    expect(state).toMatchObject({ kind: "price", total: 200000, delta: 7915.93 });
    expect(clean(renderToString(createElement(PriceBar, { state, money, label: LABEL })))).toMatch(/against the saved cost/);
  });

  it("no cost yet, or inputs that do not compute, show no figure, exactly as for a price", () => {
    expect(priceBarState({ ...tender, cost: { now: null, saved: null } })).toMatchObject({ kind: "none", warn: false });
    expect(priceBarState({ ...tender, issue: "Depth must be more than 0", cost: { now: 5, saved: null } })).toMatchObject({ kind: "none", warn: true });
  });

  it("a standard estimate is untouched: the same words and the customer total", () => {
    const state = priceBarState(tender);
    expect(state).toMatchObject({ kind: "price", total: view.total });
    const card = clean(renderToString(createElement(PriceCard, { view, options: null, money, state: { status: "ready", catalogue: false, unsaved: false, notes: [] } })));
    expect(card).toContain("Total including VAT");
    expect(card).toContain("Total before VAT");
    expect(card).toContain("3. Price");
  });
});
