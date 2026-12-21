import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The item / BOM / route push against an in-memory service-role client and an in-memory F&O. No database, no network.
vi.mock("@/lib/encryption", () => ({ encrypt: (v: string | null) => v, decrypt: (v: string | null) => v, sealSecret: (v: string) => v, unsealSecret: (v: string) => v }));
vi.mock("@/lib/net/safeHost", () => ({ assertSafeHttpsUrl: async (u: string) => new URL(u) }));
const logged: unknown[] = [];
vi.mock("@/lib/changeLog", () => ({ logChangeBatch: async (_a: unknown, rows: unknown[]) => { logged.push(...rows); } }));
const messages: Record<string, unknown>[] = [];
vi.mock("@/lib/middleware/messages", () => ({ recordMessage: async (_a: unknown, m: Record<string, unknown>) => { messages.push(m); return { id: "m1", needsDatabaseUpdate: false }; } }));

import type { ErpHttp } from "@/lib/middleware/erp";
import { checkItemPush, sendItemPush, plainError, erpNumberOfSteps } from "./server";
import { allowLines, conversionLookupFields, itemNumberOf, keyPath, missingFields, planConversions, erpUnit, planProduct, readConversions, readRoute, renderBody, renderValue, routeHours, routeRuleFor, typeCodeOf } from "./bodies";
import { diffBomLines, erpNumbersOf } from "./compare";
import { cleanItemPushOverride, itemPrefix, resolveItemPushConfig, ITEM_PUSH_DEFAULTS } from "./config";
import { PCBS_ITEM_PUSH } from "@/extensions/pcbs/erpItemPush";
import { fakeDb, seedConnector, TENANT, type Row } from "../syncHarness";
import { classifyIntegrationRow } from "@/lib/middleware/monitorRows";

beforeEach(() => { logged.length = 0; messages.length = 0; vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

// ── A small F&O ──────────────────────────────────────────────────────────────

type Fo = {
  http: ErpHttp; sets: Record<string, Row[]>; writes: { method: string; target: string; body: unknown }[];
  failOn: ((set: string, body: Row) => { status: number; message: string } | null) | null;
};

/** `Field eq 'a'` pairs of a filter; the values of one field are alternatives, the fields together all have to match. */
function parseFilter(f: string | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of (f ?? "").matchAll(/(\w+) eq '((?:[^']|'')*)'/g)) (out[m[1]] ??= []).push(m[2].replace(/''/g, "'"));
  return out;
}

function fakeFo(seed: Record<string, Row[]> = {}): Fo {
  const sets: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) sets[k] = v.map((r) => ({ ...r }));
  const fo: Fo = { sets, writes: [], failOn: null, http: null as never };
  let bom = 100, route = 200;
  fo.http = {
    async get(path, query) {
      if (path === "ProductUnitOfMeasureConversions" && /dataAreaId/.test(String(query?.$filter))) throw Object.assign(new Error("Could not find a property named 'dataAreaId'"), { status: 400 });
      const want = parseFilter(query?.$filter);
      const rows = (sets[path] ?? []).filter((r) => Object.entries(want).every(([f, vs]) => f === "dataAreaId" || vs.includes(String(r[f]))));
      return { value: rows.map((r) => ({ ...r })) };
    },
    async create(set, body) {
      const bad = fo.failOn?.(set, body as Row)
        // As D365 answers: the conversion table has no company, and its Numerator takes whole numbers only.
        ?? (set === "ProductUnitOfMeasureConversions" && ("dataAreaId" in body || !Number.isInteger((body as Row).Numerator)) ? { status: 400, message: "Exception has been thrown by the target of an invocation." } : null);
      if (bad) throw Object.assign(new Error(bad.message), { status: bad.status });
      const row: Row = { ...body };
      if (set === "BillOfMaterialsHeaders") row.BOMId = `PCBS-${++bom}`;
      if (set === "RouteHeaders") row.RouteId = `PCBS-${++route}`;
      if (set === "ReleasedProductCreationsV2") (sets.ReleasedProductsV2 ??= []).push({ ItemNumber: row.ItemNumber, dataAreaId: row.dataAreaId });
      (sets[set] ??= []).push(row);
      fo.writes.push({ method: "POST", target: set, body });
      return { row, entityId: null, status: 201 };
    },
    async requestRaw(method, target, init) {
      fo.writes.push({ method, target, body: init?.body });
      return { json: null, headers: new Headers(), status: 204 };
    },
  };
  return fo;
}

// ── A workspace ──────────────────────────────────────────────────────────────

const P_TEST = "00000000-0000-4000-8000-000000000001";
const P_RM1 = "00000000-0000-4000-8000-000000000002";
const P_RM2 = "00000000-0000-4000-8000-000000000003";
const PROJ = "00000000-0000-4000-8000-0000000000aa";

