import { describe, expect, it } from "vitest";
import { entityConfig, upgradeLegacyDefaults, D365_DEFAULTS } from "@/lib/connectors/d365/catalog";
import { D365Error } from "@/lib/connectors/d365/odata";
import type { D365Config } from "@/lib/connectors/d365/types";
import { isReadbackSchemaPending, isLate, mapRequirement, orderKind, planRequests, sortStatuses, statusLabel, wildcardLiteral, DEFAULT_FINISHED_STATUSES, DEFAULT_STARTED_STATUSES } from "./pure";
import { pickStatus, statusIdOf, ELEMENT_STATUS_STYLE } from "./elementStatus";

const S = { finished_statuses: DEFAULT_FINISHED_STATUSES, started_statuses: DEFAULT_STARTED_STATUSES };

describe("F&O wildcard filter", () => {
  it("asks for an item prefix as eq 'prefix*', OR-joined per project", () => {
    const p = planRequests({ key: "production_orders", ec: { field_map: { item_ref: "ItemNumber" } }, projectIds: ["P23/03", "P19/04"], separator: "-", openFilter: null });
    expect(p.requests[0].filter).toBe("(ItemNumber eq 'P23/03-*' or ItemNumber eq 'P19/04-*')");
    expect(p.requests[0].filter).not.toContain("startswith");
  });
  it("escapes the text first and puts the star inside the quotes", () => {
    expect(wildcardLiteral("O'Neil-")).toBe("'O''Neil-*'");
  });
});

describe("F&O status names", () => {
  it("buckets the enum names", () => {
    for (const s of ["ReportedFinished", "Completed"]) expect(orderKind(s, S)).toBe("finished");
    expect(orderKind("StartedUp", S)).toBe("started");
    for (const s of ["Released", "Scheduled", "Estimated", "Created"]) expect(orderKind(s, S)).toBe("open");
  });
  it("late logic ignores finished and counts started and released", () => {
    const f = DEFAULT_FINISHED_STATUSES;
    expect(isLate({ status: "Completed", due_date: "2026-01-01" }, f, "2026-12-07")).toBe(false);
    expect(isLate({ status: "ReportedFinished", due_date: "2026-01-01" }, f, "2026-12-07")).toBe(false);
    expect(isLate({ status: "StartedUp", due_date: "2026-01-01" }, f, "2026-12-07")).toBe(true);
  });
  it("orders and labels them", () => {
    expect(sortStatuses(["Completed", "Created", "StartedUp", "ReportedFinished", "Released"])).toEqual(["Created", "Released", "StartedUp", "ReportedFinished", "Completed"]);
    expect(statusLabel("StartedUp")).toBe("Started");
    expect(statusLabel("ReportedFinished")).toBe("Reported finished");
    expect(statusLabel("Completed")).toBe("Completed");
    expect(statusLabel("SomethingNew")).toBe("Something New");
    expect(statusLabel(null)).toBe("No status");
  });
  it("element chips understand them", () => {
    expect(statusIdOf("StartedUp")).toBe("started");
    expect(statusIdOf("ReportedFinished")).toBe("finished");
    expect(statusIdOf("Completed")).toBe("ended");
    expect(pickStatus(["Completed", "StartedUp"])).toBe("started");
    expect(ELEMENT_STATUS_STYLE.finished.label).toBe("Reported finished");
    expect(ELEMENT_STATUS_STYLE.ended.label).toBe("Completed");
  });
});

describe("item requirements keyed by InventTransactionId", () => {
  const map = D365_DEFAULTS.fo.item_requirements!.field_map;
  const row = { ProjectId: "P19/04", ItemId: "I1", InventTransactionId: "PCBS-001906", QuantityOrdered: 3, SalesStatus: "Invoiced", ReferenceType: "Production", ReferenceNumber: "000155" };
  it("uses the line id in the key and keeps the production order for Production references", () => {
    const r = mapRequirement(row, map)!;
    expect(r.external_id).toBe("P19/04|I1|PCBS-001906");
    expect(r.status).toBe("Invoiced");
    expect(r.production_order_ref).toBe("000155");
  });
  it("drops the order reference for any other reference type", () => {
    expect(mapRequirement({ ...row, ReferenceType: "Purchase order" }, map)!.production_order_ref).toBeNull();
  });
});

