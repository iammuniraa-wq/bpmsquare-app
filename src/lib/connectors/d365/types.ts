// Dynamics 365 connector -- shared, client-safe shapes (no server imports).
//
// One connector for the three Dynamics 365 products a customer actually
// runs, because they speak three different APIs:
//   fo         Finance & Operations / Supply Chain   OData at <env>/data/
//   dataverse  Sales, Customer Service, Field Service,
//              Project Operations (the CE family)     Web API at <env>/api/data/v9.2/
//   bc         Business Central                        API v2.0 (online or on-prem)
//
// Login types (owner request: "oauth or basic or certificate"):
//   client_secret   OAuth 2.0 client credentials with an app secret (Entra ID)
//   certificate     OAuth 2.0 client credentials with a certificate -- a signed
//                   client assertion; the private key never leaves our server
//   authorization_code  OAuth 2.0 with a person signing in (delegated); we keep
//                   the refresh token
//   basic           username + password / web service access key -- Business
//                   Central on-premises only (Microsoft retired basic auth for
//                   every Dynamics 365 online API)

import type { ItemPushOverride } from "./itemPush/types";

export const D365_PRODUCTS = ["fo", "dataverse", "bc"] as const;
export type D365Product = (typeof D365_PRODUCTS)[number];

export const D365_PRODUCT_LABEL: Record<D365Product, string> = {
  fo: "Finance & Operations / Supply Chain",
  dataverse: "Sales / Customer Service / Field Service / Project Operations (Dataverse)",
  bc: "Business Central",
};

export const D365_AUTH_MODES = ["client_secret", "certificate", "authorization_code", "basic"] as const;
export type D365AuthMode = (typeof D365_AUTH_MODES)[number];

export const D365_AUTH_LABEL: Record<D365AuthMode, string> = {
  client_secret: "OAuth 2.0 — app registration + client secret",
  certificate: "OAuth 2.0 — app registration + certificate",
  authorization_code: "OAuth 2.0 — sign in as a user",
  basic: "Basic — username + password / web service key (Business Central on-premises)",
};

/** Which login types each product accepts. */
export const D365_AUTH_FOR_PRODUCT: Record<D365Product, D365AuthMode[]> = {
  fo: ["client_secret", "certificate", "authorization_code"],
  dataverse: ["client_secret", "certificate", "authorization_code"],
  bc: ["client_secret", "certificate", "authorization_code", "basic"],
};

/** The BPMSquare objects a pull can fill, and the one a push can send. */
export const D365_ENTITY_KEYS = ["customers", "contacts", "vendors", "products", "projects", "fence_projects", "sales_orders", "production_orders", "item_requirements", "production_operations", "production_bom", "production_resources"] as const;
export type D365EntityKey = (typeof D365_ENTITY_KEYS)[number];

export const D365_ENTITY_LABEL: Record<D365EntityKey, string> = {
  customers: "Customers → Accounts",
  contacts: "Contacts → Contacts",
  vendors: "Vendors → Suppliers",
  products: "Products / items → Products",
  projects: "Projects → Projects",
  fence_projects: "Fence projects → Projects (push)",
  sales_orders: "Sales orders → Sales orders",
  production_orders: "Production orders → D365 read-back",
  item_requirements: "Item requirements → D365 read-back",
  production_operations: "Production route operations → D365 read-back",
  production_bom: "Item BOM lines (open production orders) → D365 read-back",
  production_resources: "Resources (beds) → D365 read-back",
};

