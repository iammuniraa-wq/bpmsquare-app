import type { D365Config, D365EntityConfig, D365EntityKey, D365Product, ScopeKind } from "./types";

// Default entity + field maps per Dynamics 365 product. These are the
// out-of-the-box Microsoft entities; a customised environment differs, which
// is why every one of these is only a starting point a tenant admin can
// override on the connector screen (and check with "Preview" against their
// own environment before the first sync).
//
// Pull maps: BPMSquare field -> external field. Two special keys:
//   account_external_id  the external id of the record's customer, used to
//                        link a contact/project to an account already synced
//   (id/key/modified fields are declared separately on the entity)
//
// Push maps (fence_projects): external field -> template over the fence
// project's values: {name} {ref} {summary} {total_length_m} {status}
// {account_external_id}. A field whose template resolves to empty is left
// out, so an @odata.bind to a customer that was never synced is simply not
// sent rather than sent broken.

type Defaults = Partial<Record<D365EntityKey, D365EntityConfig>>;

const FO: Defaults = {
  customers: {
    enabled: true, entity_set: "CustomersV3", id_field: "CustomerAccount", key_field: "CustomerAccount",
    field_map: { name: "OrganizationName", city: "AddressCity", phone: "PrimaryContactPhone", email: "PrimaryContactEmail" },
  },
  vendors: {
    enabled: true, entity_set: "VendorsV2", id_field: "VendorAccountNumber", key_field: "VendorAccountNumber",
    field_map: { name: "VendorOrganizationName", city: "AddressCity", phone: "PrimaryPhoneNumber", email: "PrimaryEmailAddress", address: "FormattedPrimaryAddress", gstin: "TaxExemptNumber" },
  },
  products: {
    enabled: true, entity_set: "ReleasedProductsV2", id_field: "ItemNumber", key_field: "ItemNumber",
    field_map: { name: "SearchName", sku: "ItemNumber", uom: "SalesUnitSymbol", cost_price: "PurchasePrice", category: "ProductGroupId" },
  },
  projects: {
    enabled: false, entity_set: "Projects", id_field: "ProjectID", key_field: "ProjectID",
    field_map: { name: "ProjectName", code: "ProjectID", account_external_id: "CustomerAccount", status: "ProjectStage" },
  },
  contacts: {
    enabled: false, entity_set: "ContactPersons", id_field: "ContactPersonId", key_field: "ContactPersonId",
    field_map: { name: "ContactPersonName", email: "PrimaryEmailAddress", phone: "PrimaryPhoneNumber", account_external_id: "AssociatedPartyNumber" },
  },
  // F&O project creation needs a project contract, group and type that are
  // specific to each implementation -- off until the admin maps them.
  fence_projects: {
    enabled: false, entity_set: "Projects", id_field: "ProjectID",
    field_map: { ProjectName: "{name}", CustomerAccount: "{account_external_id}" },
  },
  // The D365 read-back (erp_insights, read only). The entity set and every field name below are the out-of-the-box names and were not all
  // verified against a live environment: a wrong one is corrected under Mapping (field_map: our column -> the F&O field), never in code, and
  // a field the environment does not have is left out of the read and named in the run's notes.
  production_orders: {
    enabled: false, entity_set: "ProductionOrderHeaders", id_field: "ProductionOrderNumber",
    field_map: {
      order_ref: "ProductionOrderNumber", item_ref: "ItemNumber", item_name: "ProductionOrderName", status: "ProductionOrderStatus", qty: "ScheduledQuantity",
      qty_remaining: "RemainingReportAsFinishedQuantity", due_date: "DeliveryDate", started_at: "StartedDate",
    },
  },
  item_requirements: {
    enabled: false, entity_set: "ProjectSalesItemRequirements", id_field: "InventTransactionId",
    field_map: {
      project_ref: "ProjectId", item_ref: "ItemId", line_ref: "InventTransactionId", qty: "QuantityOrdered", requested_date: "ReceiptDateRequested",
      shipping_date: "ShippingDateRequested", status: "SalesStatus", production_order_ref: "ReferenceNumber", reference_type: "ReferenceType",
    },
  },
  // "Visualize production orders" (production_visualize). Field names probed on PCBS UAT 2026-12-07. Operations are read for the open orders
  // already in erp_production_orders only. The route job's resource is a bed (a machine such as "P201") or a work centre ("PC Form").
  production_operations: {
    enabled: false, entity_set: "ProductionOrderRouteJobs", id_field: "ProductionOrderNumber",
    field_map: {
      order_ref: "ProductionOrderNumber", operation_no: "OperationNumber", operation_id: "JobId", operation_name: "RouteJobType",
      resource_ref: "OperationsResourceId", hours: "CalculatedJobDurationHours", status: "JobStatus",
    },
  },
  // There is no standard per-order BOM entity in F&O. This reads the master BOM lines (BillOfMaterialsLinesV3). BOMId (e.g. "PCBS-000040") is NOT
  // the item number, so the lines are not yet linked to an order's item: the BOM tab says "not linked yet" until the item-to-BOM link is verified.
  production_bom: {
    enabled: false, entity_set: "BillOfMaterialsLinesV3", id_field: "BOMId",
    field_map: {
      order_ref: "BOMId", line_no: "LineNumber", item_ref: "ItemNumber", qty: "Quantity", unit: "ProductUnitSymbol",
    },
  },
  production_resources: {
    enabled: false, entity_set: "OperationsResources", id_field: "ResourceId",
    field_map: { resource_ref: "ResourceId", name: "ResourceName", type: "OperationsResourceType", resource_group: "RouteGroupId" },
  },
};