describe("what counts as a missing table of ours", () => {
  it("only a real relation or column of our tables", () => {
    expect(isReadbackSchemaPending({ code: "42P01", message: 'relation "erp_item_requirements" does not exist' })).toBe(true);
    expect(isReadbackSchemaPending({ code: "PGRST205", message: "Could not find the table 'public.erp_production_orders' in the schema cache" })).toBe(true);
    expect(isReadbackSchemaPending({ code: "PGRST204", message: "Could not find the 'line_ref' column of 'erp_item_requirements' in the schema cache" })).toBe(true);
  });
  it("never an F&O error or a column of some other table", () => {
    expect(isReadbackSchemaPending(new D365Error("Resource does not exist for the segment 'X'", 404))).toBe(false);
    expect(isReadbackSchemaPending(new Error("Item does not exist"))).toBe(false);
    expect(isReadbackSchemaPending({ code: "42703", message: 'column "foo" of relation "accounts" does not exist' })).toBe(false);
    expect(isReadbackSchemaPending({ message: "does not exist" })).toBe(false);
  });
});

describe("a stored entity config with the old defaults", () => {
  const stored = (entities: D365Config["entities"]) => ({ product: "fo" as const, entities });
  it("is upgraded to the new defaults", () => {
    const po = entityConfig(stored({ production_orders: { enabled: true, entity_set: "ProductionOrderHeaders", id_field: "ProductionOrderNumber", modified_field: "ModifiedDateTime",
      field_map: { order_ref: "ProductionOrderNumber", item_ref: "ItemNumber", status: "ProductionStatus", qty: "ScheduledQuantity", qty_remaining: "RemainingScheduledQuantity", due_date: "ScheduledEndDate", started_at: "ScheduledStartDate" } } }), "production_orders")!;
    expect(po.enabled).toBe(true);
    expect(po.modified_field).toBeUndefined();
    expect(po.field_map).toMatchObject({ status: "ProductionOrderStatus", qty_remaining: "RemainingReportAsFinishedQuantity", started_at: "StartedDate", item_name: "ProductionOrderName", due_date: "DeliveryDate" });
    const rq = entityConfig(stored({ item_requirements: { enabled: true, entity_set: "ProjectSalesItemRequirements", id_field: "ItemId",
      field_map: { project_ref: "ProjectId", item_ref: "ItemId", line_ref: "ReferenceId", qty: "QuantityOrdered" } } }), "item_requirements")!;
    expect(rq.id_field).toBe("InventTransactionId");
    expect(rq.field_map.line_ref).toBe("InventTransactionId");
    expect(rq.field_map).toMatchObject({ status: "SalesStatus", production_order_ref: "ReferenceNumber", reference_type: "ReferenceType" });
  });
  it("keeps a value a person mapped elsewhere, and a column they removed", () => {
    const own = { enabled: true, entity_set: "ProductionOrderHeaders", id_field: "ProductionOrderNumber", modified_field: "MyModified",
      field_map: { order_ref: "ProductionOrderNumber", item_ref: "ItemNumber", status: "MyStatus", qty_remaining: "RemainingScheduledQuantity" } };
    const up = upgradeLegacyDefaults("fo", "production_orders", own, D365_DEFAULTS.fo.production_orders)!;
    expect(up.modified_field).toBe("MyModified");
    expect(up.field_map).toEqual({ order_ref: "ProductionOrderNumber", item_ref: "ItemNumber", status: "MyStatus", qty_remaining: "RemainingReportAsFinishedQuantity" });
  });
});