function workspace(over: { demo?: boolean; routes?: boolean; item_push?: unknown; products?: Row[]; lines?: Row[]; url?: string; units?: { bpm: string; erp: string }[] } = {}) {
  const seed = seedConnector({ product: "fo", company: "pcbs" });
  const conn = seed.tenant_connectors[0] as Row;
  const cfg = conn.config as Row;
  cfg.environment_url = over.url ?? "https://pcbs-uat.sandbox.operations.dynamics.com";
  if (over.item_push !== undefined) cfg.item_push = over.item_push;
  else cfg.item_push = { routes: over.routes === true };
  const products: Row[] = over.products ?? [
    { id: P_TEST, tenant_id: TENANT, name: "BPM test column", sku: "BPM-TEST-01", category: "Precast", uom: "Pcs", description: "Test", custom_data: { project_id: PROJ, fo_route: [{ operation_id: "Hole form", process_time: 1 }] } },
    { id: P_RM1, tenant_id: TENANT, name: "Rebar", sku: "0101020001", category: "Raw", uom: "t", description: null, custom_data: null },
    { id: P_RM2, tenant_id: TENANT, name: "Cement", sku: "0101010003", category: "Raw", uom: "t", description: null, custom_data: null },
  ];
  const lines: Row[] = over.lines ?? [
    { tenant_id: TENANT, parent_product_id: P_TEST, component_product_id: P_RM1, qty: 0.5, uom: "t", scrap_pct: 0, sort_order: 1 },
    { tenant_id: TENANT, parent_product_id: P_TEST, component_product_id: P_RM2, qty: 0.25, uom: "t", scrap_pct: 0, sort_order: 2 },
  ];
  const db = fakeDb({
    ...seed,
    tenants: [{ id: TENANT, slug: "pcbs", is_demo: over.demo === true, features: {}, config: {} }],
    contract_projects: [{ id: PROJ, tenant_id: TENANT, ref: "PRJ-1", name: "Test project", erp_id: null, custom_data: null }],
    products, product_bom_lines: lines,
    integration_value_lists: over.units ? [{ tenant_id: TENANT, connection_id: "dynamics365", kind: "unit", label: "Unit", rows: over.units, default_in: null, unknown_in: [] }] : [],
  });
  return db;
}

// Only the ZZ- test item is in the send: its components are existing F&O items.
const FO_WITH_COMPONENTS = { ReleasedProductsV2: [{ ItemNumber: "0101020001", dataAreaId: "pcbs" }, { ItemNumber: "0101010003", dataAreaId: "pcbs" }] };
const sel = { product_ids: [P_TEST] };

// ── Pure parts ───────────────────────────────────────────────────────────────

describe("templates", () => {
  it("keeps the number type of a lone placeholder and drops fields whose placeholder is empty", () => {
    expect(renderValue("{qty}", { qty: 0.5 })).toBe(0.5);
    expect(renderValue("{name}", { name: " Beam " })).toBe("Beam");
    expect(renderValue("{name}", { name: "  " })).toBeNull();
    expect(renderValue("1", {})).toBe(1);
    expect(renderValue("Hole {x}", { x: "form" })).toBe("Hole form");
    expect(renderValue("Hole {x}", {})).toBeNull();
    expect(renderValue("WA", {})).toBe("WA");
  });

  it("puts the company in as a lower case dataAreaId and counts missing required fields", () => {
    const body = renderBody({ entity_set: "X", field_map: { A: "{a}", B: "{b}" } }, { a: "x" }, "PCBS");
    expect(body).toEqual({ A: "x", dataAreaId: "pcbs" });
    expect(missingFields(body, ["A", "B"])).toEqual(["B"]);
  });

  it("builds an OData key path with quotes doubled", () => {
    expect(keyPath("ReleasedProductsV2", { dataAreaId: "pcbs", ItemNumber: "A'B" })).toBe("ReleasedProductsV2(dataAreaId='pcbs',ItemNumber='A''B')");
  });

  it("prefixes ZZ- on a sandbox host only, unless a prefix is set", () => {
    expect(itemPrefix({}, "https://pcbs-uat.sandbox.operations.dynamics.com")).toBe("ZZ-");
    expect(itemPrefix({}, "https://pcbs.operations.dynamics.com")).toBe("");
    expect(itemPrefix({ test_prefix: "" }, "https://x.sandbox.operations.dynamics.com")).toBe("");
    expect(itemNumberOf("A", "ZZ-")).toBe("ZZ-A");
    expect(itemNumberOf("x".repeat(60), "ZZ-")).toHaveLength(40);
  });
});

describe("configuration", () => {
  it("layers generic, extension and saved settings, and a saved map replaces the whole map", () => {
    const merged = resolveItemPushConfig(PCBS_ITEM_PUSH, null);
    expect(merged.entities.item.field_map.ItemModelGroupId).toBe("WA");
    expect(merged.entities.item.field_map.ProductName).toBe("{name}");
    expect(merged.entities.item_update.field_map).toEqual({ DefaultOrderType: "Production" });
    const saved = resolveItemPushConfig(PCBS_ITEM_PUSH, { entities: { item: { field_map: { ItemNumber: "{item_number}" } } }, routes: true });
    expect(Object.keys(saved.entities.item.field_map)).toEqual(["ItemNumber"]);
    expect(saved.routes).toBe(true);
    expect(ITEM_PUSH_DEFAULTS.routes).toBe(false);
  });

  it("refuses unusable saved settings", () => {
    expect(() => cleanItemPushOverride({ entities: { item: { entity_set: "bad name!" } } })).toThrow();
    expect(cleanItemPushOverride({ routes: true, test_prefix: "ZZ-" })).toMatchObject({ routes: true, test_prefix: "ZZ-" });
  });

  it("reads a route list and names the rows it cannot use", () => {
    const r = readRoute({ fo_route: [{ operation_id: "Mix", process_time: 0.5 }, { process_time: 1 }, { operation_id: "Hole form" }] });
    expect(r.ops).toHaveLength(1);
    expect(r.problems).toHaveLength(2);
    expect(readRoute(null)).toEqual({ ops: [], problems: [] });
  });
});

