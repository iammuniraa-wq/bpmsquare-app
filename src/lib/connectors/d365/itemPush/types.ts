// Items, bills of materials and routes pushed to Finance & Operations. Client-safe shapes (no server imports).
// What goes where is DATA: the entity set and the field map of every F&O record this push writes, held in
// the connection's config (`item_push`) over a generic F&O default and, for one tenant, an extension default
// (src/extensions/<slug>). Nothing about a tenant's item groups, sites or units is in this code.

export const ITEM_PUSH_ENTITY_KEYS = [
  "item", "item_update", "bom_header", "bom_version", "bom_line", "route_header", "route_version", "route_operation", "route_properties",
] as const;
export type ItemPushEntityKey = (typeof ITEM_PUSH_ENTITY_KEYS)[number];

/** One F&O entity: its OData set and how its body is built. `field_map` is ERP field -> template ("{item_number}", "Pcs", "{qty}"). */
export type ItemPushEntity = { entity_set: string; field_map: Record<string, string> };

/** What a route operation needs from the operations master, when the product's route list does not say. */
export type RouteOperationDefaults = { resource?: string; route_group?: string; cost_category?: string };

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
  max_items?: number;
};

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

export type StepName = "item" | "item_update" | "bom_header" | "bom_version" | "bom_line" | "route_header" | "route_version" | "route_operation" | "route_properties";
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
  counts: { items_created: number; boms_created: number; routes_created: number; unchanged: number; changed: number; failed: number; skipped: number };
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