const DATAVERSE: Defaults = {
  customers: {
    enabled: true, entity_set: "accounts", id_field: "accountid", key_field: "accountnumber", modified_field: "modifiedon",
    field_map: { name: "name", city: "address1_city", phone: "telephone1", email: "emailaddress1" },
  },
  contacts: {
    enabled: true, entity_set: "contacts", id_field: "contactid", modified_field: "modifiedon",
    field_map: { name: "fullname", email: "emailaddress1", phone: "telephone1", account_external_id: "_parentcustomerid_value" },
  },
  // Dataverse has no vendor table out of the box: vendors are accounts
  // typed Vendor (11) or Supplier (10).
  vendors: {
    enabled: false, entity_set: "accounts", id_field: "accountid", key_field: "accountnumber", modified_field: "modifiedon",
    filter: "customertypecode eq 10 or customertypecode eq 11",
    field_map: { name: "name", city: "address1_city", phone: "telephone1", email: "emailaddress1" },
  },
  products: {
    enabled: true, entity_set: "products", id_field: "productid", key_field: "productnumber", modified_field: "modifiedon",
    field_map: { name: "name", sku: "productnumber", list_price: "price" },
  },
  projects: {
    enabled: false, entity_set: "msdyn_projects", id_field: "msdyn_projectid", modified_field: "modifiedon",
    field_map: { name: "msdyn_subject", account_external_id: "_msdyn_customer_value" },
  },
  // Orders are read whole, never through a field map: the header, the lines (order_details) and the invoices have fixed
  // shapes (orderMap.ts). Off until the workspace switches it on under Integration middleware > Links.
  sales_orders: {
    enabled: false, entity_set: "salesorders", id_field: "salesorderid", key_field: "ordernumber", modified_field: "modifiedon",
    field_map: {},
  },
  fence_projects: {
    enabled: false, entity_set: "msdyn_projects", id_field: "msdyn_projectid",
    field_map: {
      msdyn_subject: "{name}",
      msdyn_description: "{ref} · {summary}",
      "msdyn_customer_account@odata.bind": "/accounts({account_external_id})",
    },
  },
};