describe("route time and conversions (pure)", () => {
  it("works the process time from the volume", () => {
    expect(routeHours(0.33, { hours_per_m3: 20 })).toBe(6.6);
    expect(routeHours("1.5", { hours_per_m3: 20 })).toBe(30);
    expect(routeHours(0, { hours_per_m3: 20 })).toBeNull();
    expect(routeHours(null, { hours_per_m3: 20 })).toBeNull();
    // Hollow core: per m2 of slab, from the area.
    expect(routeHours(0.4, { hours_per_m2: 0.218 }, 8.64)).toBe(1.8835);
    expect(routeHours(0.4, { hours_per_m2: 0.218 }, null)).toBeNull();
  });
  it("picks PCBS's route by kind of item: hollow core on Hole form per m2, every other element on PC Form per m3", () => {
    const cfg = resolveItemPushConfig(PCBS_ITEM_PUSH, null);
    expect(typeCodeOf("P26/29-C20M-MO-IPL-1001", cfg.type_code_pattern)).toBe("IPL");
    expect(routeRuleFor(cfg, { sku: "P26/29-C20M-MO-IPL-1001", category: "Precast" })).toMatchObject({ operation_id: "PC Form", hours_per_m3: 20 });
    expect(routeRuleFor(cfg, { sku: "P26/29-C20M-MO-HC-1001", category: "Precast" })).toMatchObject({ operation_id: "Hole form", hours_per_m2: 0.218 });
    expect(typeCodeOf("P26/29-C20M-HC20-2001", cfg.type_code_pattern)).toBe("HC");
    expect(routeRuleFor(cfg, { sku: "P26/29-C20M-HC20-2001", category: "Precast" })).toMatchObject({ operation_id: "Hole form" });
    expect(routeRuleFor(cfg, { sku: "PCBS-000082", category: "HollowCore" })).toMatchObject({ operation_id: "Hole form" });
    expect(cfg.route_defaults["PC Form"]).toEqual({ resource: "PC Forming", cost_category: "PC Forming" });
    // Without route_rules the single rule still applies, as before.
    expect(routeRuleFor(resolveItemPushConfig(null, { route_rule: { operation_id: "X", hours_per_m3: 5 } }), { sku: "A", category: null })?.operation_id).toBe("X");
    expect(routeRuleFor(ITEM_PUSH_DEFAULTS, { sku: "A", category: null })).toBeNull();
  });
  it("keeps route rules through a save and refuses a bad one", () => {
    const ok = cleanItemPushOverride({ route_rules: [{ operation_id: "Hole form", hours_per_m2: 0.218, type_codes: ["HC"] }, { operation_id: "PC Form", hours_per_m3: 20 }], type_code_pattern: "-([A-Z]+)-\\d+$" });
    expect(ok.route_rules).toEqual([{ operation_id: "Hole form", hours_per_m2: 0.218, type_codes: ["HC"] }, { operation_id: "PC Form", hours_per_m3: 20 }]);
    expect(() => cleanItemPushOverride({ route_rules: [{ operation_id: "x", hours_per_m2: -1 }] })).toThrow();
    expect(() => cleanItemPushOverride({ type_code_pattern: "([" })).toThrow();
  });
  it("reads only usable conversions and plans only the ones switched on with both units", () => {
    expect(readConversions({ fo_conversions: [{ kind: "area", factor: 3.33 }, { kind: "area", factor: 4 }, { kind: "colour", factor: 1 }, { kind: "volume", factor: -1 }] })).toEqual([{ kind: "area", factor: 3.33 }]);
    const cfg = resolveItemPushConfig(null, { conversions: { area: { enabled: true, from_unit: "Pcs", to_unit: "m2" }, volume: { enabled: true, from_unit: "Pcs" } } });
    const planned = planConversions(cfg, [{ kind: "area", factor: 3.33 }, { kind: "volume", factor: 0.33 }, { kind: "weight", factor: 1 }], "ZZ-X", "pcbs");
    expect(planned.map((c) => c.kind)).toEqual(["area"]);
    // What D365 took live on 2026-12-16: whole-number Numerator and Denominator, the value in Factor, and no company (the table is shared).
    expect(planned[0].body).toEqual({ ProductNumber: "ZZ-X", FromUnitSymbol: "Pcs", ToUnitSymbol: "m2", Numerator: 1, Denominator: 1, Factor: 3.33 });
    const units = [{ bpm: "m2", erp: "SM" }, { bpm: "M3", erp: "CM(M3)" }, { bpm: "t", erp: "" }];
    expect(planConversions(cfg, [{ kind: "area", factor: 3.33 }], "ZZ-X", "pcbs", units)[0]).toMatchObject({ from: "Pcs", to: "SM", body: { ToUnitSymbol: "SM" } });
    expect([erpUnit(units, "m3"), erpUnit(units, "t"), erpUnit(units, "kg"), erpUnit(undefined, "m2")]).toEqual(["CM(M3)", "t", "kg", "m2"]);
    expect(conversionLookupFields(cfg.entities.unit_conversion)).toEqual({ item: "ProductNumber", from: "FromUnitSymbol", to: "ToUnitSymbol" });
  });
  it("keeps the new settings through a save and refuses a bad one", () => {
    const ok = cleanItemPushOverride({ route_rule: { operation_id: "Hole form", hours_per_m3: 20 }, conversions: { area: { enabled: true, from_unit: "Pcs", to_unit: "m2" } }, approval: { approver: "000123", bom: { key_fields: ["BOMId"] } } });
    expect(ok.route_rule?.hours_per_m3).toBe(20);
    expect(resolveItemPushConfig(null, ok).approval.approver).toBe("000123");
    expect(() => cleanItemPushOverride({ route_rule: { operation_id: "x", hours_per_m3: 0 } })).toThrow();
    expect(() => cleanItemPushOverride({ conversions: { area: { enabled: "yes" } } })).toThrow();
    expect(cleanItemPushOverride({ conversions: { volume: { to_unit: "CM(M3)" } } }).conversions?.volume?.to_unit).toBe("CM(M3)");
    expect(() => cleanItemPushOverride({ approval: { bom: { key_fields: ["bad field"] } } })).toThrow();
  });
});

