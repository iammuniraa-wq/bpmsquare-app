// Items, bills of materials and routes pushed to Finance & Operations. Client-safe shapes (no server imports).
// What goes where is DATA: the entity set and the field map of every F&O record this push writes, held in
// the connection's config (`item_push`) over a generic F&O default and, for one tenant, an extension default
// (src/extensions/<slug>). Nothing about a tenant's item groups, sites or units is in this code.

export const ITEM_PUSH_ENTITY_KEYS = [
  "item", "item_update", "unit_conversion", "bom_header", "bom_version", "bom_line", "route_header", "route_version", "route_operation", "route_properties", "item_requirement",
] as const;
export type ItemPushEntityKey = (typeof ITEM_PUSH_ENTITY_KEYS)[number];

/** One F&O entity: its OData set and how its body is built. `field_map` is ERP field -> template ("{item_number}", "Pcs", "{qty}"). */
/** `shared`: a table F&O keeps for all companies. It has no dataAreaId, so none is sent and none is filtered on (F&O refuses both). */
export type ItemPushEntity = { entity_set: string; field_map: Record<string, string>; shared?: boolean };

/** What a route operation needs from the operations master, when the product's route list does not say. */
export type RouteOperationDefaults = { resource?: string; route_group?: string; cost_category?: string };

/** The product-specific unit conversions a drawing can propose: one piece in square metres, in cubic metres, in tonnes. */
export const CONVERSION_KINDS = ["area", "volume", "weight"] as const;
export type ConversionKind = (typeof CONVERSION_KINDS)[number];
/** One conversion a workspace may switch on: 1 `from_unit` = factor `to_unit` (units as F&O spells them). Off, or a unit left empty, = never sent. */
export type ConversionSetting = { enabled: boolean; from_unit: string; to_unit: string };

/** The process time of a route when the drawing gives none, on one operation: `hours_per_m3` times the element volume, or `hours_per_m2` times
 *  its area (exactly one of the two). `categories` (ERP item groups) and `type_codes` (the element type read from the item number) narrow a
 *  rule to those items; a rule with neither applies to every item. */
export type RouteRule = { operation_id: string; hours_per_m3?: number; hours_per_m2?: number; categories?: string[]; type_codes?: string[] };

/** How a BOM or route version reports and takes approval in F&O. Field names are data: a wrong one is corrected in the settings, never in code. */
export type ApprovalEntity = {
  entity_set: string;
  /** The field that names the BOM or route this version belongs to. */
  id_field: string;
  /** Fields that, with dataAreaId, identify one version row for a PATCH (read from the row). */
  key_fields: string[];
  approved: string;
  active: string;
  /** The field holding the approver; empty = not read. */
  approved_by: string;
};
export type ApprovalConfig = {
  /** The F&O personnel number the integration may approve as. Empty = the CRM never approves; a person does it in F&O. */
  approver: string;
  /** The field the personnel number is written to. */
  approver_field: string;
  bom: ApprovalEntity;
  route: ApprovalEntity;
};

export type ItemPushConfig = {
  entities: Record<ItemPushEntityKey, ItemPushEntity>;
  /** ERP fields a body must carry, per entity. A missing one is a blocker named in Check, not a failed request. */
  required: Partial<Record<ItemPushEntityKey, string[]>>;
  /** Push routes as well (a product's `custom_data.fo_route` list). Off until the drawing build writes that list. */
  routes: boolean;
  /** Put this in front of every item number sent. Undefined = "ZZ-" on a sandbox environment, nothing elsewhere; "" = nothing. */
  test_prefix?: string;
  /** Per operation id, with "*" for any operation not listed. */
  route_defaults: Record<string, RouteOperationDefaults>;
  /** Where a route's process time comes from when the product has no route list. Absent = no route without a list. */
  route_rule?: RouteRule;
  /** Rules by kind of item, tried in order before `route_rule`; the first that applies gives the route. */
  route_rules?: RouteRule[];
  /** A regular expression with one group: the element type code inside an item number (P26/29-C20M-MO-IPL-1001 gives IPL). */
  type_code_pattern?: string;
  /** Per kind: sent to F&O as a product-specific unit conversion only when switched on. */
  conversions: Record<ConversionKind, ConversionSetting>;
  approval: ApprovalConfig;
  /** The field of the item requirement row F&O answers with (its reference), kept so the row can be found again. */
  requirement_key_field: string;
  /** Line fields the company's F&O insists on for an item requirement. While the field map cannot carry one of them, sending is held with the reason. */
  requirement_needs: ("table" | "bay")[];
  /** Most items one send may carry. */
  max_items: number;
};

