import { describe, it, expect } from "vitest";
import { resolveItemPushConfig } from "@/lib/connectors/d365/itemPush/config";
import { renderBody } from "@/lib/connectors/d365/itemPush/bodies";
import { cleanLineInput, requirementVars, tableBaySent } from "./itemRequirements";

describe("item requirement body", () => {
  const vars = requirementVars({ projectErpId: "P26/01", itemNumber: "ZZ-PW-1", qty: 12, unit: "Pcs", planDate: "2026-12-20", table: "T3", bay: "B7" });
  it("sends project, item, quantity, unit and plan date, and never Table or Bay while the map has no field for them", () => {
    const cfg = resolveItemPushConfig(null, null);
    const body = renderBody(cfg.entities.item_requirement, vars, "pcbs");
    expect(body).toEqual({ ProjectId: "P26/01", ItemId: "ZZ-PW-1", QuantityOrdered: 12, SalesUnit: "Pcs", ReceiptDateRequested: "2026-12-20", dataAreaId: "pcbs" });
    expect(tableBaySent(cfg)).toEqual({ table: false, bay: false });
  });
  it("sends them once the connection names the fields, and leaves an empty one out", () => {
    const cfg = resolveItemPushConfig(null, { entities: { item_requirement: { field_map: { ProjectId: "{project_id}", ItemId: "{item_number}", QuantityOrdered: "{qty}", TableId: "{table}", BayId: "{bay}" } } } });
    expect(tableBaySent(cfg)).toEqual({ table: true, bay: true });
    expect(renderBody(cfg.entities.item_requirement, vars, null)).toMatchObject({ TableId: "T3", BayId: "B7" });
    const empty = renderBody(cfg.entities.item_requirement, requirementVars({ projectErpId: "P", itemNumber: "X", qty: 1, unit: null, planDate: null, table: null, bay: " " }), null);
    expect(empty).not.toHaveProperty("TableId");
    expect(empty).not.toHaveProperty("BayId");
  });
});

describe("what a person may enter on a line", () => {
  it("accepts a clean change and refuses the rest in a sentence", () => {
    expect(cleanLineInput({ qty: "12.5", plan_date: "2026-12-20", table_ref: " T3 ", bay_ref: "" })).toEqual({ ok: true, patch: { qty: 12.5, plan_date: "2026-12-20", table_ref: "T3", bay_ref: null } });
    expect(cleanLineInput({ qty: 0 })).toMatchObject({ ok: false });
    expect(cleanLineInput({ plan_date: "20/12/2026" })).toMatchObject({ ok: false });
    expect(cleanLineInput({ table_ref: "T3; drop" })).toMatchObject({ ok: false, error: expect.stringMatching(/Table/) });
  });
});