describe("planning one product", () => {
  const cfg = resolveItemPushConfig(PCBS_ITEM_PUSH, { routes: true });
  const product = { id: "p", name: "Column", sku: "COL-1", category: "Precast", uom: "Pcs", description: null, custom_data: { fo_route: [{ operation_id: "Hole form", process_time: 1 }] } };
  const line = { component_id: "c", component_sku: "RM-1", component_uom: "t", qty: 0.5, uom: null, scrap_pct: 0, sort_order: 1 };

  it("makes the item, BOM and route bodies F&O needs, with the company values", () => {
    const pl = planProduct({ product, lines: [line], cfg, prefix: "ZZ-", area: "pcbs", sentSkus: new Set(["COL-1"]) });
    expect(pl.itemNumber).toBe("ZZ-COL-1");
    expect(pl.item.body).toMatchObject({ ItemNumber: "ZZ-COL-1", ProductName: "Column", ProductGroupId: "Precast", ItemModelGroupId: "WA", StorageDimensionGroupName: "SW", InventoryUnitSymbol: "Pcs", dataAreaId: "pcbs" });
    expect(pl.item.missing).toEqual([]);
    expect(pl.bom?.lines[0].vars).toMatchObject({ component: "RM-1", qty: 0.5, uom: "t", line_no: 1 });
    expect(pl.route?.ops[0].vars).toMatchObject({ operation_id: "Hole form", process_time: 1, route_group: "RT", resource: "HF", cost_category: "Hole forming" });
    expect(pl.routeSetup).toEqual([]);
  });

  it("prefixes a component that is part of the same send, and leaves an existing F&O item alone", () => {
    const both = planProduct({ product, lines: [line], cfg, prefix: "ZZ-", area: "pcbs", sentSkus: new Set(["COL-1", "RM-1"]) });
    expect(both.bom?.lines[0].vars.component).toBe("ZZ-RM-1");
  });

  it("stops a product with no category, and has no route while the setting is off", () => {
    const pl = planProduct({ product: { ...product, category: null }, lines: [], cfg: resolveItemPushConfig(PCBS_ITEM_PUSH, { routes: false }), prefix: "", area: "pcbs", sentSkus: new Set() });
    expect(pl.problems.join(" ")).toMatch(/category/);
    expect(pl.item.missing).toContain("ProductGroupId");
    expect(pl.route).toBeNull();
    expect(pl.bom).toBeNull();
  });

  it("changes the hash when the BOM changes and not otherwise", () => {
    const a = planProduct({ product, lines: [line], cfg, prefix: "", area: "pcbs", sentSkus: new Set() });
    const b = planProduct({ product, lines: [line], cfg, prefix: "", area: "pcbs", sentSkus: new Set() });
    const c = planProduct({ product, lines: [{ ...line, qty: 0.6 }], cfg, prefix: "", area: "pcbs", sentSkus: new Set() });
    expect(a.bom?.hash).toBe(b.bom?.hash);
    expect(a.bom?.hash).not.toBe(c.bom?.hash);
  });
});

describe("the BOM line warehouse", () => {
  const product = { id: "p", name: "Column", sku: "COL-1", category: "Precast", uom: "Pcs", description: null, custom_data: null };
  const line = { component_id: "c", component_sku: "RM-1", component_uom: "t", qty: 0.5, uom: null, scrap_pct: 0, sort_order: 1 };

  it("says warehouse not set while no BOM line field names one, and still sends the line as before", () => {
    const pl = planProduct({ product, lines: [line], cfg: resolveItemPushConfig(PCBS_ITEM_PUSH, null), prefix: "", area: "pcbs", sentSkus: new Set() });
    expect(pl.warnings.join(" ")).toMatch(/Warehouse not named/);
    expect(pl.problems).toEqual([]);
  });

  it("goes quiet and puts the value on every line once the mapping names it", () => {
    const cfg = resolveItemPushConfig(PCBS_ITEM_PUSH, { entities: { bom_line: { field_map: { ...ITEM_PUSH_DEFAULTS.entities.bom_line.field_map, ConsumptionWarehouseId: "MAIN" } } } });
    const pl = planProduct({ product, lines: [line], cfg, prefix: "", area: "pcbs", sentSkus: new Set() });
    expect(pl.warnings.join(" ")).not.toMatch(/Warehouse not named/);
    expect(renderBody(cfg.entities.bom_line, { ...pl.bom!.lines[0].vars, bom_id: "B1" }, "pcbs")).toMatchObject({ ConsumptionWarehouseId: "MAIN" });
  });
});

describe("the ERP number of a send", () => {
  it("lists the item numbers created or matched, three at most", () => {
    const st = (key: string, status: "created" | "failed" | "exists") => ({ sku: key, step: "item" as const, key, status });
    expect(erpNumberOfSteps([st("ZZ-A", "created"), st("ZZ-B", "exists"), st("ZZ-C", "failed")])).toBe("ZZ-A, ZZ-B");
    expect(erpNumberOfSteps([st("A", "created"), st("B", "created"), st("C", "created"), st("D", "created")])).toBe("A, B, C +1");
    expect(erpNumberOfSteps([st("A", "failed")])).toBeNull();
  });
});

