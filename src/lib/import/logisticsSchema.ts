import type { FieldSpec, ObjectSpec } from "./types";

// Data Workbench specs of Logistics that are not built from field-config. Fixed shape.
// Warehouses are the exception (registry object, with custom fields).

const out = (key: string, label: string): FieldSpec => ({ key, label, type: "text", exportOnly: true, hint: label });

export const WAREHOUSE_BINS_SPEC: ObjectSpec = {
  id: "warehouse_bins",
  label: "Warehouse bins",
  icon: "▦",
  description: "Named places inside a warehouse.",
  dependsOn: ["warehouses"],
  fields: [
    { key: "warehouse_code", label: "Warehouse code", type: "ref", required: true, hint: "Code of an existing warehouse", aliases: ["warehouse"] },
    { key: "code", label: "Bin", type: "text", required: true, hint: "Bin code, unique in the warehouse", aliases: ["bin code", "location"] },
    { key: "zone", label: "Zone", type: "text", hint: "Optional zone" },
    { key: "kind", label: "Kind", type: "enum", options: ["storage", "receiving", "packing", "quality", "damaged"], hint: "Defaults to storage" },
    { key: "pick_sequence", label: "Pick sequence", type: "integer", hint: "Walk order when picking" },
    { key: "is_blocked", label: "Blocked", type: "enum", options: ["true", "false"], hint: "true blocks the bin" },
  ],
  sampleRows: [{ warehouse_code: "WH1", code: "A-01-01", zone: "A", kind: "storage" }],
};

export const STOCK_OPENING_SPEC: ObjectSpec = {
  id: "stock_opening",
  label: "Opening stock",
  icon: "▨",
  description: "Makes draft opening adjustments, one per warehouse. Nothing is posted until you post them.",
  dependsOn: ["warehouses", "products"],
  fields: [
    { key: "warehouse_code", label: "Warehouse code", type: "ref", required: true, hint: "Code of an existing warehouse", aliases: ["warehouse"] },
    { key: "item", label: "Item", type: "ref", required: true, hint: "SKU or product ID", aliases: ["sku", "product", "material"] },
    { key: "qty", label: "Quantity", type: "number", required: true, hint: "Above zero", aliases: ["qty"] },
    { key: "uom", label: "Unit", type: "text", hint: "Defaults to the item's unit", aliases: ["uom"] },
    { key: "unit_cost", label: "Cost per unit", type: "number", hint: "Cost of one unit", aliases: ["cost", "rate"] },
    { key: "bin", label: "Bin", type: "text", hint: "Only where the warehouse uses bins" },
    { key: "batch_no", label: "Batch", type: "text", hint: "Needed for batch tracked items", aliases: ["batch", "lot"] },
    { key: "expiry_date", label: "Expiry date", type: "date", hint: "For batch tracked items" },
  ],
  sampleRows: [{ warehouse_code: "WH1", item: "(SKU)", qty: "10", unit_cost: "5" }],
};

export const STOCK_ON_HAND_SPEC: ObjectSpec = {
  id: "stock_on_hand",
  label: "Stock on hand",
  icon: "▤",
  description: "What is in each warehouse.",
  dependsOn: [],
  fields: [
    out("product_ref", "Product ID"), out("sku", "SKU"), out("product_name", "Item"), out("warehouse_code", "Warehouse"), out("uom", "Unit"),
    out("on_hand", "On hand"), out("reserved", "Reserved"), out("available", "Available"), out("in_transit", "In transit"), out("value", "Value"),
  ],
  sampleRows: [],
};

export const STOCK_MOVEMENTS_SPEC: ObjectSpec = {
  id: "stock_movements",
  label: "Stock movements",
  icon: "⇅",
  description: "Every posting, newest first. The list cannot be edited.",
  dependsOn: [],
  fields: [
    out("document", "Document"), out("posting_date", "Date"), out("movement", "Movement"), out("sku", "SKU"), out("item", "Item"),
    out("warehouse", "Warehouse"), out("bin", "Bin"), out("quantity", "Quantity"), out("uom", "Unit"),
  ],
  sampleRows: [],
};
