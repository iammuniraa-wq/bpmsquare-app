import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { expandBinRange } from "./bins";
import { cleanDocType } from "./docTypes";
import { parseLgError } from "./errors";
import { MOVEMENT_TYPES } from "./movementTypes";
import { isStockController, journalNeedsController, readLogisticsSettings } from "./settings";
import { planTakeover } from "./takeover";
import { LG_TIPS } from "./tips";
import { toBaseQty } from "./uom";

const U1 = "11111111-1111-1111-1111-111111111111";

describe("movement types", () => {
  it("are exactly the codes the ledger's check constraint allows", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0297_logistics_stock_ledger.sql"), "utf8");
    const list = /movement_type text not null check \(movement_type in \(([^)]*)\)/.exec(sql)![1];
    const codes = [...list.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.sort()).toEqual(Object.keys(MOVEMENT_TYPES).sort());
  });
});

describe("errors", () => {
  it("maps an LG code to a status and a sentence, and leaves other errors alone", () => {
    expect(parseLgError({ message: "LG001: not enough stock" })).toEqual({ status: 409, code: "LG001", message: "Not enough stock" });
    expect(parseLgError({ message: "duplicate key" })).toBeNull();
  });
});

describe("settings", () => {
  it("defaults to BPMSquare as stock owner and drops unreadable values", () => {
    const s = readLogisticsSettings({ logistics: { controller_user_ids: ["x", U1], default_warehouse_id: "nope" } });
    expect(s).toMatchObject({ stock_owner: "bpmsquare", controller_user_ids: [U1], default_warehouse_id: null, scrap_approval_value: null });
  });
  it("admins and named people are stock controllers", () => {
    const s = readLogisticsSettings({ logistics: { controller_user_ids: [U1] } });
    expect(isStockController("any", "admin", s)).toBe(true);
    expect(isStockController(U1, "member", s)).toBe(true);
    expect(isStockController("other", "member", s)).toBe(false);
  });
  it("asks a controller for large scrap and late opening balances only", () => {
    const s = readLogisticsSettings({ logistics: { scrap_approval_value: 100, go_live_date: "2026-01-01" } });
    expect(journalNeedsController("scrap", 101, "2026-02-01", s)).toBe(true);
    expect(journalNeedsController("scrap", 100, "2026-02-01", s)).toBe(false);
    expect(journalNeedsController("opening", 0, "2026-02-01", s)).toBe(true);
    expect(journalNeedsController("opening", 0, "2026-01-01", s)).toBe(false);
    expect(journalNeedsController("other_receipt", 1e9, "2026-02-01", s)).toBe(false);
  });
});

describe("units", () => {
  it("converts to the base unit and refuses an unknown one", () => {
    expect(toBaseQty(3, "Box", "Nos", [{ uom: "box", factor: 12 }])).toEqual({ ok: true, qtyBase: 36, uom: "Box" });
    expect(toBaseQty(2, "", "kg", [])).toEqual({ ok: true, qtyBase: 2, uom: "kg" });
    expect(toBaseQty(1, "pallet", "Nos", []).ok).toBe(false);
    expect(toBaseQty(0, "", "Nos", []).ok).toBe(false);
  });
});

describe("take over plan", () => {
  it("links a unique SKU, creates the unknown and reports the doubtful; a second run changes nothing", () => {
    const items = [
      { id: "a", sku: "S1", name: "A", product_id: null },
      { id: "b", sku: "NEW", name: "B", product_id: null },
      { id: "c", sku: "DUP", name: "C", product_id: null },
    ];
    const products = [{ id: "p1", sku: "s1" }, { id: "p2", sku: "DUP" }, { id: "p3", sku: "dup" }];
    const plan = planTakeover(items, products);
    expect(plan.link).toEqual([{ item: items[0], productId: "p1" }]);
    expect(plan.create.map((i) => i.id)).toEqual(["b"]);
    expect(plan.ambiguous.map((i) => i.id)).toEqual(["c"]);
    const again = planTakeover([{ ...items[0], product_id: "p1" }, { ...items[1], product_id: "p4" }], products);
    expect(again.link).toEqual([]);
    expect(again.create).toEqual([]);
    expect(again.linked).toHaveLength(2);
  });
});

describe("bin ranges", () => {
  it("expands part by part, keeping the width", () => {
    const r = expandBinRange("a-01-09", "A-02-10");
    expect(r.ok && r.codes).toEqual(["A-01-09", "A-01-10", "A-02-09", "A-02-10"]);
  });
  it("makes one bin without an end, and refuses a backwards or huge range", () => {
    expect(expandBinRange("RECV", "")).toEqual({ ok: true, codes: ["RECV"] });
    expect(expandBinRange("A-05", "A-01").ok).toBe(false);
    expect(expandBinRange("A-0001", "A-5000").ok).toBe(false);
  });
});

describe("document types", () => {
  it("accepts a kind of its own object only", () => {
    expect(cleanDocType({ object: "delivery", kind: "standard", name: "Local", prefix: "dn" })).toMatchObject({ ok: true, value: { prefix: "DN" } });
    expect(cleanDocType({ object: "delivery", kind: "purchase", name: "x", prefix: "DN" }).ok).toBe(false);
  });
});

describe("tips", () => {
  it("all fit behind an i", () => {
    for (const [key, text] of Object.entries(LG_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});