const BC: Defaults = {
  customers: {
    enabled: true, entity_set: "customers", id_field: "id", key_field: "number", modified_field: "lastModifiedDateTime",
    field_map: { name: "displayName", city: "city", phone: "phoneNumber", email: "email" },
  },
  vendors: {
    enabled: true, entity_set: "vendors", id_field: "id", key_field: "number", modified_field: "lastModifiedDateTime",
    field_map: { name: "displayName", city: "city", phone: "phoneNumber", email: "email" },
  },
  products: {
    enabled: true, entity_set: "items", id_field: "id", key_field: "number", modified_field: "lastModifiedDateTime",
    field_map: { name: "displayName", sku: "number", uom: "baseUnitOfMeasureCode", list_price: "unitPrice" },
  },
  projects: {
    enabled: false, entity_set: "projects", id_field: "id", key_field: "number", modified_field: "lastModifiedDateTime",
    field_map: { name: "displayName", code: "number" },
  },
  contacts: {
    enabled: false, entity_set: "contacts", id_field: "id", key_field: "number", modified_field: "lastModifiedDateTime",
    field_map: { name: "displayName", email: "email", phone: "phoneNumber" },
  },
  fence_projects: {
    enabled: false, entity_set: "projects", id_field: "id",
    field_map: { displayName: "{name}" },
  },
};

export const D365_DEFAULTS: Record<D365Product, Defaults> = { fo: FO, dataverse: DATAVERSE, bc: BC };

// ── Scope presets ───────────────────────────────────────────────────────────
// The attributes the Resync "Scope" panel lists first for each product and entity. They are only a
// starting list: one that the connected system does not have is not offered, and every other attribute
// of the system sits behind "More attributes". `kind` is used only while the system's own field list
// cannot be read; otherwise the system decides.

export type ScopeCommon = { name: string; label: string; kind: ScopeKind };
type CommonSet = { own: ScopeCommon[]; /** Dataverse contacts: attributes of the contact's customer. */ customer?: ScopeCommon[] };

const c = (name: string, label: string, kind: ScopeKind): ScopeCommon => ({ name, label, kind });

const DV_CUSTOMER = [
  c("accountclassificationcode", "Classification", "option"), c("customertypecode", "Relationship type", "option"), c("territoryid", "Territory", "lookup"),
  c("address1_country", "Country", "text"), c("industrycode", "Industry", "option"), c("ownerid", "Owner", "lookup"), c("statecode", "Status", "option"),
];

export const D365_SCOPE_COMMON: Record<D365Product, Partial<Record<D365EntityKey, CommonSet>>> = {
  dataverse: {
    customers: { own: DV_CUSTOMER },
    vendors: { own: [c("customertypecode", "Relationship type", "option"), c("address1_country", "Country", "text"), c("ownerid", "Owner", "lookup"), c("statecode", "Status", "option")] },
    contacts: {
      own: [c("statecode", "Status", "option"), c("address1_country", "Country", "text"), c("ownerid", "Owner", "lookup"), c("jobtitle", "Job title", "text")],
      customer: [c("accountclassificationcode", "Classification", "option"), c("territoryid", "Territory", "lookup"), c("address1_country", "Country", "text"), c("industrycode", "Industry", "option")],
    },
    products: { own: [c("subjectid", "Category", "lookup"), c("producttypecode", "Product type", "option"), c("statecode", "Status", "option")] },
    projects: { own: [c("msdyn_projecttype", "Project type", "option"), c("statecode", "Status", "option"), c("statuscode", "Status reason", "option"), c("msdyn_contractorganizationalunitid", "Company", "lookup"), c("ownerid", "Owner", "lookup")] },
  },
  fo: {
    customers: { own: [c("CustomerGroupId", "Customer group", "text"), c("SalesDistrictId", "Sales district", "text"), c("AddressCountryRegionId", "Country", "text"), c("PartyType", "Type", "option")] },
    vendors: { own: [c("VendorGroupId", "Vendor group", "text"), c("AddressCountryRegionId", "Country", "text"), c("PartyType", "Type", "option")] },
    products: { own: [c("ProductType", "Product type", "option"), c("ProductSubType", "Subtype", "option"), c("ItemModelGroupId", "Item model group", "text")] },
    projects: { own: [c("ProjectGroupId", "Project group", "text"), c("ProjectType", "Project type", "option"), c("ProjectStage", "Status", "option")] },
  },
  bc: {
    customers: { own: [c("country", "Country", "text"), c("type", "Type", "option"), c("blocked", "Blocked", "option"), c("currencyCode", "Currency", "text"), c("city", "City", "text")] },
    vendors: { own: [c("country", "Country", "text"), c("blocked", "Blocked", "option"), c("currencyCode", "Currency", "text"), c("city", "City", "text")] },
    products: { own: [c("type", "Type", "option"), c("itemCategoryCode", "Category", "text"), c("blocked", "Blocked", "boolean")] },
    contacts: { own: [c("type", "Type", "option"), c("city", "City", "text")] },
    projects: { own: [c("status", "Status", "option"), c("blocked", "Blocked", "option")] },
  },
};