/** Entities that are read back for display only (Finance & Operations): they fill the erp_* read-back tables, never an object people edit. */
export const D365_READBACK_KEYS = ["production_orders", "item_requirements", "production_operations", "production_bom", "production_resources"] as const;
export type D365ReadbackKey = (typeof D365_READBACK_KEYS)[number];
/** The three read-backs of "Visualize production orders" (feature production_visualize): they have their own reader (productionVisualize/read.ts). */
export const D365_VISUALIZE_KEYS = ["production_operations", "production_bom", "production_resources"] as const;
export type D365VisualizeKey = (typeof D365_VISUALIZE_KEYS)[number];
export const isVisualizeKey = (k: string): k is D365VisualizeKey => (D365_VISUALIZE_KEYS as readonly string[]).includes(k);
/** The two read-backs of D365 insights proper (their own reader, erpInsights/readback.ts). */
export type D365InsightsKey = Exclude<D365ReadbackKey, D365VisualizeKey>;
export const isReadbackKey = (k: string): k is D365ReadbackKey => (D365_READBACK_KEYS as readonly string[]).includes(k);
/** The entities whose pull goes through a field map into a BPMSquare object (not an order reader, not the push, not the read-back). */
export type D365MappedKey = Exclude<D365EntityKey, "fence_projects" | "sales_orders" | D365ReadbackKey>;

export const D365_ENTITY_TARGET: Record<D365EntityKey, { table: string; direction: "pull" | "push"; feature: string }> = {
  customers: { table: "accounts", direction: "pull", feature: "accounts" },
  contacts: { table: "contacts", direction: "pull", feature: "contacts" },
  vendors: { table: "suppliers", direction: "pull", feature: "suppliers" },
  products: { table: "products", direction: "pull", feature: "products" },
  projects: { table: "wfm_projects", direction: "pull", feature: "wfm_projects" },
  fence_projects: { table: "fence_projects", direction: "push", feature: "fence_projects" },
  sales_orders: { table: "sales_orders", direction: "pull", feature: "sales_orders" },
  production_orders: { table: "erp_production_orders", direction: "pull", feature: "erp_insights" },
  item_requirements: { table: "erp_item_requirements", direction: "pull", feature: "erp_insights" },
  production_operations: { table: "erp_production_operations", direction: "pull", feature: "production_visualize" },
  production_bom: { table: "erp_production_bom_lines", direction: "pull", feature: "production_visualize" },
  production_resources: { table: "erp_production_resources", direction: "pull", feature: "production_visualize" },
};

/**
 * Where a pull of an entity lands. The Projects pull follows the workspace's modules, never its name: workforce projects when it has that module, else
 * contract projects (matched by their ERP id), else the default (and the run says the module is not enabled).
 */
export function d365TargetFor(key: D365EntityKey, features: Partial<Record<string, boolean | undefined>> | null | undefined): { table: string; direction: "pull" | "push"; feature: string } {
  if (key === "projects" && features?.wfm_projects !== true && features?.contract_projects === true) return { table: "contract_projects", direction: "pull", feature: "contract_projects" };
  return D365_ENTITY_TARGET[key];
}

/** What an attribute of the connected system is filtered as. */
export type ScopeKind = "option" | "lookup" | "text" | "number" | "boolean";

/**
 * One condition of a scope: the attribute (a field of the record in the connected system) is any of `values`.
 * `values` are the system's own codes (option-set number, record id, text, number, true/false); `labels` and
 * `attribute_label` are for display only.
 */
export type ScopeCondition = {
  attribute: string;
  kind: ScopeKind;
  values: string[];
  labels?: string[];
  attribute_label?: string;
  /** Finance & Operations: the enum type an option value belongs to. */
  enum_type?: string;
  /** "customer": the attribute belongs to the record's customer (Dataverse contacts). */
  via?: "customer";
};

/** Which records of an entity every pull reads. Conditions are AND'd; the values inside one are OR'd. */
export type EntityScope = {
  conditions: ScopeCondition[];
  /** The scope changed after a run had moved the incremental position: a Full resync brings in the rest. */
  needs_full?: boolean;
};

/**
 * How one entity is read or written. `field_map` maps a BPMSquare field to
 * the external field holding it (pull), or an external field to a template
 * of BPMSquare values (push, e.g. "{name}"). Tenants override the defaults
 * in src/lib/connectors/d365/catalog.ts per environment, because a
 * customised Dynamics environment renames and extends entities.
 */
