import type { CoverageItem, EntityField, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, type EntitySpec } from "./kit";

// Products and warehouses on Finance & Operations (docs/design/migration-inventory-fa.md, section 3). No name below was read from a live system: every
// entity, list and key is UNVERIFIED, so none is marked `verified`. The reading job tries each name once; an item whose list does not answer is by hand.
// Units, unit conversions, dimension groups and the category hierarchy are one list for every company in F&O: inside one D365 they are only checked.

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const desc = (name = "Description", label = "Description"): EntityField => t(name, label, { max: 60 });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const SET = "Product and warehouse set-up";

/** An item on this floor: per company unless said, switched by the gate question, recognised in a file by its name. */
const item = (part: string, o: Omit<EntitySpec, "group" | "part" | "on" | "verified">): StepDef =>
  entityStep({
    group: SET, part, scope: "co", on: "scope", ...o,
    signals: o.signals ?? { names: [words(o.label)], headings: o.keys?.[0] ? [o.keys[0].toLowerCase()] : [] },
  });
/** One list for every company: read and compared, never written. */
const global = (o: Omit<EntitySpec, "group" | "part" | "on" | "verified" | "scope" | "write">): StepDef => item("Shared lists", { ...o, scope: "shared", write: "never", tip: "sharedList" });

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Product and warehouse questions", group: SET },

  global({ id: "uom", label: "Units", entity: "UnitOfMeasure", set: "UnitsOfMeasure", keys: ["UnitSymbol"], extra: [desc()] }),
  global({ id: "uomc", label: "Unit conversions", entity: "UnitOfMeasureConversion", set: "UnitOfMeasureConversions", after: ["inv:uom"] }),
  global({ id: "sdg", label: "Storage dimension groups", entity: "ProductStorageDimensionGroup", alt: ["StorageDimensionGroup"], set: "ProductStorageDimensionGroups" }),
  global({ id: "tdg", label: "Tracking dimension groups", entity: "ProductTrackingDimensionGroup", alt: ["TrackingDimensionGroup"], set: "ProductTrackingDimensionGroups" }),
  global({ id: "hier", label: "Category hierarchies", entity: "ProductCategoryHierarchy", set: "ProductCategoryHierarchies" }),
  global({ id: "cat", label: "Product categories", entity: "ProductCategory", set: "ProductCategories", after: ["inv:hier"] }),
  global({ id: "role", label: "Category hierarchy roles", entity: "ProductCategoryHierarchyRole", set: "ProductCategoryHierarchyRoles", after: ["inv:hier"] }),

  item("Sites and warehouses", { id: "site", label: "Sites", entity: "OperationalSite", alt: ["InventOperationalSite"], set: "OperationalSites", keys: ["SiteId"], extra: [desc("SiteName", "Name")] }),
  item("Sites and warehouses", {
    id: "wh", label: "Warehouses", entity: "Warehouse", set: "Warehouses", keys: ["WarehouseId"], after: ["inv:site"],
    refs: [{ field: "OperationalSiteId", item: "inv:site", match: "SiteId" }], extra: [desc("WarehouseName", "Name"), t("OperationalSiteId", "Site")],
  }),
  item("Locations", { id: "lfmt", label: "Location formats", entity: "WarehouseLocationFormat", set: "WarehouseLocationFormats" }),
  item("Locations", { id: "lprof", label: "Location profiles", entity: "WarehouseLocationProfile", set: "WarehouseLocationProfiles", after: ["inv:lfmt"] }),
  item("Locations", { id: "zgrp", label: "Zone groups", entity: "WarehouseZoneGroup", set: "WarehouseZoneGroups" }),
  item("Locations", { id: "zone", label: "Zones", entity: "WarehouseZone", set: "WarehouseZones", after: ["inv:zgrp"] }),
  item("Locations", { id: "aisle", label: "Aisles", entity: "WarehouseAisle", set: "WarehouseAisles", after: ["inv:wh"] }),
  item("Locations", {
    id: "loc", label: "Warehouse locations", entity: "WarehouseLocation", set: "WarehouseLocations", keys: ["WarehouseId", "WarehouseLocationId"],
    after: ["inv:wh", "inv:lprof", "inv:zone", "inv:aisle"], refs: [{ field: "WarehouseId", item: "inv:wh", match: "WarehouseId" }],
    signals: { names: ["(warehouse.?)?locations?"], headings: ["warehouselocationid", "warehouseid"] },
  }),

  item("Item groups", { id: "img", label: "Item model groups", entity: "ItemModelGroup", alt: ["InventItemModelGroup", "InventoryModelGroup"], set: "ItemModelGroups", keys: ["ItemModelGroupId"], extra: [desc("Name", "Name")] }),
  item("Item groups", { id: "ig", label: "Item groups", entity: "ItemGroup", alt: ["InventItemGroup"], set: "ItemGroups", keys: ["ItemGroupId"], extra: [desc("Name", "Name")] }),
  // UNVERIFIED: no list name is known for item group posting, so it stays by hand (tick "igpcheck") until the reading job finds one. The account field is
  // not known either, so no account is checked here yet; D365 refuses an account it does not have.
  item("Item groups", {
    id: "igp", label: "Item group posting (ledger accounts)", entity: "InventoryPosting", alt: ["InventPosting", "ItemGroupPosting"], after: ["inv:ig", "gl:mach"],
    signals: { names: ["item.?group.?posting", "inventory.?posting"], headings: ["itemgroupid", "mainaccount", "ledgeraccount"] },
  }),
  // UNVERIFIED: the field that holds the voucher number sequence of a journal name.
  item("Journals", {
    id: "ijn", label: "Inventory journal names", entity: "InventoryJournalName", set: "InventoryJournalNames", after: ["gl:seq"],
    perCompany: ["VoucherNumberSequenceCode"], refs: [{ field: "VoucherNumberSequenceCode", item: "gl:seq", match: "NumberSequenceCode" }],
  }),
  item("Parameters", {
    id: "par", label: "Inventory and warehouse parameters", entity: "InventoryParameters", alt: ["InventParameters", "InventoryManagementParameters"], set: "InventoryParameters", keys: [], shape: "one",
    after: ["inv:ijn", "inv:img"], signals: { names: ["inventory.?(and.?warehouse.?)?parameters?"], headings: [] },
  }),

  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "dimlink", label: "Sites linked to a financial dimension", detail: "Activate the link between sites and the dimension once per company.", d365: "Inventory management > Setup > Inventory and warehouse management parameters > Inventory dimensions" },
    { id: "addr", label: "Addresses of sites and warehouses", detail: "Addresses live in the global address book.", d365: "Inventory management > Setup > Inventory breakdown > Warehouses > Addresses" },
    { id: "catco", label: "Per-company values on a category", detail: "Item sales tax group and project category of a product category.", d365: "Product information management > Setup > Categories and attributes > Category hierarchies" },
    { id: "wms", label: "Warehouse management processes", detail: "The switch per warehouse, and the reservation hierarchies.", d365: "Inventory management > Setup > Inventory breakdown > Warehouses" },
    { id: "igpcheck", label: "Item group posting", detail: "The ledger accounts of each item group, while D365 gives no list for them.", d365: "Inventory management > Setup > Posting > Posting",
      assist: { read: { set: "ItemGroups", scope: "co" }, check: { kind: "match", on: ["ItemGroupId"] } } },
  ], { on: "scope" }),
];

