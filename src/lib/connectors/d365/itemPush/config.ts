import type { ConversionSetting, ItemPushConfig, ItemPushEntity, ItemPushEntityKey, ItemPushOverride, RouteRule } from "./types";
import { CONVERSION_KINDS, ITEM_PUSH_ENTITY_KEYS } from "./types";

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
    // Product-specific unit conversion: 1 {from_unit} = {factor} {to_unit} for this item only. Numerator and Denominator take whole numbers only
    // (written live on UAT 2026-12-16), so the value goes in Factor.
    unit_conversion: {
      entity_set: "ProductUnitOfMeasureConversions",
      shared: true,
      field_map: { ProductNumber: "{item_number}", FromUnitSymbol: "{from_unit}", ToUnitSymbol: "{to_unit}", Numerator: "1", Denominator: "1", Factor: "{factor}" },
    },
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
    // A project's item requirement (the demand for a made item). Table and Bay are custom fields F&O's OData does not offer yet: add
    // them here ("TableId": "{table}") only when the F&O partner exposes them; until then they are kept in BPMSquare and not sent.
    item_requirement: {
      entity_set: "ProjectSalesItemRequirements",
      field_map: { ProjectId: "{project_id}", ItemId: "{item_number}", QuantityOrdered: "{qty}", SalesUnit: "{uom}", ReceiptDateRequested: "{plan_date}" },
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
  conversions: {
    area: { enabled: false, from_unit: "", to_unit: "" },
    volume: { enabled: false, from_unit: "", to_unit: "" },
    weight: { enabled: false, from_unit: "", to_unit: "" },
  },
  approval: {
    approver: "",
    approver_field: "ApprovedBy",
    bom: { entity_set: "BillOfMaterialsVersionsV4", id_field: "BOMId", key_fields: ["BOMId", "ManufacturedItemNumber"], approved: "IsApproved", active: "IsActive", approved_by: "" },
    route: { entity_set: "RouteVersionsV2", id_field: "RouteId", key_fields: ["RouteId", "ItemNumber"], approved: "IsApproved", active: "IsActive", approved_by: "" },
  },
  requirement_key_field: "ReferenceId",
  requirement_needs: [],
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
    // The route rules go together: a layer that sets either one replaces both, so a saved single rule is never left behind an extension's list.
    if (o.route_rule || o.route_rules) {
      out.route_rule = o.route_rule ? { ...o.route_rule } : undefined;
      out.route_rules = o.route_rules ? o.route_rules.map((x) => ({ ...x })) : undefined;
    }
    if (typeof o.type_code_pattern === "string") out.type_code_pattern = o.type_code_pattern;
    if (o.conversions) for (const k of CONVERSION_KINDS) if (o.conversions[k]) out.conversions[k] = { ...out.conversions[k], ...o.conversions[k] };
    if (o.approval) {
      const a = o.approval;
      if (typeof a.approver === "string") out.approval.approver = a.approver;
      if (typeof a.approver_field === "string" && a.approver_field) out.approval.approver_field = a.approver_field;
      if (a.bom) out.approval.bom = { ...out.approval.bom, ...a.bom };
      if (a.route) out.approval.route = { ...out.approval.route, ...a.route };
    }
    if (typeof o.requirement_key_field === "string" && o.requirement_key_field) out.requirement_key_field = o.requirement_key_field;
    if (Array.isArray(o.requirement_needs)) out.requirement_needs = o.requirement_needs.filter((x) => x === "table" || x === "bay");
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
  "from_unit", "to_unit", "factor", "project_id", "plan_date", "table", "bay",
]);

export class ItemPushConfigError extends Error {}

