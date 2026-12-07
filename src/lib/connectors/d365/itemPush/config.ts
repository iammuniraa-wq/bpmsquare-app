import type { ItemPushConfig, ItemPushEntity, ItemPushEntityKey, ItemPushOverride } from "./types";
import { ITEM_PUSH_ENTITY_KEYS } from "./types";

// The generic Finance & Operations defaults for the item / bill of materials / route push. Entity sets and field names are
// the standard F&O data entities, confirmed against the PCBS UAT metadata and a live write on 2026-12-07
// (docs/design/pcbs-fo-write-entities-2026-12-07.md). Anything that is a company's own value (item model group, storage group,
// production site, route group, tax group) is NOT here: it comes from an extension default or the saved connection config.
//
// Templates: "{placeholder}" is filled from the record; a template whose placeholder is empty leaves the field out; text with no
// placeholder is sent as written (a number-looking text is sent as a number). The company (dataAreaId) is added by the sender.

export const ITEM_PUSH_DEFAULTS: ItemPushConfig = {
  entities: {
    // Creates the product and the released product in one call.
    item: {
      entity_set: "ReleasedProductCreationsV2",
      field_map: {
        ItemNumber: "{item_number}", ProductNumber: "{item_number}", ProductType: "Item", ProductSubType: "Product",
        ProductName: "{name}", SearchName: "{search_name}", ProductSearchName: "{search_name}", ProductDescription: "{description}",
        ProductGroupId: "{category}",
        InventoryUnitSymbol: "{uom}", BOMUnitSymbol: "{uom}", SalesUnitSymbol: "{uom}", PurchaseUnitSymbol: "{uom}",
      },
    },
    // Fields only the released product holds and the creation entity does not take: a PATCH right after the create. Empty = no PATCH.
    item_update: { entity_set: "ReleasedProductsV2", field_map: {} },
    // The BOM number comes from F&O's own number sequence (not sent); the name carries our item number so a lost answer can be found again.
    bom_header: { entity_set: "BillOfMaterialsHeaders", field_map: { BOMName: "{bom_name}", ProductGroupId: "{category}" } },
    bom_version: { entity_set: "BillOfMaterialsVersionsV4", field_map: { BOMId: "{bom_id}", ManufacturedItemNumber: "{item_number}", FromQuantity: "1", VersionName: "{bom_name}" } },
    bom_line: {
      entity_set: "BillOfMaterialsLinesV3",
      field_map: {
        BOMId: "{bom_id}", LineNumber: "{line_no}", ItemNumber: "{component}", Quantity: "{qty}", QuantityDenominator: "1", ProductUnitSymbol: "{uom}",
        LineType: "Item", ConsumptionType: "Variable", VariableScrapPercentage: "{scrap_pct}",
      },
    },
    route_header: { entity_set: "RouteHeaders", field_map: { RouteName: "{route_name}", ProductGroupId: "{category}" } },
    route_version: { entity_set: "RouteVersionsV2", field_map: { RouteId: "{route_id}", ItemNumber: "{item_number}", VersionName: "{route_name}" } },
    route_operation: { entity_set: "RouteOperationsV2", field_map: { RouteId: "{route_id}", OperationNumber: "{op_no}", OperationPriority: "Primary", OperationId: "{operation_id}" } },
    route_properties: {
      entity_set: "RouteOperationsProperties",
      field_map: {
        RouteId: "{route_id}", OperationId: "{operation_id}", ProcessTime: "{process_time}", ProcessQuantity: "1", LoadPercentage: "100", ResourceQuantity: "1",
        OperationsTimeToHourConversionFactor: "1", ConsumptionCalculationFactor: "1", ConsumptionCalculationFormula: "Formula0", RouteType: "Standard",
        RouteGroupId: "{route_group}", CostingOperationResourceId: "{resource}", ProcessCostCategoryId: "{cost_category}",
      },
    },
  },
  required: {
    item: ["ItemNumber", "ProductName", "ProductGroupId", "ItemModelGroupId", "StorageDimensionGroupName", "TrackingDimensionGroupName", "InventoryUnitSymbol"],
    bom_line: ["BOMId", "ItemNumber", "Quantity", "ProductUnitSymbol"],
    route_operation: ["RouteId", "OperationId"],
    route_properties: ["RouteId", "OperationId", "ProcessTime"],
  },
  routes: false,
  route_defaults: {},
  max_items: 200,
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * The push settings in force. Layers, lowest first: the generic default, an extension default (field maps merged key by key,
 * so an extension only states the company's own values), then what the connection saved (a saved field map replaces the whole map,
 * as every other Mapping does: a removed field must stay removed).
 */
export function resolveItemPushConfig(extension?: ItemPushOverride | null, saved?: ItemPushOverride | null): ItemPushConfig {
  const out = clone(ITEM_PUSH_DEFAULTS);
  const apply = (o: ItemPushOverride | null | undefined, merge: boolean) => {
    if (!o) return;
    for (const key of ITEM_PUSH_ENTITY_KEYS) {
      const e = o.entities?.[key];
      if (!e) continue;
      const cur: ItemPushEntity = out.entities[key];
      if (typeof e.entity_set === "string" && e.entity_set.trim()) cur.entity_set = e.entity_set.trim();
      if (e.field_map) cur.field_map = merge ? { ...cur.field_map, ...e.field_map } : { ...e.field_map };
    }
    if (o.required) for (const [k, v] of Object.entries(o.required)) out.required[k as ItemPushEntityKey] = [...v];
    if (typeof o.routes === "boolean") out.routes = o.routes;
    if (typeof o.test_prefix === "string") out.test_prefix = o.test_prefix;
    if (o.route_defaults) out.route_defaults = merge ? { ...out.route_defaults, ...o.route_defaults } : { ...o.route_defaults };
    if (typeof o.max_items === "number" && o.max_items > 0) out.max_items = Math.min(1000, Math.floor(o.max_items));
  };
  apply(extension, true);
  apply(saved, false);
  return out;
}

/** The text put in front of every item number sent: the setting, else "ZZ-" on a sandbox environment (every test record is easy to find
 *  and to delete), else nothing. */
export function itemPrefix(cfg: Pick<ItemPushConfig, "test_prefix">, environmentUrl: string | null | undefined): string {
  if (typeof cfg.test_prefix === "string") return cfg.test_prefix.slice(0, 12);
  try {
    return environmentUrl && new URL(environmentUrl).hostname.toLowerCase().includes("sandbox") ? "ZZ-" : "";
  } catch {
    return "";
  }
}

// ── What a saved setting may hold ────────────────────────────────────────────

const SET_RE = /^[A-Za-z_][A-Za-z0-9_]{0,80}$/;
const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,80}$/;
const TEMPLATE_PLACEHOLDER = /\{([a-z_]+)\}/g;
const KNOWN_PLACEHOLDERS = new Set([
  "item_number", "name", "search_name", "description", "category", "uom", "bom_name", "bom_id", "line_no", "component", "qty", "scrap_pct",
  "route_name", "route_id", "op_no", "operation_id", "process_time", "resource", "route_group", "cost_category",
]);