const IM = "Inventory management > Setup";
const WM = "Warehouse management > Setup";
const PIM = "Product information management > Setup";
const L = cov;
const ifYes = (id: string, label: string, path: string) => L(id, label, path, { state: "ifYes", step: id, question: "scope" });
const hand = (tick: string, label: string, path: string) => L(`hand-${tick}`, label, path, { state: "manual", step: "hand", tick });

const coverage: CoverageItem[] = [
  ifYes("uom", "Units", "Organization administration > Setup > Units > Units"),
  ifYes("uomc", "Unit conversions", "Organization administration > Setup > Units > Unit conversions"),
  ifYes("sdg", "Storage dimension groups", `${PIM} > Dimension and variant groups`),
  ifYes("tdg", "Tracking dimension groups", `${PIM} > Dimension and variant groups`),
  ifYes("hier", "Category hierarchies", `${PIM} > Categories and attributes`),
  ifYes("cat", "Product categories", `${PIM} > Categories and attributes`),
  ifYes("role", "Category hierarchy roles", `${PIM} > Categories and attributes`),
  ifYes("site", "Sites", `${IM} > Inventory breakdown > Sites`),
  ifYes("wh", "Warehouses", `${IM} > Inventory breakdown > Warehouses`),
  ifYes("lfmt", "Location formats", `${WM} > Warehouse > Location formats`),
  ifYes("lprof", "Location profiles", `${WM} > Warehouse > Location profiles`),
  ifYes("zgrp", "Zone groups", `${WM} > Zones`),
  ifYes("zone", "Zones", `${WM} > Zones`),
  ifYes("aisle", "Aisles", `${IM} > Inventory breakdown > Aisles`),
  ifYes("loc", "Warehouse locations", `${IM} > Inventory breakdown > Locations`),
  ifYes("img", "Item model groups", `${IM} > Inventory > Item model groups`),
  ifYes("ig", "Item groups", `${IM} > Inventory > Item groups`),
  ifYes("igp", "Item group posting", `${IM} > Posting > Posting`),
  ifYes("ijn", "Inventory journal names", `${IM} > Journal names > Inventory`),
  ifYes("par", "Inventory and warehouse parameters", `${IM} > Inventory and warehouse management parameters`),
  hand("dimlink", "Sites linked to a financial dimension", `${IM} > Inventory and warehouse management parameters`),
  hand("addr", "Addresses of sites and warehouses", `${IM} > Inventory breakdown`),
  hand("catco", "Per-company values on a category", `${PIM} > Categories and attributes`),
  hand("wms", "Warehouse management processes", `${IM} > Inventory breakdown > Warehouses`),
  L("hand-igpcheck", "Item group posting (check)", `${IM} > Posting > Posting`, { state: "assist", step: "hand", tick: "igpcheck" }),

  L("seq", "Number sequences for inventory", IM, { state: "otherModule", module: "General ledger" }),
  L("taxig", "Item sales tax groups", "Tax > Indirect taxes > Sales tax", { state: "otherModule", module: "General ledger" }),
  L("covg", "Item coverage groups", "Master planning > Setup > Coverage", { state: "notUsed", reason: "Item coverage groups are set up in D365 when needed; they are not part of this copy." }),
  L("costg", "Cost groups", "Cost management > Setup", { state: "notUsed", reason: "Cost groups are set up in D365 when needed; they are not part of this copy." }),
  L("buyg", "Buyer groups", "Procurement and sourcing > Setup", { state: "notUsed", reason: "Buyer groups are set up in D365 when needed; they are not part of this copy." }),
  L("prod", "Released products, product masters and variants", "Product information management > Products", { state: "notUsed", reason: "Products themselves are not part of this set-up copy." }),
  L("onhand", "On-hand stock", "Inventory management > Inquiries and reports", { state: "notUsed", reason: "Stock is not moved; only the set-up under it." }),
  L("prices", "Prices and trade agreements", "Sales and marketing > Trade agreements", { state: "notUsed", reason: "Prices are not part of this set-up copy." }),
  L("bom", "Bills of materials", "Product information management > Bills of materials", { state: "notUsed", reason: "Bills of materials are not part of this set-up copy." }),
  L("qual", "Quality set-up", "Inventory management > Setup > Quality control", { state: "notUsed", reason: "Quality set-up is not part of this copy; it can be set up in D365 when the client asks for it." }),
  L("daily", "Journals, counting and transfers", "Inventory management > Journal entries, Periodic tasks", { state: "dailyWork" }),
];