/** The entity config in force: the tenant's override where set, else the
 *  product default. Field maps are replaced whole, never merged key by key
 *  -- a removed mapping must stay removed. */
export function entityConfig(cfg: Pick<D365Config, "product" | "entities">, key: D365EntityKey): D365EntityConfig | null {
  const def = D365_DEFAULTS[cfg.product]?.[key];
  const own = upgradeLegacyDefaults(cfg.product, key, cfg.entities?.[key], def);
  if (!own && !def) return null;
  return { ...(def ?? { enabled: false, entity_set: "", id_field: "id", field_map: {} }), ...(own ?? {}) } as D365EntityConfig;
}

/** What the read-back entities defaulted to before they were checked against a live F&O (2026-12-07): per column, the old field name. */
const LEGACY_READBACK: Partial<Record<D365EntityKey, { id_field?: string; modified_field?: string; fields: Record<string, string> }>> = {
  // Projects gained `status <- ProjectStage` (2026-12-07): a stored map that is still the untouched default picks it up.
  projects: { fields: {} },
  // Vendors gained address and VAT number (2026-12-22, printed on the purchase order): an untouched stored map picks them up.
  vendors: { fields: {} },
  production_orders: {
    modified_field: "ModifiedDateTime",
    // due_date moved to DeliveryDate 2026-12-07: "late" means past the delivery date D365 shows on its production order list.
    fields: { status: "ProductionStatus", qty_remaining: "RemainingScheduledQuantity", started_at: "ScheduledStartDate", due_date: "ScheduledEndDate" },
  },
  item_requirements: { id_field: "ItemId", fields: { line_ref: "ReferenceId" } },
  // Guessed names of the first Visualize draft, replaced by the names probed on UAT 2026-12-07.
  production_operations: { fields: { operation_id: "OperationId", operation_name: "OperationName", resource_ref: "ResourceId", resource_group: "ResourceGroupId", hours: "ProcessTimeHours", status: "OperationStatus" } },
  production_bom: { fields: { unit: "UnitSymbol", item_name: "ProductName" } },
  production_resources: { fields: { name: "Name", type: "ResourceType", resource_group: "ResourceGroupId" } },
};

/**
 * A stored entity config is a copy of the catalog defaults taken when the Links switch was turned on, so it keeps old default field names after the
 * catalog is corrected. A stored value equal to an OLD default is a default nobody chose: it becomes the new default. A value a person mapped to
 * anything else is left alone, and so is a column they removed (only when the whole stored map is still the old default are the new columns added).
 */