describe("plainError", () => {
  it("turns F&O answers into something a person can act on", () => {
    expect(plainError({ status: 403, message: "x" })).toMatch(/administrator/);
    expect(plainError({ status: 401, message: "x" })).toMatch(/sign-in/);
    expect(plainError({ status: 503, message: "x" })).toMatch(/Press Send again/);
    expect(plainError({ status: 400, message: "Infolog: Warning: Item ZZ-1 is not valid" })).toBe("Item ZZ-1 is not valid");
  });
});

// ── Check ────────────────────────────────────────────────────────────────────

describe("check", () => {
  it("writes nothing and says what a send would create", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result.ok).toBe(true);
    expect(r.result.prefix).toBe("ZZ-");
    expect(r.result.rows[0]).toMatchObject({ item_number: "ZZ-BPM-TEST-01", item: "new", bom: "new", route: "none" });
    expect(r.result.counts).toMatchObject({ new_items: 1, new_boms: 1, new_routes: 0, blocked: 0 });
    expect(r.result.after[0]).toMatch(/draft/);
    expect(fo.writes).toHaveLength(0);
    expect(db.tables.connector_links ?? []).toHaveLength(0);
  });

  it("blocks a BOM whose component is not in F&O", async () => {
    const db = workspace();
    const fo = fakeFo({ ReleasedProductsV2: [{ ItemNumber: "0101020001", dataAreaId: "pcbs" }] });
    const r = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.ok).toBe(false);
    expect(r.result.rows[0].blockers.join(" ")).toMatch(/0101010003/);
  });

  it("says an item already in F&O is left as it is", async () => {
    const db = workspace();
    const fo = fakeFo({ ...FO_WITH_COMPONENTS, ReleasedProductsV2: [...FO_WITH_COMPONENTS.ReleasedProductsV2, { ItemNumber: "ZZ-BPM-TEST-01", dataAreaId: "pcbs" }] });
    const r = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.rows[0].item).toBe("exists");
  });

  it("reads nothing from F&O for a demo workspace", async () => {
    const db = workspace({ demo: true });
    const fo = fakeFo();
    const get = vi.spyOn(fo.http, "get");
    const r = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.headline).toMatch(/Demo/);
    expect(get).not.toHaveBeenCalled();
  });

  it("finds a project's products by the product's project id", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await checkItemPush(db.client, TENANT, { project_id: PROJ }, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.rows.map((x) => x.sku)).toEqual(["BPM-TEST-01"]);
  });

  it("refuses an ERP that is not F&O, and an id that is not one", async () => {
    const dv = fakeDb({ ...seedConnector({ product: "dataverse" }), tenants: [{ id: TENANT, slug: "pcbs", is_demo: false, features: {}, config: {} }] });
    const r = await checkItemPush(dv.client, TENANT, sel, { http: fakeFo().http });
    expect(r).toMatchObject({ ok: false, status: 409 });
    const db = workspace();
    expect(await checkItemPush(db.client, TENANT, { project_id: "nope" }, { http: fakeFo().http })).toMatchObject({ ok: false, status: 422 });
  });
});

// ── Send ─────────────────────────────────────────────────────────────────────