export type D365EntityConfig = {
  enabled: boolean;
  entity_set: string;
  id_field: string;
  key_field?: string;
  modified_field?: string;
  filter?: string;
  field_map: Record<string, string>;
  /** Automatic sync for this entity (middleware page). Absent = the
   *  connector-wide `schedule`. */
  schedule?: "off" | "hourly" | "daily";
  /** Pull only: which records every run reads (Resync tab). Absent or empty = all. */
  scope?: EntityScope;
};

/**
 * What the integration middleware sends when a Standard Quote is awarded or
 * rejected. Every part is optional: each product ships a preset in
 * catalog.ts (D365_OUTBOUND_PRESETS) and a quote goes out with no mapping at
 * all. A map here replaces the preset's map whole.
 */
export type D365OutboundConfig = {
  /** Dataverse quote header: external field -> template over the quote. */
  quote?: { field_map?: Record<string, string> };
  /** Dataverse write-in line: external field -> template over the line. */
  quote_line?: { field_map?: Record<string, string> };
  /** Finance & Operations / Business Central project. */
  project?: {
    entity_set?: string; id_field?: string; field_map?: Record<string, string>;
    /** Where an estimate's WBS tasks and bill of materials go, once the project exists.
     *  `link_field` is the field on each row that receives the project's id. */
    tasks?: { entity_set: string; link_field?: string };
    bom?: { entity_set: string; link_field?: string };
  };
};

/**
 * What a Sales Order becomes. Kept beside `outbound` rather than in it so the older screens that edit
 * `outbound` as a whole never touch it. Dataverse: header map (same placeholders as a quote) and a
 * write-in line map. Finance & Operations / Business Central: the entity set, id field and map of a
 * sales order (preset-only and not verified live: it stays unavailable until the entity set is set
 * under Mapping).
 */
export type D365OrderConfig = {
  sales_order?: { entity_set?: string; id_field?: string; field_map?: Record<string, string> };
  sales_order_line?: { field_map?: Record<string, string> };
};

export type D365Config = {
  product: D365Product;
  auth_mode: D365AuthMode;
  /** https://contoso.operations.dynamics.com | https://contoso.crm4.dynamics.com |
   *  BC online: environment name (e.g. "Production") | BC on-prem: API base URL */
  environment_url: string;
  /** Entra ID directory (tenant) id or domain -- every OAuth mode. */
  directory_id?: string;
  client_id?: string;
  /** F&O legal entity (dataAreaId) or BC company id. */
  company?: string;
  username?: string;
  schedule: "off" | "hourly" | "daily";
  entities: Partial<Record<D365EntityKey, D365EntityConfig>>;
  /** Day the client secret expires (YYYY-MM-DD); the middleware page warns 30 days before. */
  secret_expires_on?: string;
  /** Dataverse only: the price list and currency a quote must carry (chosen from the pick-lists, never typed). */
  price_list_id?: string;
  currency_id?: string;
  outbound?: D365OutboundConfig;
  orders?: D365OrderConfig;
  /** Finance & Operations: how items, bills of materials and routes are pushed (itemPush/). Layered over a generic default and a tenant extension default. */
  item_push?: ItemPushOverride;
  /** Finance & Operations read-back (erp_insights): what counts as finished or started, an optional filter for open orders,
   *  how many rows to keep. Absent = the defaults in src/lib/erpInsights/config.ts. */
  insights?: {
    finished_statuses?: string[];
    started_statuses?: string[];
    /** OData text selecting the open production orders whatever the project (e.g. a status test). Sent to the customer's own F&O. */
    open_filter?: string;
    /** An item number starts with the project id plus this (default "-"): how an order is tied to a project when F&O has no project field. */
    item_separator?: string;
    max_rows?: number;
    /** Finished orders are kept for this many months (default 12). */
    finished_months?: number;
  };
};

export type D365PublicState = {
  config: D365Config | null;
  /** Which secrets are stored -- never their values. */
  secrets: { client_secret: boolean; certificate: boolean; private_key: boolean; password: boolean; refresh_token: boolean };
  status: "connected" | "error" | "not_connected";
  last_error: string | null;
};

export const DATE_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
