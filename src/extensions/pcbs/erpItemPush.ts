import type { ItemPushOverride } from "@/lib/connectors/d365/itemPush/types";

// PCBS (Precast Building Systems): the company's own values for the item / bill of materials / route push to its Dynamics 365
// Finance & Operations. Read from real PCBS items in UAT (docs/design/pcbs-fo-uat-findings-and-plan-2026-12-06.md) and proven by a
// live write of one ZZ- test item on 2026-12-07 (docs/design/pcbs-fo-write-entities-2026-12-07.md). A saved connection setting
// (config.item_push) overrides all of it, so the F&O team can change any value without a release.
//   item model group WA, storage dimension group SW, inventory and BOM unit Pcs, tax group Standard, production site Main,
//   route group RT, and the one operation whose resource and cost category are known (Hole form: HF, "Hole forming").
export const PCBS_ITEM_PUSH: ItemPushOverride = {
  entities: {
    item: {
      field_map: {
        // Without a tracking group F&O refuses to open the item's BOM versions ("Storage and/or tracking dimension groups have not been
        // specified"); PCBS's own precast items carry "None" (read from UAT 2026-12-07).
        ItemModelGroupId: "WA", StorageDimensionGroupName: "SW", TrackingDimensionGroupName: "None", InventoryUnitSymbol: "Pcs", BOMUnitSymbol: "Pcs",
        SalesSalesTaxItemGroupCode: "Standard", PurchaseSalesTaxItemGroupCode: "Standard",
      },
    },
    // The creation entity leaves the default order type at Purchase; PCBS makes these items by production.
    item_update: { field_map: { DefaultOrderType: "Production" } },
    bom_header: { field_map: { ProductionSiteId: "Main" } },
    bom_version: { field_map: { ProductionSiteId: "Main" } },
    route_version: { field_map: { ProductionSiteId: "Main" } },
    route_properties: { field_map: { ProductionSiteId: "Main" } },
  },
  route_defaults: {
    "*": { route_group: "RT" },
    "Hole form": { resource: "HF", cost_category: "Hole forming" },
  },
};