export function upgradeLegacyDefaults(product: D365Product, key: D365EntityKey, own: Partial<D365EntityConfig> | undefined, def: D365EntityConfig | undefined): Partial<D365EntityConfig> | undefined {
  const legacy = LEGACY_READBACK[key];
  if (!own || !legacy || !def || product !== "fo") return own;
  const out: Partial<D365EntityConfig> = { ...own };
  if (legacy.id_field && own.id_field === legacy.id_field) out.id_field = def.id_field;
  if (legacy.modified_field && own.modified_field === legacy.modified_field) delete out.modified_field;
  if (own.field_map) {
    const map: Record<string, string> = { ...own.field_map };
    let untouched = true;
    for (const [col, value] of Object.entries(own.field_map)) {
      if (legacy.fields[col] === value) map[col] = def.field_map[col] ?? value;
      else if (def.field_map[col] !== value) untouched = false;
    }
    if (untouched) for (const [col, value] of Object.entries(def.field_map)) if (!(col in map)) map[col] = value;
    out.field_map = map;
  }
  return out;
}

/** The OAuth resource ("audience") a token must be issued for. */
export function resourceFor(cfg: Pick<D365Config, "product" | "environment_url">): string {
  if (cfg.product === "bc") return "https://api.businesscentral.dynamics.com";
  return new URL(cfg.environment_url).origin;
}