describe("send", () => {
  it("creates the item, then the BOM header, version and both lines, and links them", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result.ok).toBe(true);
    expect(r.result.counts).toMatchObject({ items_created: 1, boms_created: 1, failed: 0 });
    expect(fo.writes.map((w) => `${w.method} ${w.target}`)).toEqual([
      "POST ReleasedProductCreationsV2", "PATCH ReleasedProductsV2(dataAreaId='pcbs',ItemNumber='ZZ-BPM-TEST-01')",
      "POST BillOfMaterialsHeaders", "POST BillOfMaterialsVersionsV4", "POST BillOfMaterialsLinesV3", "POST BillOfMaterialsLinesV3",
    ]);
    expect(fo.writes[1].body).toEqual({ DefaultOrderType: "Production" });
    expect(fo.sets.BillOfMaterialsVersionsV4[0]).toMatchObject({ BOMId: "PCBS-101", ManufacturedItemNumber: "ZZ-BPM-TEST-01" });
    expect(fo.sets.BillOfMaterialsLinesV3.map((l) => [l.ItemNumber, l.Quantity])).toEqual([["0101020001", 0.5], ["0101010003", 0.25]]);
    const links = (db.tables.connector_links ?? []).map((l) => `${l.entity}:${l.external_key}:${l.content_hash ? "hash" : "open"}`).sort();
    expect(links).toEqual(["item_push_bom:PCBS-101:hash", "item_push_item:ZZ-BPM-TEST-01:hash", "products:ZZ-BPM-TEST-01:open"]);
    expect(logged).toHaveLength(1);
    expect(r.result.after[0]).toMatch(/draft/);
  });

  it("never sends twice: a second send writes nothing", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    const first = fo.writes.length;
    const again = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(fo.writes).toHaveLength(first);
    if (!again.ok) throw new Error("send failed");
    expect(again.result.headline).toMatch(/already in F&O/);
    expect(again.result.counts).toMatchObject({ items_created: 0, boms_created: 0, failed: 0 });
  });

  it("resumes after a failed BOM line without creating the header or the first line again", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    fo.failOn = (set, body) => (set === "BillOfMaterialsLinesV3" && body.LineNumber === 2 ? { status: 400, message: "Item 0101010003 is blocked" } : null);
    const r1 = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r1.ok) throw new Error("send failed");
    expect(r1.result.ok).toBe(false);
    expect(r1.result.counts.failed).toBe(1);
    expect(r1.result.fix).toMatch(/blocked/);
    const bomLink = (db.tables.connector_links ?? []).find((l) => l.entity === "item_push_bom");
    expect(bomLink).toMatchObject({ external_key: "PCBS-101", content_hash: null });

    fo.failOn = null;
    const before = fo.writes.length;
    const r2 = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r2.ok) throw new Error("send failed");
    expect(r2.result.ok).toBe(true);
    const added = fo.writes.slice(before).map((w) => `${w.method} ${w.target}`);
    expect(added).toEqual(["POST BillOfMaterialsLinesV3"]);
    expect(fo.sets.BillOfMaterialsHeaders).toHaveLength(1);
    expect(fo.sets.BillOfMaterialsLinesV3).toHaveLength(2);
    expect((db.tables.connector_links ?? []).find((l) => l.entity === "item_push_bom")?.content_hash).toBeTruthy();
  });

  it("finds a header whose answer was lost, by name, and carries on from it", async () => {
    const db = workspace();
    const fo = fakeFo({ ...FO_WITH_COMPONENTS, BillOfMaterialsHeaders: [{ BOMId: "PCBS-050", BOMName: "ZZ-BPM-TEST-01", dataAreaId: "pcbs" }], ReleasedProductsV2: [...FO_WITH_COMPONENTS.ReleasedProductsV2] });
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.sets.BillOfMaterialsHeaders).toHaveLength(1);
    expect(fo.sets.BillOfMaterialsVersionsV4[0].BOMId).toBe("PCBS-050");
  });

  it("leaves an item and a BOM that F&O already has exactly as they are", async () => {
    const db = workspace();
    const fo = fakeFo({
      ReleasedProductsV2: [...FO_WITH_COMPONENTS.ReleasedProductsV2, { ItemNumber: "ZZ-BPM-TEST-01", dataAreaId: "pcbs" }],
      BillOfMaterialsVersionsV4: [{ BOMId: "PCBS-007", ManufacturedItemNumber: "ZZ-BPM-TEST-01", dataAreaId: "pcbs" }],
    });
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.writes).toHaveLength(0);
    expect(r.result.steps.map((s) => s.status)).toEqual(["adopted", "adopted"]);
    expect(r.result.counts).toMatchObject({ items_created: 0, boms_created: 0, unchanged: 2 });
  });

  it("reports a BPMSquare change after sending and does not change F&O", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    (db.tables.product_bom_lines.find((l) => l.sort_order === 2) as Row).qty = 0.3;
    const before = fo.writes.length;
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.writes).toHaveLength(before);
    expect(r.result.counts.changed).toBe(1);
    expect(r.result.steps.find((s) => s.step === "bom_header")?.status).toBe("changed");
  });

  it("stops a product whose item step failed and does not touch its BOM", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    fo.failOn = (set) => (set === "ReleasedProductCreationsV2" ? { status: 403, message: "forbidden" } : null);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(r.result.ok).toBe(false);
    expect(r.result.fix).toMatch(/administrator/);
    expect(fo.writes).toHaveLength(0);
    expect(db.tables.connector_links ?? []).toHaveLength(0);
    expect(messages[0]).toMatchObject({ entity: "item_push", status: "failed" });
  });

  it("does not send a product that is not ready", async () => {
    const db = workspace();
    (db.tables.products.find((p) => p.id === P_TEST) as Row).category = null;
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.writes).toHaveLength(0);
    expect(r.result.counts.skipped).toBe(1);
    expect(r.result.headline).toMatch(/Nothing was sent/);
  });

  it("will not send from a demo workspace", async () => {
    const db = workspace({ demo: true });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(fo.writes).toHaveLength(0);
  });

  it("does not start while another send of the same kind is running", async () => {
    const db = workspace();
    (db.tables.connector_sync_runs ??= []).push({ id: "r0", tenant_id: TENANT, connector_id: "dynamics365", entity: "item_push", status: "running", started_at: new Date().toISOString() });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(fo.writes).toHaveLength(0);
  });

  it("sends the route too, when it is switched on: header, version, operation and properties", async () => {
    const db = workspace({ routes: true });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(r.result.ok).toBe(true);
    expect(r.result.counts.routes_created).toBe(1);
    const writes = fo.writes.map((w) => w.target).filter((t) => /Route/.test(t));
    expect(writes).toEqual(["RouteHeaders", "RouteVersionsV2", "RouteOperationsV2", "RouteOperationsProperties"]);
    expect(fo.sets.RouteVersionsV2[0]).toMatchObject({ RouteId: "PCBS-201", ItemNumber: "ZZ-BPM-TEST-01" });
    expect(fo.sets.RouteOperationsProperties[0]).toMatchObject({ OperationId: "Hole form", RouteGroupId: "RT", CostingOperationResourceId: "HF", ProcessCostCategoryId: "Hole forming", ProcessTime: 1 });
    expect(r.result.after.join(" ")).toMatch(/route/);
    const again = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!again.ok) throw new Error("send failed");
    expect(fo.sets.RouteHeaders).toHaveLength(1);
  });

  it("works the route time from the volume (20 h per m3 x 0.33 m3 = 6.6 h) when the product has no route list", async () => {
    const custom = { project_id: PROJ, cad: { volume_m3: 0.33 } };
    const products: Row[] = [
      { id: P_TEST, tenant_id: TENANT, name: "Wall", sku: "BPM-TEST-01", category: "Precast", uom: "Pcs", description: null, custom_data: custom },
      { id: P_RM1, tenant_id: TENANT, name: "Rebar", sku: "0101020001", category: "Raw", uom: "t", description: null, custom_data: null },
    ];
    const lines: Row[] = [{ tenant_id: TENANT, parent_product_id: P_TEST, component_product_id: P_RM1, qty: 0.5, uom: "t", scrap_pct: 0, sort_order: 1 }];
    const db = workspace({ products, lines, item_push: { routes: true, route_rule: { operation_id: "Hole form", hours_per_m3: 20 } } });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.sets.RouteOperationsProperties[0]).toMatchObject({ ProcessTime: 6.6, ProcessCostCategoryId: "Hole forming" });
  });

  it("leaves out only the route, with a plain line, when its resource or cost category is not set up", async () => {
    const custom = { project_id: PROJ, cad: { volume_m3: 0.33 } };
    const products: Row[] = [{ id: P_TEST, tenant_id: TENANT, name: "Wall", sku: "BPM-TEST-01", category: "Precast", uom: "Pcs", description: null, custom_data: custom }];
    const db = workspace({ products, lines: [], item_push: { routes: true, route_rule: { operation_id: "Other op", hours_per_m3: 20 } } });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const c = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    if (!c.ok) throw new Error("check failed");
    expect(c.result.rows[0].blockers).toEqual([]);
    expect(c.result.rows[0].route_setup).toEqual(["resource", "cost category"]);
    expect(c.result.rows[0].warnings.join(" ")).toMatch(/Route needs setup: resource, cost category/);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(r.result.counts).toMatchObject({ items_created: 1, routes_created: 0, failed: 0 });
    expect(fo.writes.some((w) => /Route/.test(w.target))).toBe(false);
    expect(r.result.after.join(" ")).toMatch(/Route needs setup/);
  });

  it("sends the unit conversions that are switched on, once, and a failed one does not stop the BOM", async () => {
    const custom = { project_id: PROJ, cad: { volume_m3: 0.33 }, fo_conversions: [{ kind: "area", factor: 3.33 }, { kind: "volume", factor: 0.33 }, { kind: "weight", factor: 0.8 }] };
    const products: Row[] = [
      { id: P_TEST, tenant_id: TENANT, name: "Wall", sku: "BPM-TEST-01", category: "Precast", uom: "Pcs", description: null, custom_data: custom },
      { id: P_RM1, tenant_id: TENANT, name: "Rebar", sku: "0101020001", category: "Raw", uom: "t", description: null, custom_data: null },
    ];
    const lines: Row[] = [{ tenant_id: TENANT, parent_product_id: P_TEST, component_product_id: P_RM1, qty: 0.5, uom: "t", scrap_pct: 0, sort_order: 1 }];
    const conversions = { area: { enabled: true, from_unit: "Pcs", to_unit: "m2" }, volume: { enabled: true, from_unit: "Pcs", to_unit: "m3" }, weight: { enabled: false } };
    const db = workspace({ products, lines, item_push: { conversions } });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    fo.failOn = (set, body) => (set === "ProductUnitOfMeasureConversions" && body.ToUnitSymbol === "m3" ? { status: 400, message: "The unit m3 does not exist" } : null);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(fo.sets.ProductUnitOfMeasureConversions).toHaveLength(1);
    expect(fo.sets.ProductUnitOfMeasureConversions[0]).toMatchObject({ ProductNumber: "ZZ-BPM-TEST-01", FromUnitSymbol: "Pcs", ToUnitSymbol: "m2", Factor: 3.33 });
    expect(r.result.counts).toMatchObject({ conversions_created: 1, failed: 1, boms_created: 1 });
    // The weight conversion is switched off, so it was never planned.
    expect(r.result.steps.filter((s) => s.step === "unit_conversion").map((s) => s.status)).toEqual(["created", "failed"]);
    fo.failOn = null;
    const again = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!again.ok) throw new Error("send failed");
    expect(fo.sets.ProductUnitOfMeasureConversions.map((x) => x.ToUnitSymbol)).toEqual(["m2", "m3"]);
  });

  it("spells the units as the connection's Unit list says, and finds them again on the next send", async () => {
    const custom = { project_id: PROJ, fo_conversions: [{ kind: "area", factor: 22.66 }, { kind: "volume", factor: 3.92 }, { kind: "weight", factor: 9.8 }] };
    const products: Row[] = [
      { id: P_TEST, tenant_id: TENANT, name: "Wall", sku: "BPM-TEST-01", category: "Precast", uom: "Pcs", description: null, custom_data: custom },
      { id: P_RM1, tenant_id: TENANT, name: "Rebar", sku: "0101020001", category: "Raw", uom: "t", description: null, custom_data: null },
    ];
    const lines: Row[] = [{ tenant_id: TENANT, parent_product_id: P_TEST, component_product_id: P_RM1, qty: 0.5, uom: "t", scrap_pct: 0, sort_order: 1 }];
    const on = (to_unit: string) => ({ enabled: true, from_unit: "Pcs", to_unit });
    const db = workspace({ products, lines, item_push: { conversions: { area: on("m2"), volume: on("m3"), weight: on("t") } }, units: [{ bpm: "m2", erp: "SM" }, { bpm: "m3", erp: "CM(M3)" }] });
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!r.ok) throw new Error("send failed");
    expect(r.result.ok).toBe(true);
    expect(fo.sets.ProductUnitOfMeasureConversions.map((x) => [x.ToUnitSymbol, x.Factor])).toEqual([["SM", 22.66], ["CM(M3)", 3.92], ["t", 9.8]]);
    const again = await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    if (!again.ok) throw new Error("send failed");
    expect(again.result.ok).toBe(true);
    expect(fo.sets.ProductUnitOfMeasureConversions).toHaveLength(3);
  });

  it("writes one Monitor message that Restart can recognise", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    fo.failOn = (set) => (set === "BillOfMaterialsVersionsV4" ? { status: 400, message: "bad version" } : null);
    await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ entity: "item_push", objectType: "products", status: "failed", connectorId: "dynamics365" });
    const row = { id: "m1", direction: "out", channel: "connector", entity: "item_push", status: "failed", error: "bad version", object_type: "products", object_id: P_TEST, connector_id: "dynamics365", summary: (messages[0] as { summary: unknown }).summary } as never;
    expect(classifyIntegrationRow(row)).toBe("item_push");
  });
});

