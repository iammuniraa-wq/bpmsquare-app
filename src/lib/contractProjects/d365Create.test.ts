import { describe, expect, it } from "vitest";
import { PCBS_PROJECT_CREATE } from "@/extensions/pcbs/erpProjectCreate";
import { PCBS_ITEM_PUSH } from "@/extensions/pcbs/erpItemPush";
import { resolveItemPushConfig } from "@/lib/connectors/d365/itemPush/config";
import { planRequests } from "@/lib/erpInsights/pure";
import { cleanNo, createBody, foDate, fundingNo, nameOf, resolveProjectCreate, suggestNo, type CreateVars } from "./d365Create";
import { requirementHold } from "./itemRequirements";
import { productionRows, productionSummary } from "./production";
import type { VOrder } from "@/lib/productionVisualize/pure";

const cfg = resolveProjectCreate(PCBS_PROJECT_CREATE)!;
const v: CreateVars = { customer_name: "ZZ Sadeem Real Estate Company", customer_no: "C-0171", contract_no: "ZZ-PO-1", project_no: "ZZ-CPR-0122", project_name: "ZZ Sadeem", currency: "SAR", start: "2026-12-16T12:00:00Z" };

describe("creating a project in D365", () => {
  it("is not offered without the company's own values", () => {
    expect(resolveProjectCreate(null)).toBeNull();
  });

  it("sends the customer without a number: F&O gives it", () => {
    const b = createBody(cfg, "customer", v, "pcbs");
    expect(b).toMatchObject({ OrganizationName: v.customer_name, CustomerGroupId: "General", SalesTaxGroup: "15%VATCUST", SalesCurrencyCode: "SAR" });
    expect(b).not.toHaveProperty("CustomerAccount");
  });

  it("creates the project in process, on the contract and the customer", () => {
    expect(createBody(cfg, "project", v, "pcbs")).toMatchObject({
      ProjectID: "ZZ-CPR-0122", ProjectContractID: "ZZ-PO-1", CustomerAccount: "C-0171", ProjectStage: "InProcess", ProjectGroup: "Contracts", ProjectType: "FixedPrice", StartDate1: "2026-12-16T12:00:00Z",
    });
  });

  it("puts the test prefix once and keeps numbers within 20 characters", () => {
    expect(cleanNo("CPR-0122", "ZZ-", "project number")).toEqual({ ok: true, value: "ZZ-CPR-0122" });
    expect(cleanNo("ZZ-CPR-0122", "ZZ-", "project number")).toEqual({ ok: true, value: "ZZ-CPR-0122" });
    expect(cleanNo("SLD-PO-2027-0007-LONG", "ZZ-", "contract number").ok).toBe(false);
    expect(cleanNo("A' or 1 eq 1", "", "project number").ok).toBe(false);
    expect(suggestNo("PO # STCE/P.O-4626/1", "")).toBe("PO STCE/P.O-4626/1");
    expect(suggestNo("a very long purchase order number", "ZZ-")).toBeNull();
    expect(suggestNo("", "ZZ-")).toBeNull();
  });

  it("cuts names where F&O cuts them, so they are found again", () => {
    expect(fundingNo("ZZ BPM TEST second funding source")).toBe("ZZ BPM TEST second f");
    expect(nameOf("x".repeat(80), "").length).toBe(60);
    expect(nameOf("Sadeem", "ZZ-")).toBe("ZZ Sadeem");
  });

  it("uses the planned start, else today", () => {
    expect(foDate("2027-01-10", "2026-12-16T09:00:00Z")).toBe("2027-01-10T12:00:00Z");
    expect(foDate(null, "2026-12-16T09:00:00Z")).toBe("2026-12-16T12:00:00Z");
  });
});

describe("item requirements D365 cannot take yet", () => {
  it("are held while Table and Bay have no D365 field, and open once both are mapped", () => {
    const c = resolveItemPushConfig(PCBS_ITEM_PUSH, null)!;
    expect(requirementHold(c)).toMatch(/Table and Bay/);
    const req = c.entities.item_requirement;
    const mapped = { ...c, entities: { ...c.entities, item_requirement: { ...req, field_map: { ...req.field_map, PcbsTable: "{table}", PcbsBay: "{bay}" } } } };
    expect(requirementHold(mapped)).toBeNull();
    expect(requirementHold({ ...c, requirement_needs: [] })).toBeNull();
  });
});

describe("the production orders of a project", () => {
  const o = (x: Partial<VOrder>): VOrder => ({ id: "1", order_ref: "190509", project_ref: null, project_id: null, item_ref: "ZZ-ZV-IPL-2030", item_name: null, status: "Created", qty: 10, qty_remaining: 10, due_date: "2026-12-30", started_at: null, ...x });

  it("ties an order to its drawing and counts the pieces made", () => {
    const rows = productionRows([o({}), o({ id: "2", order_ref: "190510", qty_remaining: 4, due_date: "2026-12-01", status: "StartedUp" })], new Map([["ZZ-ZV-IPL-2030", { id: "d", no: "ZV-IPL-2030" }]]), "2026-12-16");
    expect(rows.map((r) => r.order_ref)).toEqual(["190510", "190509"]);
    expect(rows[0]).toMatchObject({ late: true, made: 6, drawing: { no: "ZV-IPL-2030" } });
    expect(productionSummary(rows)).toMatchObject({ orders: 2, pieces: 20, made: 6, late: 1 });
  });

  it("reads items made from drawings last, so an unfinished read keeps its place", () => {
    const p = planRequests({ key: "production_orders", ec: { field_map: { item_ref: "ItemNumber" } }, projectIds: ["P1"], separator: "-", openFilter: null, items: ["ZZ-ZV-IPL-2030"] });
    expect(p.requests.at(-1)!.filter).toContain("ItemNumber eq 'ZZ-ZV-IPL-2030'");
    expect(p.requests.length).toBe(2);
  });
});