export class ItemPushConfigError extends Error {}

/** Validate what a person saved. Throws with a sentence naming the field; returns only what is allowed. */
export function cleanItemPushOverride(raw: unknown): ItemPushOverride {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ItemPushConfigError("The item push settings must be an object.");
  const r = raw as Record<string, unknown>;
  const out: ItemPushOverride = {};
  if (r.entities !== undefined) {
    if (!r.entities || typeof r.entities !== "object") throw new ItemPushConfigError("entities must be an object.");
    out.entities = {};
    for (const key of ITEM_PUSH_ENTITY_KEYS) {
      const e = (r.entities as Record<string, unknown>)[key] as { entity_set?: unknown; field_map?: unknown } | undefined;
      if (!e || typeof e !== "object") continue;
      const part: Partial<ItemPushEntity> = {};
      if (e.entity_set !== undefined) {
        if (typeof e.entity_set !== "string" || !SET_RE.test(e.entity_set.trim())) throw new ItemPushConfigError(`${key}: the entity set name is not valid.`);
        part.entity_set = e.entity_set.trim();
      }
      if (e.field_map !== undefined) {
        if (!e.field_map || typeof e.field_map !== "object" || Array.isArray(e.field_map)) throw new ItemPushConfigError(`${key}: field_map must be an object.`);
        const map: Record<string, string> = {};
        for (const [f, t] of Object.entries(e.field_map as Record<string, unknown>)) {
          if (!FIELD_RE.test(f)) throw new ItemPushConfigError(`${key}: "${f}" is not an F&O field name.`);
          if (typeof t !== "string" || t.length > 300) throw new ItemPushConfigError(`${key}.${f}: the value must be text of at most 300 characters.`);
          for (const m of t.matchAll(TEMPLATE_PLACEHOLDER)) if (!KNOWN_PLACEHOLDERS.has(m[1])) throw new ItemPushConfigError(`${key}.${f}: {${m[1]}} is not a field of the record.`);
          map[f] = t;
        }
        part.field_map = map;
      }
      out.entities[key] = part;
    }
  }
  if (r.required !== undefined) {
    if (!r.required || typeof r.required !== "object") throw new ItemPushConfigError("required must be an object.");
    out.required = {};
    for (const key of ITEM_PUSH_ENTITY_KEYS) {
      const v = (r.required as Record<string, unknown>)[key];
      if (v === undefined) continue;
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !FIELD_RE.test(x))) throw new ItemPushConfigError(`required.${key} must be a list of F&O field names.`);
      out.required[key] = v as string[];
    }
  }
  if (r.routes !== undefined) { if (typeof r.routes !== "boolean") throw new ItemPushConfigError("routes must be true or false."); out.routes = r.routes; }
  if (r.test_prefix !== undefined) { if (typeof r.test_prefix !== "string" || r.test_prefix.length > 12 || /[^A-Za-z0-9_\-./]/.test(r.test_prefix)) throw new ItemPushConfigError("test_prefix must be at most 12 letters, digits or - _ . /"); out.test_prefix = r.test_prefix; }
  if (r.max_items !== undefined) { const n = Number(r.max_items); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new ItemPushConfigError("max_items must be a whole number from 1 to 1000."); out.max_items = n; }
  if (r.route_defaults !== undefined) {
    if (!r.route_defaults || typeof r.route_defaults !== "object" || Array.isArray(r.route_defaults)) throw new ItemPushConfigError("route_defaults must be an object.");
    out.route_defaults = {};
    for (const [op, d] of Object.entries(r.route_defaults as Record<string, unknown>)) {
      if (op.length > 60 || !d || typeof d !== "object") throw new ItemPushConfigError(`route_defaults.${op} is not valid.`);
      const x = d as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : undefined);
      out.route_defaults[op] = { resource: s(x.resource), route_group: s(x.route_group), cost_category: s(x.cost_category) };
    }
  }
  return out;
}