// ── An allow-list of BOM lines (the CAD Send tab: only ticked lines go) ───────

describe("allowLines", () => {
  const l = (parent: string, comp: string) => ({ parent_product_id: parent, component_product_id: comp });
  it("keeps only the listed components of a product named in the list, and every line of a product that is not", () => {
    const lines = [l("A", "x"), l("A", "y"), l("B", "x"), l("B", "z")];
    expect(allowLines(lines, { A: ["y"] })).toEqual([l("A", "y"), l("B", "x"), l("B", "z")]);
    expect(allowLines(lines, { A: [] }).map((r) => r.parent_product_id)).toEqual(["B", "B"]);
    expect(allowLines(lines, undefined)).toHaveLength(4);
  });
});

describe("a send with an allow-list", () => {
  const allowOne = { product_ids: [P_TEST], bom_allow: { [P_TEST]: [P_RM1] } };

  it("never sends a BOM line that is not on the list, though the product holds it", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, allowOne, { http: fo.http });
    expect(r.ok && r.result.ok).toBe(true);
    const lines = fo.writes.filter((w) => w.target === "BillOfMaterialsLinesV3").map((w) => (w.body as { ItemNumber: string }).ItemNumber);
    expect(lines).toEqual(["0101020001"]);
    expect(JSON.stringify(fo.writes)).not.toContain("0101010003");
    expect(r.ok && r.result.counts.boms_created).toBe(1);
  });

  it("an empty list sends the item and no bill of materials at all", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await sendItemPush(db.client, TENANT, null, { product_ids: [P_TEST], bom_allow: { [P_TEST]: [] } }, { http: fo.http });
    expect(r.ok && r.result.counts).toMatchObject({ items_created: 1, boms_created: 0 });
    expect(fo.writes.some((w) => w.target.startsWith("BillOfMaterials"))).toBe(false);
  });

  it("the check is made on the same allowed lines, and a component outside the list cannot block it", async () => {
    const db = workspace();
    const fo = fakeFo({ ReleasedProductsV2: [{ ItemNumber: "0101020001", dataAreaId: "pcbs" }] });
    const r = await checkItemPush(db.client, TENANT, allowOne, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.rows[0].blockers).toEqual([]);
  });

  it("a request body cannot widen the list: the public route passes no allow-list and the stored lines all go", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    await sendItemPush(db.client, TENANT, null, sel, { http: fo.http });
    expect(fo.writes.filter((w) => w.target === "BillOfMaterialsLinesV3")).toHaveLength(2);
  });
});