/** The base URL every entity path is appended to. */
export function apiBase(cfg: Pick<D365Config, "product" | "environment_url" | "directory_id" | "company" | "auth_mode">): string {
  const env = cfg.environment_url.trim().replace(/\/+$/, "");
  if (cfg.product === "fo") return `${new URL(env).origin}/data`;
  if (cfg.product === "dataverse") return `${new URL(env).origin}/api/data/v9.2`;
  // Business Central: online is addressed by directory + environment name,
  // on-premises by its own API base URL (basic auth only applies there).
  const company = cfg.company ? `/companies(${cfg.company})` : "";
  if (/^https:\/\//i.test(env)) return `${env}${company}`;
  return `https://api.businesscentral.dynamics.com/v2.0/${encodeURIComponent(cfg.directory_id ?? "")}/${encodeURIComponent(env)}/api/v2.0${company}`;
}

/** Hosts an ONLINE environment may live on. A tenant-typed URL is fetched by
 *  our server, so an online product is held to Microsoft's own domains; only
 *  BC on-premises (basic auth) may point at the customer's own host, and that
 *  still passes the private-network guard. */
export function allowedHost(cfg: Pick<D365Config, "product" | "auth_mode">, host: string): boolean {
  const h = host.toLowerCase();
  if (cfg.product === "bc" && cfg.auth_mode === "basic") return true;
  if (cfg.product === "bc") return h === "api.businesscentral.dynamics.com";
  // Commercial cloud only: tokens come from login.microsoftonline.com, which
  // can't issue for a sovereign-cloud resource (see sovereignHost).
  return h.endsWith(".dynamics.com");
}

/** A US Government / China (21Vianet) Dynamics host. Those clouds sign in at
 *  their own authority (login.microsoftonline.us / login.chinacloudapi.cn),
 *  which this connector doesn't support yet -- say so instead of failing
 *  with an opaque sign-in error. */
export function sovereignHost(host: string): boolean {
  const h = host.toLowerCase();
  return h.endsWith(".dynamics.cn") || h.endsWith(".microsoftdynamics.us") || h.endsWith(".dynamics365.us") || h.endsWith(".appsplatform.us") || h.endsWith(".microsoftdynamics.de");
}

// ── Integration middleware presets ──────────────────────────────────────────
// What an awarded or rejected Standard Quote becomes in each product, so a
// quote goes out with no mapping done (docs/design/integration-middleware.md,
// "Works with zero mapping"). A tenant's own map in config.outbound replaces
// the matching preset whole.
//
// Dataverse: a Quote. The header map is external field -> template; the
// customer, price list and currency binds are ALWAYS added by the builder (a
// Dataverse quote is refused without them), so a custom map cannot lose them.
// Lines are write-in lines (no catalogue product): productdescription +
// isproductoverridden + quantity + priceperunit, and NEVER a uomid (Dataverse
// refuses a write-in line that carries one -- verified live 2026-10-21).
//
// F&O and Business Central: a Project, created through the same entity and
// map the older fence-project push uses.

export type OutboundPreset = {
  quote: { field_map: Record<string, string> };
  quote_line: { field_map: Record<string, string> };
  /** Dataverse: a sales order is created like a quote (verified live 2026-10-21). F&O and Business
   *  Central: preset-only, the entity set stays empty until the tenant sets it under Mapping. */
  sales_order: { entity_set: string; id_field: string; field_map: Record<string, string> };
  sales_order_line: { field_map: Record<string, string> };
  project: { entity_set: string; id_field: string; field_map: Record<string, string> };
};

export const D365_OUTBOUND_PRESETS: Record<D365Product, OutboundPreset> = {
  dataverse: {
    quote: { field_map: { name: "{name}", description: "{description}" } },
    quote_line: { field_map: { productdescription: "{description}", quantity: "{qty}", priceperunit: "{net_rate}", isproductoverridden: "true" } },
    sales_order: { entity_set: "salesorders", id_field: "salesorderid", field_map: { name: "{name}", description: "{description}" } },
    sales_order_line: { field_map: { productdescription: "{description}", quantity: "{qty}", priceperunit: "{net_rate}", isproductoverridden: "true" } },
    project: { entity_set: "", id_field: "", field_map: {} },
  },
  fo: {
    quote: { field_map: {} },
    quote_line: { field_map: {} },
    sales_order: { entity_set: "", id_field: "", field_map: { CustomerAccount: "{account_external_id}", CustomerReference: "{name}" } },
    sales_order_line: { field_map: {} },
    project: { entity_set: "Projects", id_field: "ProjectID", field_map: { ProjectName: "{name}", CustomerAccount: "{account_external_id}" } },
  },
  bc: {
    quote: { field_map: {} },
    quote_line: { field_map: {} },
    sales_order: { entity_set: "", id_field: "", field_map: { externalDocumentNumber: "{ref}" } },
    sales_order_line: { field_map: {} },
    project: { entity_set: "projects", id_field: "id", field_map: { displayName: "{name}" } },
  },
};

/** The outbound maps in force: the tenant's own where set, else the preset. */
export function outboundConfig(cfg: Pick<D365Config, "product" | "outbound"> & { orders?: D365Config["orders"] }): OutboundPreset & { custom: { quote: boolean; quote_line: boolean; project: boolean; sales_order: boolean; sales_order_line: boolean } } {
  const preset = D365_OUTBOUND_PRESETS[cfg.product];
  const own = cfg.outbound ?? {};
  const q = own.quote?.field_map;
  const l = own.quote_line?.field_map;
  const p = own.project;
  const so = cfg.orders?.sales_order;
  const sol = cfg.orders?.sales_order_line?.field_map;
  const hasQ = !!q && Object.keys(q).length > 0;
  const hasL = !!l && Object.keys(l).length > 0;
  const hasP = !!p && (Object.keys(p.field_map ?? {}).length > 0 || !!p.entity_set);
  const hasSo = !!so && (Object.keys(so.field_map ?? {}).length > 0 || !!so.entity_set);
  const hasSol = !!sol && Object.keys(sol).length > 0;
  return {
    quote: { field_map: hasQ ? q! : preset.quote.field_map },
    quote_line: { field_map: hasL ? l! : preset.quote_line.field_map },
    sales_order: {
      entity_set: so?.entity_set || preset.sales_order.entity_set,
      id_field: so?.id_field || preset.sales_order.id_field,
      field_map: so?.field_map && Object.keys(so.field_map).length > 0 ? so.field_map : preset.sales_order.field_map,
    },
    sales_order_line: { field_map: hasSol ? sol! : preset.sales_order_line.field_map },
    project: {
      entity_set: p?.entity_set || preset.project.entity_set,
      id_field: p?.id_field || preset.project.id_field,
      field_map: p?.field_map && Object.keys(p.field_map).length > 0 ? p.field_map : preset.project.field_map,
    },
    custom: { quote: hasQ, quote_line: hasL, project: hasP, sales_order: hasSo, sales_order_line: hasSol },
  };
}