const COPY = "Copy", LEAVE = "Leave out";
const questions: Question[] = [
  {
    key: "scope", group: "Products and warehouses", label: "Product and warehouse set-up", title: "Copy the product and warehouse set-up?", ask: "always",
    options: [COPY, LEAVE], offWhen: [LEAVE], standard: COPY,
    find: "product categories, sites, warehouses, warehouse locations, item groups, item model groups, units",
    infer: { item: "inv:ig", kind: "any", yes: COPY, no: LEAVE },
  },
  {
    key: "codes", group: "Products and warehouses", label: "Site and warehouse codes", title: "Same site and warehouse codes as the source?", ask: "always", when: { key: "scope", is: COPY },
    options: ["Same codes", "New codes from a file"], standard: "Same codes",
    subs: { "New codes from a file": "Drop the file on Sites, Warehouses and Locations" },
    find: "new site codes, new warehouse codes, warehouse naming per company",
  },
];

export const INV_MODULE: ModuleDef = {
  id: "inv", label: "Products and warehouses", frd: "", find: "inventory, product categories, sites, warehouses, locations, item groups, item model groups, units", available: true, targets: ["fo"],
  sequences: [],
  coverage,
  prereqs: [
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module" },
    { id: "tax", kind: "confirm", label: "Item sales tax groups", sub: "GL module" },
  ],
  questions,
  steps,
};