describe("check with the detail", () => {
  it("puts the lines to send beside the lines F&O holds", async () => {
    const db = workspace();
    const fo = fakeFo({
      ...FO_WITH_COMPONENTS,
      ReleasedProductsV2: [...FO_WITH_COMPONENTS.ReleasedProductsV2, { ItemNumber: "ZZ-BPM-TEST-01", dataAreaId: "pcbs" }],
      BillOfMaterialsVersionsV4: [{ ManufacturedItemNumber: "ZZ-BPM-TEST-01", BOMId: "PCBS-9", dataAreaId: "pcbs" }],
      BillOfMaterialsLinesV3: [
        { BOMId: "PCBS-9", LineNumber: 1, ItemNumber: "0101020001", Quantity: 0.4, ProductUnitSymbol: "t", dataAreaId: "pcbs" },
        { BOMId: "PCBS-9", LineNumber: 2, ItemNumber: "9999", Quantity: 1, ProductUnitSymbol: "t", dataAreaId: "pcbs" },
      ],
    });
    const r = await checkItemPush(db.client, TENANT, { product_ids: [P_TEST], detail: true }, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    const c = r.result.rows[0].compare;
    expect(c?.fo_bom_id).toBe("PCBS-9");
    expect(c?.sending.map((x) => x.item)).toEqual(["0101020001", "0101010003"]);
    const rows = diffBomLines(c!);
    expect(rows.map((x) => [x.item, x.state])).toEqual([["0101020001", "differs"], ["0101010003", "only_here"], ["9999", "only_fo"]]);
    expect(fo.writes).toHaveLength(0);
  });

  it("reads no BOM lines unless asked", async () => {
    const db = workspace();
    const fo = fakeFo(FO_WITH_COMPONENTS);
    const r = await checkItemPush(db.client, TENANT, sel, { http: fo.http });
    if (!r.ok) throw new Error("check failed");
    expect(r.result.rows[0].compare).toBeUndefined();
  });
});

describe("the numbers a send reports", () => {
  it("names the item and the BOM of the product", () => {
    const steps = [
      { sku: "A", step: "item" as const, key: "ZZ-A", status: "created" as const },
      { sku: "A", step: "bom_header" as const, key: "PCBS-101", status: "created" as const },
      { sku: "B", step: "bom_header" as const, key: "PCBS-102", status: "created" as const },
    ];
    expect(erpNumbersOf(steps, "A")).toEqual({ item_number: "ZZ-A", bom_id: "PCBS-101" });
    expect(erpNumbersOf([{ sku: "A", step: "item" as const, key: "ZZ-A", status: "failed" as const }], "A")).toEqual({ item_number: null, bom_id: null });
  });
});
