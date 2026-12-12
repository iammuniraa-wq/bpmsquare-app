import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WorksheetState } from "@/lib/tender/rateWorksheet/server";
import type { WsRow } from "@/lib/tender/rateWorksheet/rules";

// Rate worksheet, the screen as the server first draws it (docs/design/rate-worksheet.md): the figures of C1005, the cost as the large
// figure, the rate and amount the BOQ line would get, one Save, and nothing that claims to be AI. With RW_SHOT_DIR set the markup is
// also written there, so the screen can be opened in a browser without a login or a database.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/pipeline/x/rate-worksheet/y",
}));

import RateWorksheet from "./RateWorksheet";
import RateWorksheetEntry from "./RateWorksheetEntry";
import { TenantProvider } from "@/lib/tenant-context";

const clean = (h: string) => h.replace(/<!-- -->/g, "");
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const BOQ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01";
const row = (group: WsRow["group"], description: string, uom: string, qty_per_unit: number, rate: number, waste_pct = 0): WsRow => ({ group, description, uom, qty_per_unit, waste_pct, rate, product_id: null });
const C1005: WsRow[] = [
  row("materials", "HDPE liner 2.0 mm, delivered", "M2", 1, 22, 8),
  row("materials", "Welding rod", "kg", 0.02, 18),
  row("labour", "Liner crew", "hour", 0.12, 24),
  row("equipment", "Wedge welding machine", "hour", 0.05, 30),
  row("equipment", "Loader with operator", "hour", 0.01, 90),
  row("subcontract", "Seam testing, third party", "M2", 1, 1.2),
];
const base: WorksheetState = {
  deal: { id: OPP, ref: "OPP-0044", title: "Wastewater plant civil works" }, currency: "SAR",
  line: { boq_id: BOQ, item_no: "C1005", description: "HDPE membrane 2.0 mm", qty: 4000, uom: "M2", rate: 38.71, amount: 154840, unit_cost: 33.66, markup_pct: 15, discount_pct: 0, price_source: "estimate", price_source_ref: "EST-0012" },
  worksheet: { estimate_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01", ref: "EST-0012", name: "Rate worksheet C1005 HDPE membrane 2.0 mm", updated_at: "2026-11-29T10:00:00.000Z", overhead_pct: 10, saved_for_qty: 4000, rows: C1005 },
  link: { id: "l1", applied: true, stale: false, applied_cost: 33.66 }, other_estimates: [], locked: null, can_edit: true, default_overhead_pct: 10,
};
const draw = (state: WorksheetState) => clean(renderToString(createElement(RateWorksheet, { opportunityId: OPP, initial: state, backHref: `/pipeline/${OPP}?tab=boq` })));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const shot = (name: string, html: string) => {
  const dir = process.env.RW_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.body.html`), html, "utf8");
};

describe("the rate worksheet of C1005", () => {
  const html = draw(base);
  const words = text(html);
  shot("applied", html);

  it("the large figure is the cost per unit, excluding VAT; the rate and the amount are what the BOQ line gets", () => {
    expect(words).toContain("Cost per M2, excl. VAT");
    expect(words).toContain("SAR 33.66");
    expect(words).toMatch(/Cost for 4,000 M2\s+SAR 134,640\.00/);
    expect(words).toContain("Markup 15%");
    expect(words).toContain("SAR 38.71");
    expect(words).toContain("SAR 154,840.00");
    expect(words).toMatch(/Direct cost\s+30\.60/);
  });

  it("four groups, each with its cost per unit, and every row's cost per unit", () => {
    for (const g of ["Materials", "Labour", "Equipment", "Subcontract"]) expect(words).toContain(g);
    for (const n of ["23.76", "0.36", "2.88", "1.50", "0.90", "1.20", "24.12", "2.40"]) expect(words).toContain(n);
    expect((html.match(/aria-expanded="true"/g) ?? []).length).toBe(4);
  });

  it("one Save, in the page header, and it is a submit tied to the form", () => {
    const src = readFileSync(path.join(__dirname, "RateWorksheet.tsx"), "utf8");
    expect(src.match(/data-guide="rate_worksheet\.save"/g)!.length).toBe(1);
    expect(src).toMatch(/<HeaderActions>[\s\S]*type="submit" form=\{formId\}/);
    expect(src).not.toContain("bpm-form-footer");
    expect(src).toContain("All changes saved");
    expect(words).toContain("Prices the BOQ line");
  });

  it("claims no AI and offers none", () => {
    expect(words).not.toMatch(/\bAI\b/);
    expect(words.toLowerCase()).not.toContain("suggest");
  });

  it("explanations sit behind an i, not on the screen", () => {
    expect(words).not.toContain("How much of the resource one BOQ unit needs");
    expect((html.match(/<p[ >]/g) ?? []).length).toBe(0);
  });
});

describe("other states", () => {
  it("a line with no worksheet yet: empty groups, nothing to apply, the workspace default overhead", () => {
    const html = draw({ ...base, worksheet: null, link: null, line: { ...base.line, rate: 0, amount: 0, unit_cost: null, price_source: null, price_source_ref: null } });
    shot("empty", html);
    const words = text(html);
    expect(words).toContain("Not saved yet");
    expect(words).toContain("No materials yet.");
    expect(html).toMatch(/id="rw-ovh"[^>]*value="10"/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-guide="rate_worksheet\.apply"|<button[^>]*data-guide="rate_worksheet\.apply"[^>]*disabled/);
  });

  it("a changed worksheet says the line still has its old rate", () => {
    const html = draw({ ...base, link: { id: "l1", applied: true, stale: true, applied_cost: 33.66 } });
    shot("changed", html);
    expect(text(html)).toContain("Changed since it priced the line");
  });

  it("a closed tender: the reason is shown, nothing can be typed and there is no Save", () => {
    const html = draw({ ...base, can_edit: false, locked: "The tender is won, so its prices cannot be changed. Reopen the deal to change them." });
    shot("locked", html);
    expect(text(html)).toContain("The tender is won");
    expect(html).not.toContain("rate_worksheet.save");
    expect(html).not.toContain("rate_worksheet.apply");
    expect((html.match(/<input[^>]*>/g) ?? []).every((i) => i.includes("disabled"))).toBe(true);
  });

  it("a line another estimate prices, and a quantity that moved, are said before anything is applied", () => {
    const words = text(draw({ ...base, link: null, other_estimates: ["EST-0900"], worksheet: { ...base.worksheet!, saved_for_qty: 3000 } }));
    expect(words).toContain("This line is priced from EST-0900");
    expect(words).toMatch(/The BOQ quantity changed from\s+3,000\s+to\s+4,000\s+M2/);
  });
});

describe("the way in from the BOQ row", () => {
  const entry = (features: Record<string, boolean> | null, links: { estimate_name: string }[], canEdit = true) => {
    const el = createElement(RateWorksheetEntry, { opportunityId: OPP, boqId: BOQ, links, canEdit });
    return clean(renderToString(features ? createElement(TenantProvider, { tenant: { features } as never, userRole: "member" } as never, el) : el));
  };

  it("draws nothing with the flag off or missing", () => {
    expect(entry(null, [])).toBe("");
    expect(entry({}, [])).toBe("");
    expect(entry({ rate_worksheet: false }, [{ estimate_name: "Rate worksheet C1005" }])).toBe("");
  });

  it("with the flag on: build, or open the one that is there", () => {
    expect(entry({ rate_worksheet: true }, [])).toContain("Build rate worksheet");
    expect(entry({ rate_worksheet: true }, [{ estimate_name: "Pipe run" }])).toContain(`href="/pipeline/${OPP}/rate-worksheet/${BOQ}"`);
    expect(entry({ rate_worksheet: true }, [{ estimate_name: "Rate worksheet C1005 HDPE membrane 2.0 mm" }])).toContain("Open rate worksheet");
    expect(entry({ rate_worksheet: true }, [], false)).toBe("");
    expect(entry({ rate_worksheet: true }, [{ estimate_name: "Rate worksheet C1005" }], false)).toContain("Open rate worksheet");
  });
});