/** What a connection or an extension may set: entity maps are merged key by key for an extension default and replaced whole for a saved one. */
export type ItemPushOverride = {
  entities?: Partial<Record<ItemPushEntityKey, Partial<ItemPushEntity>>>;
  required?: Partial<Record<ItemPushEntityKey, string[]>>;
  routes?: boolean;
  test_prefix?: string;
  route_defaults?: Record<string, RouteOperationDefaults>;
  route_rule?: RouteRule;
  route_rules?: RouteRule[];
  type_code_pattern?: string;
  conversions?: Partial<Record<ConversionKind, Partial<ConversionSetting>>>;
  approval?: { approver?: string; approver_field?: string; bom?: Partial<ApprovalEntity>; route?: Partial<ApprovalEntity> };
  requirement_key_field?: string;
  requirement_needs?: ("table" | "bay")[];
  max_items?: number;
};

/** One conversion of a product, as the drawing build leaves it in `products.custom_data.fo_conversions`: 1 piece = factor of the kind's unit. */
export type ConversionForPush = { kind: ConversionKind; factor: number };

export type ProductForPush = {
  id: string;
  name: string;
  sku: string | null;
  category: string | null;
  uom: string | null;
  description: string | null;
  custom_data: Record<string, unknown> | null;
};

export type BomLineForPush = { component_id: string; component_sku: string | null; component_uom: string | null; qty: number; uom: string | null; scrap_pct: number; sort_order: number };

/** One operation of a product's route, as the drawing build leaves it in `products.custom_data.fo_route`. */
export type RouteOpForPush = { operation_id: string; process_time: number; resource?: string; route_group?: string; cost_category?: string };

export type StepName = "item" | "item_update" | "unit_conversion" | "bom_header" | "bom_version" | "bom_line" | "route_header" | "route_version" | "route_operation" | "route_properties" | "item_requirement";
export type StepStatus = "created" | "exists" | "adopted" | "unchanged" | "changed" | "failed" | "skipped" | "would_create";

export type PushStep = { sku: string; step: StepName; key: string; status: StepStatus; message?: string; http?: number | null };

/** new = not in F&O; exists = in F&O, not sent by us (left as it is); sent = in F&O as we sent it; changed = in F&O, edited here since; partial = an earlier send stopped half way, this one continues. */
export type PartState = "new" | "exists" | "sent" | "changed" | "partial" | "none";

/** One product in a Check, in words a person reads. */
export type CheckRow = {
  product_id: string;
  sku: string;
  item_number: string;
  name: string;
  item: PartState;
  bom: PartState;
  route: PartState;
  /** Stops the send of this product. */
  blockers: string[];
  /** Only when the check was asked for the detail: the BOM lines that would be sent beside the lines F&O holds now. */
  compare?: BomCompare;
  /** Does not stop it. */
  warnings: string[];
  /** The route was left out of this send because something it needs is not set up, e.g. "resource, cost category". The rest of the product is sent. */
  route_setup?: string[];
  /** The unit conversions this send would carry, and whether F&O has each already. */
  conversions?: { kind: ConversionKind; from: string; to: string; factor: number; state: "new" | "exists" | "unknown" }[];
};

/** One BOM line in words: the F&O item number, the quantity per one made, the unit. */
export type BomLineView = { item: string; qty: number; uom: string };
export type BomCompare = { sending: BomLineView[]; in_fo: BomLineView[] | null; fo_bom_id: string | null };

export type CheckResult = {
  ok: boolean;
  headline: string;
  environment: string | null;
  company: string | null;
  prefix: string;
  rows: CheckRow[];
  counts: { products: number; new_items: number; new_boms: number; new_routes: number; ready: number; blocked: number };
  /** Said once, as a plain line: what F&O is left to do (approve and activate). */
  after: string[];
};

export type SendResult = {
  ok: boolean;
  headline: string;
  fix: string | null;
  runId: string | null;
  steps: PushStep[];
  counts: { items_created: number; boms_created: number; routes_created: number; conversions_created: number; unchanged: number; changed: number; failed: number; skipped: number };
  after: string[];
};

/** Which products a check or send covers: a contract project's items, or named products. */
export type ItemPushSelection = {
  project_id?: string;
  product_ids?: string[];
  /** Server callers only. Per product id: the component product ids whose BOM lines may be sent. A product named here sends exactly these lines and no
   *  other, whatever else its stored bill of materials holds. A product not named is unrestricted. */
  bom_allow?: Record<string, string[]>;
  /** Server callers only. The check also reads the BOM lines F&O holds, so the screen can show them beside what would be sent. */
  detail?: boolean;
};
