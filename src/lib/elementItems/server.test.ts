import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";

vi.mock("server-only", () => ({}));
vi.mock("@/extensions/registry", () => ({ getExtension: async () => ({}) }));
vi.mock("@/lib/drawings/released", () => ({ loadReleasedElements: async () => ({ rows: [], pending: false }) }));
vi.mock("@/lib/tender/server", () => ({
  isMissingSchema: (e: { code?: string } | null | undefined) => !!e && ["42P01", "42703", "PGRST205", "PGRST204"].includes(e.code ?? ""),
}));
vi.mock("@/lib/changeLog", () => ({ logChangeBatch: async () => undefined }));
vi.mock("@/lib/masterRef", () => ({
  insertWithMasterRef: async (db: MemoryDb, table: string, _t: string, record: Record<string, unknown>, select: string) =>
    db.from(table).insert({ ...record, ref: `PRD-${db.rows(table).length + 1}` }).select(select).single(),
}));

import { applyPlan, planItems } from "./server";
import type { ReleasedElement } from "@/lib/drawings/released";
import type { ElementItemConfig } from "./types";

const T = "tenant-a";
const OTHER = "tenant-b";

const cfg: ElementItemConfig = {
  item_group: "Precast", uom: "Pcs", type_code_pattern: "-([A-Z]+)-\\d+$", types: {},
  sets: [{ id: "s", label: "mix", types: ["*"], lines: [
    { id: "sand", label: "Sand", sku: "RM-SAND", basis: "per_m3", qty: 0.7, uom: "t" },
    { id: "ghost", label: "Ghost", sku: "RM-GHOST", basis: "per_m3", qty: 1, uom: "t" },
    { id: "spacer", label: "Spacer", sku: "", basis: "per_piece", qty: 3, uom: "Pcs" },
  ] }],
  operations: [{ id: "o", name: "PC Form", types: ["*"], basis: "per_m3", hours: 20, route_group: "RT" }],
};

const el = (code: string, volume: number): ReleasedElement => ({
  id: `e-${code}`, drawing_id: "d1", revision_id: "r1", drawing_no: "DWG-1", drawing_title: "t", opportunity_id: null, project_id: "p1", rev_label: "A", rev_no: 1,
  released_at: null, effective_from: null, model_uid: null, element_code: code, element_type: null, building: null, wbs_item_id: null, level: null, qty: 4, unit: null,
  volume_m3: volume, area_m2: null, length_m: null, weight_t: null, weight_calculated: false, attrs: {},
});

let db: MemoryDb;
const opts = { projectId: "p1", actorId: null, actorEmail: null, linkTablePending: false };
const run = async (elements: ReleasedElement[], o = opts) => {
  const plan = await planItems(db as never, T, cfg, elements);
  const res = await applyPlan(db as never, T, plan, { ...o, linkTablePending: o.linkTablePending || plan.link_table_pending });
  return { plan, res };
};

beforeEach(() => {
  db = new MemoryDb({
    products: [
      { id: "sand", tenant_id: T, sku: "RM-SAND", name: "Sand", created_at: "2026-01-01T00:00:00Z" },
      // The same item number in ANOTHER workspace must never be picked up.
      { id: "sand-b", tenant_id: OTHER, sku: "RM-SAND", name: "Sand B", created_at: "2026-01-01T00:00:00Z" },
    ],
  });
  db.unique("element_items", (a, b) => a.tenant_id === b.tenant_id && a.sku === b.sku);
});

