import { describe, expect, it, vi } from "vitest";
import { T1, T2, fakeAdmin } from "@/lib/middleware/testHarness";

vi.mock("server-only", () => ({}));

import { ERP_ITEM_REQUIREMENT_FIELDS, ERP_PRODUCTION_ORDER_FIELDS, loadErpItemRequirements, loadErpProductionOrders } from "./apiRows";
import { askScopeFor, LIST_SOURCES } from "@/lib/api/listSources";

const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-07T10:00:00Z");

function seed(features: Record<string, boolean>) {
  return {
    tenants: [{ id: T1, features }, { id: T2, features: { erp_insights: true, contract_projects: true } }],
    tenant_connectors: [],
    contract_projects: [{ id: P1, tenant_id: T1, name: "Riyadh Mall" }],
    erp_production_orders: [
      { id: "o1", tenant_id: T1, order_ref: "PO-1", project_ref: "P26/29", project_id: P1, item_ref: "I-1", item_name: "Wall", status: "Released", qty: 4, qty_remaining: 4, due_date: "2026-12-01", started_at: null, as_of: "2026-12-07" },
      { id: "o2", tenant_id: T1, order_ref: "PO-2", project_ref: "P26/29", project_id: P1, item_ref: "I-2", item_name: "Slab", status: "Ended", qty: 2, qty_remaining: 0, due_date: "2026-11-01", started_at: null, as_of: "2026-12-07" },
      { id: "x1", tenant_id: T2, order_ref: "OTHER", project_ref: "Z", project_id: null, item_ref: "Z", item_name: "Z", status: "Released", qty: 1, qty_remaining: 1, due_date: null, started_at: null, as_of: "2026-12-07" },
    ],
    erp_item_requirements: [
      { id: "r1", tenant_id: T1, project_ref: "P26/29", project_id: P1, customer_name: "Samsung", item_ref: "I-1", qty: 4, requested_date: "2026-12-10", shipping_date: null, status: "Open", production_order_ref: "PO-1", as_of: "2026-12-07" },
      { id: "r2", tenant_id: T1, project_ref: "P26/29", project_id: P1, customer_name: "Samsung", item_ref: "I-3", qty: 1, requested_date: null, shipping_date: null, status: "Open", production_order_ref: null, as_of: "2026-12-07" },
    ],
  };
}

describe("erp insights list sources", () => {
  it("returns nothing when the module is off", async () => {
    const admin = fakeAdmin(seed({ erp_insights: false, contract_projects: true })).client;
    expect(await loadErpProductionOrders(admin, T1, NOW)).toEqual([]);
    expect(await loadErpItemRequirements(admin, T1)).toEqual([]);
  });

  it("returns only this tenant's orders, with is_late and the project name", async () => {
    const admin = fakeAdmin(seed({ erp_insights: true, contract_projects: true })).client;
    const rows = await loadErpProductionOrders(admin, T1, NOW);
    expect(rows.map((r) => r.order_ref).sort()).toEqual(["PO-1", "PO-2"]);
    expect(rows.find((r) => r.order_ref === "PO-1")).toMatchObject({ is_late: true, project: { name: "Riyadh Mall" } });
    expect(rows.find((r) => r.order_ref === "PO-2")).toMatchObject({ is_late: false });
  });

  it("links a requirement to its production order", async () => {
    const admin = fakeAdmin(seed({ erp_insights: true, contract_projects: true })).client;
    const rows = await loadErpItemRequirements(admin, T1);
    expect(rows.find((r) => r.id === "r1")).toMatchObject({ has_order: true, order_status: "Released" });
    expect(rows.find((r) => r.id === "r2")).toMatchObject({ has_order: false, order_status: null });
  });

  it("is asked with the contract projects scope and exposes no cost or price", () => {
    expect(askScopeFor("erp_production_orders")).toBe("contract_projects");
    expect(askScopeFor("erp_item_requirements")).toBe("contract_projects");
    for (const f of [...ERP_PRODUCTION_ORDER_FIELDS, ...ERP_ITEM_REQUIREMENT_FIELDS]) expect(f.path).not.toMatch(/cost|price|margin|amount/i);
    expect(LIST_SOURCES.erp_production_orders.relatedWorkcenter).toBe("contract_projects");
  });
});