/** Validate what a person saved. Throws with a sentence naming the field; returns only what is allowed. */
function cleanRouteRule(raw: unknown, where: string): RouteRule {
  const x = raw as { operation_id?: unknown; hours_per_m3?: unknown; hours_per_m2?: unknown; categories?: unknown; type_codes?: unknown } | null;
  if (!x || typeof x !== "object" || typeof x.operation_id !== "string" || !x.operation_id.trim() || x.operation_id.length > 60) throw new ItemPushConfigError(`${where} needs an operation.`);
  const per = x.hours_per_m2 !== undefined && x.hours_per_m2 !== null ? "m2" : "m3";
  const h = Number(per === "m2" ? x.hours_per_m2 : x.hours_per_m3);
  if (!Number.isFinite(h) || h <= 0 || h > 1000) throw new ItemPushConfigError(`${where}: hours per ${per === "m2" ? "square" : "cubic"} metre must be above 0 and at most 1000.`);
  const list = (v: unknown, what: string): string[] | undefined => {
    if (v === undefined || v === null) return undefined;
    if (!Array.isArray(v) || v.length > 50 || v.some((s) => typeof s !== "string" || !s.trim() || s.length > 60)) throw new ItemPushConfigError(`${where}: ${what} must be a list of short texts.`);
    return (v as string[]).map((s) => s.trim());
  };
  const categories = list(x.categories, "categories");
  const type_codes = list(x.type_codes, "type_codes");
  return { operation_id: x.operation_id.trim(), ...(per === "m2" ? { hours_per_m2: h } : { hours_per_m3: h }), ...(categories ? { categories } : {}), ...(type_codes ? { type_codes } : {}) };
}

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
  if (r.route_rule !== undefined) out.route_rule = cleanRouteRule(r.route_rule, "route_rule");
  if (r.route_rules !== undefined) {
    if (!Array.isArray(r.route_rules) || r.route_rules.length > 20) throw new ItemPushConfigError("route_rules must be a list of at most 20 rules.");
    out.route_rules = r.route_rules.map((x, i) => cleanRouteRule(x, `route_rules ${i + 1}`));
  }
  if (r.type_code_pattern !== undefined) {
    const p = r.type_code_pattern;
    if (typeof p !== "string" || p.length > 100) throw new ItemPushConfigError("type_code_pattern must be text of at most 100 characters.");
    try { new RegExp(p); } catch { throw new ItemPushConfigError("type_code_pattern is not a valid regular expression."); }
    out.type_code_pattern = p;
  }
  if (r.conversions !== undefined) {
    if (!r.conversions || typeof r.conversions !== "object" || Array.isArray(r.conversions)) throw new ItemPushConfigError("conversions must be an object.");
    out.conversions = {};
    for (const k of CONVERSION_KINDS) {
      const c = (r.conversions as Record<string, unknown>)[k] as { enabled?: unknown; from_unit?: unknown; to_unit?: unknown } | undefined;
      if (!c || typeof c !== "object") continue;
      const unit = (v: unknown, what: string): string | undefined => {
        if (v === undefined) return undefined;
        if (typeof v !== "string" || v.length > 20 || /[^A-Za-z0-9_\-./²³() ]/.test(v)) throw new ItemPushConfigError(`conversions.${k}.${what} must be a unit symbol of at most 20 characters.`);
        return v.trim();
      };
      if (c.enabled !== undefined && typeof c.enabled !== "boolean") throw new ItemPushConfigError(`conversions.${k}.enabled must be true or false.`);
      const part: Partial<ConversionSetting> = {};
      if (c.enabled !== undefined) part.enabled = c.enabled as boolean;
      const from = unit(c.from_unit, "from_unit");
      const to = unit(c.to_unit, "to_unit");
      if (from !== undefined) part.from_unit = from;
      if (to !== undefined) part.to_unit = to;
      out.conversions[k] = part;
    }
  }
  if (r.approval !== undefined) {
    if (!r.approval || typeof r.approval !== "object" || Array.isArray(r.approval)) throw new ItemPushConfigError("approval must be an object.");
    const a = r.approval as Record<string, unknown>;
    const ap: NonNullable<ItemPushOverride["approval"]> = {};
    if (a.approver !== undefined) { if (typeof a.approver !== "string" || a.approver.length > 30 || /[^A-Za-z0-9_\-./ ]/.test(a.approver)) throw new ItemPushConfigError("approval.approver must be a personnel number."); ap.approver = a.approver.trim(); }
    if (a.approver_field !== undefined) { if (typeof a.approver_field !== "string" || !FIELD_RE.test(a.approver_field)) throw new ItemPushConfigError("approval.approver_field is not an F&O field name."); ap.approver_field = a.approver_field; }
    for (const part of ["bom", "route"] as const) {
      const e = a[part] as Record<string, unknown> | undefined;
      if (e === undefined) continue;
      if (!e || typeof e !== "object" || Array.isArray(e)) throw new ItemPushConfigError(`approval.${part} must be an object.`);
      const x: NonNullable<ItemPushOverride["approval"]>["bom"] = {};
      for (const f of ["entity_set", "id_field", "approved", "active"] as const) {
        if (e[f] === undefined) continue;
        if (typeof e[f] !== "string" || !SET_RE.test(e[f] as string)) throw new ItemPushConfigError(`approval.${part}.${f} is not a valid name.`);
        x[f] = e[f] as string;
      }
      if (e.approved_by !== undefined) { if (typeof e.approved_by !== "string" || (e.approved_by !== "" && !FIELD_RE.test(e.approved_by))) throw new ItemPushConfigError(`approval.${part}.approved_by is not an F&O field name.`); x.approved_by = e.approved_by; }
      if (e.key_fields !== undefined) { if (!Array.isArray(e.key_fields) || e.key_fields.length > 8 || e.key_fields.some((k) => typeof k !== "string" || !FIELD_RE.test(k))) throw new ItemPushConfigError(`approval.${part}.key_fields must be a list of F&O field names.`); x.key_fields = e.key_fields as string[]; }
      ap[part] = x;
    }
    out.approval = ap;
  }
  if (r.requirement_needs !== undefined) { if (!Array.isArray(r.requirement_needs) || r.requirement_needs.some((x) => x !== "table" && x !== "bay")) throw new ItemPushConfigError("requirement_needs may hold table and bay."); out.requirement_needs = r.requirement_needs as ("table" | "bay")[]; }
  if (r.requirement_key_field !== undefined) { if (typeof r.requirement_key_field !== "string" || !FIELD_RE.test(r.requirement_key_field)) throw new ItemPushConfigError("requirement_key_field is not an F&O field name."); out.requirement_key_field = r.requirement_key_field; }
  return out;
}