describe("Create items and BOM", () => {
  it("creates one item per element number with its components, in the workspace's own group", async () => {
    const { res } = await run([el("X-IPL-1001", 2), el("X-SPL-1002", 1)]);
    expect(res).toMatchObject({ created: 2, updated: 0, failed: [] });
    const items = db.rows("products").filter((p) => p.tenant_id === T && String(p.sku).startsWith("X-"));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ category: "Precast", uom: "Pcs", item_type: "bom_kit" });
    const bom = db.rows("product_bom_lines").filter((l) => l.parent_product_id === items[0].id);
    expect(bom).toHaveLength(1);
    expect(bom[0]).toMatchObject({ component_product_id: "sand", qty: 1.4, tenant_id: T });
  });

  it("is idempotent: the second press creates and changes nothing", async () => {
    await run([el("X-IPL-1001", 2)]);
    const before = JSON.stringify([db.rows("products"), db.rows("product_bom_lines"), db.rows("element_items")]);
    const { plan, res } = await run([el("X-IPL-1001", 2)]);
    expect(plan.counts).toMatchObject({ create: 0, update: 0, unchanged: 1 });
    expect(res).toMatchObject({ created: 0, updated: 0, unchanged: 1, bom_lines_added: 0 });
    expect(JSON.stringify([db.rows("products"), db.rows("product_bom_lines"), db.rows("element_items")])).toBe(before);
  });

  it("updates the quantity in place when the drawing changes, never adding a second line or item", async () => {
    await run([el("X-IPL-1001", 2)]);
    const { res } = await run([el("X-IPL-1001", 3)]);
    expect(res).toMatchObject({ created: 0, updated: 1, bom_lines_changed: 1, bom_lines_added: 0 });
    expect(db.rows("products").filter((p) => p.sku === "X-IPL-1001")).toHaveLength(1);
    expect(db.rows("product_bom_lines")).toHaveLength(1);
    expect(db.rows("product_bom_lines")[0].qty).toBe(2.1);
  });

  it("adopts a product that already carries the element number instead of adding another", async () => {
    db.rows("products").push({ id: "pre", tenant_id: T, sku: "X-IPL-1001", name: "old", category: "Old", created_at: "2026-02-01T00:00:00Z" });
    const { res } = await run([el("X-IPL-1001", 2)]);
    expect(res.created).toBe(0);
    expect(db.rows("products").filter((p) => p.sku === "X-IPL-1001")).toHaveLength(1);
    expect(db.rows("products").find((p) => p.id === "pre")).toMatchObject({ category: "Precast" });
  });

  it("leaves out a component that is not a product yet, and one with no item code, and says so", async () => {
    const { plan, res } = await run([el("X-IPL-1001", 2)]);
    expect(plan.missing.map((m) => [m.kind, m.label])).toEqual(expect.arrayContaining([["not_in_bpm", "Ghost"], ["needs_code", "Spacer"]]));
    expect(res.lines_left_out).toBe(2);
    expect(db.rows("product_bom_lines")).toHaveLength(1);
  });

  it("an item with no component found is still created, as a plain item", async () => {
    db.rows("products").length = 0;
    await run([el("X-IPL-1001", 2)]);
    expect(db.rows("products")[0]).not.toHaveProperty("item_type");
  });

  it("never rewrites an item the ERP already owns", async () => {
    db.rows("products").push({ id: "erp", tenant_id: T, sku: "X-IPL-1001", name: "from ERP", category: "FO", created_at: "2026-02-01T00:00:00Z" });
    db.rows("connector_links").push({ tenant_id: T, connector_id: "dynamics365", entity: "products", object_id: "erp" });
    const { plan, res } = await run([el("X-IPL-1001", 2)]);
    expect(plan.counts.locked).toBe(1);
    expect(res).toMatchObject({ locked: 1, created: 0, updated: 0 });
    expect(db.rows("products").find((p) => p.id === "erp")).toMatchObject({ name: "from ERP", category: "FO" });
  });

  it("keeps the route proposal as data, and a changed route marks the item for update", async () => {
    await run([el("X-IPL-1001", 2)]);
    expect(db.rows("element_items")[0]).toMatchObject({ tenant_id: T, sku: "X-IPL-1001", route: [{ name: "PC Form", hours: 40, route_group: "RT", resource_group: null }] });
    const plan = await planItems(db as never, T, { ...cfg, operations: [{ ...cfg.operations[0], hours: 25 }] }, [el("X-IPL-1001", 2)]);
    expect(plan.counts.update).toBe(1);
  });

  it("works while migration 0267 is pending: no link table, nothing breaks, items are still written", async () => {
    db.missing.add("element_items");
    const { plan, res } = await run([el("X-IPL-1001", 2)]);
    expect(plan.link_table_pending).toBe(true);
    expect(res).toMatchObject({ created: 1, failed: [] });
  });

  it("does not read or touch another workspace's products", async () => {
    await run([el("X-IPL-1001", 2)]);
    expect(db.rows("product_bom_lines").every((l) => l.tenant_id === T)).toBe(true);
    expect(db.rows("products").find((p) => p.id === "sand-b")).toMatchObject({ name: "Sand B" });
  });

  it("counts a repeated element number once", async () => {
    const { plan } = await run([el("X-IPL-1001", 2), el("X-IPL-1001", 9)]);
    expect(plan.counts).toMatchObject({ elements: 1, duplicates: 1 });
  });
});
