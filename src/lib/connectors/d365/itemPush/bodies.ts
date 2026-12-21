import { fingerprint } from "../mapping";
import { CONVERSION_KINDS, type BomLineForPush, type ConversionForPush, type ConversionKind, type ItemPushConfig, type ItemPushEntity, type ItemPushEntityKey, type ProductForPush, type RouteOpForPush, type RouteRule } from "./types";

// The pure half of the item push: how a BPMSquare product, its bill of materials and its route become the bodies of
// the F&O requests. No I/O, so every rule below is tested without a network (itemPush.test.ts).

export type Vars = Record<string, string | number | null | undefined>;
export type Body = Record<string, string | number | boolean>;

const BARE = /^\{([a-z_]+)\}$/;
const ANY = /\{([a-z_]+)\}/g;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** One template's value: a lone placeholder keeps the value's type (a quantity stays a number), text with placeholders is a string, a
 *  number-looking literal is a number. null = a placeholder was empty, so the field is left out. */
export function renderValue(template: string, vars: Vars): string | number | null {
  const bare = BARE.exec(template.trim());
  const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  if (bare) {
    const v = vars[bare[1]];
    return empty(v) ? null : typeof v === "number" ? v : String(v).trim();
  }
  let missing = false;
  const out = template.replace(ANY, (_m, k: string) => {
    const v = vars[k];
    if (empty(v)) { missing = true; return ""; }
    return String(v);
  });
  if (missing) return null;
  return NUMBER.test(out.trim()) && !/\{[a-z_]+\}/.test(template) ? Number(out) : out;
}

/** The body of one F&O record. The company goes in as dataAreaId, lower case as F&O stores it. */
export function renderBody(entity: ItemPushEntity, vars: Vars, area: string | null): Body {
  const body: Body = {};
  for (const [field, template] of Object.entries(entity.field_map)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) continue;
    const v = renderValue(template, vars);
    if (v !== null) body[field] = v;
  }
  if (area && !entity.shared && !("dataAreaId" in body)) body.dataAreaId = area.toLowerCase();
  return body;
}

/** True when the BOM line map names a warehouse field with a value (for example a field called ...WarehouseId set to the company's own warehouse). */
export function bomWarehouseSet(cfg: Pick<ItemPushConfig, "entities">): boolean {
  return Object.entries(cfg.entities.bom_line.field_map).some(([field, template]) => /warehouse/i.test(field) && template.trim() !== "");
}

export const WAREHOUSE_NOT_SET = "Warehouse not named on the BOM lines: F&O will use the site default. Name one in the item push settings to override.";

/** The required fields a body does not carry (null and empty text count as missing). */
export function missingFields(body: Body, required: readonly string[] | undefined): string[] {
  return (required ?? []).filter((f) => body[f] === undefined || body[f] === "");
}

/** The item number F&O gets: the SKU, behind the test prefix. A component that is not part of this send is an existing F&O item and keeps its number. */
export function itemNumberOf(sku: string, prefix: string): string {
  return `${prefix}${sku}`.slice(0, 40);
}

// ── A product's route, as the drawing build leaves it ────────────────────────

/** `products.custom_data.fo_route`: [{ operation_id, process_time (hours per piece), resource?, route_group?, cost_category? }]. Rows that
 *  cannot be used are dropped and named, never guessed. */
export function readRoute(customData: Record<string, unknown> | null | undefined): { ops: RouteOpForPush[]; problems: string[] } {
  const raw = customData?.fo_route;
  if (raw === undefined || raw === null) return { ops: [], problems: [] };
  if (!Array.isArray(raw)) return { ops: [], problems: ["The route list is not a list."] };
  const ops: RouteOpForPush[] = [];
  const problems: string[] = [];
  raw.forEach((r, i) => {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const id = typeof o.operation_id === "string" ? o.operation_id.trim() : typeof o.operation === "string" ? o.operation.trim() : "";
    const t = Number(o.process_time ?? o.process_time_h);
    if (!id) { problems.push(`Route row ${i + 1} has no operation.`); return; }
    if (!(t >= 0) || !Number.isFinite(t)) { problems.push(`Route row ${i + 1} (${id}) has no process time.`); return; }
    const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    ops.push({ operation_id: id, process_time: Math.round(t * 10_000) / 10_000, resource: s(o.resource), route_group: s(o.route_group), cost_category: s(o.cost_category) });
  });
  return { ops, problems };
}

/** The route's process time in hours when the drawing gives none: the rule's hours per cubic metre times the element volume (0.33 m3 at 20 h/m3 = 6.6 h),
 *  or its hours per square metre times the area (8.64 m2 at 0.218 h/m2 = 1.8835 h). Null when that measure is not a positive number. */
export function routeHours(volumeM3: unknown, rule: Pick<RouteRule, "hours_per_m3" | "hours_per_m2">, areaM2?: unknown): number | null {
  const perArea = (rule.hours_per_m2 ?? 0) > 0;
  const rate = perArea ? rule.hours_per_m2! : rule.hours_per_m3 ?? 0;
  const raw = perArea ? areaM2 : volumeM3;
  const v = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(v) || v <= 0 || !(rate > 0)) return null;
  return Math.round(v * rate * 10_000) / 10_000;
}

/** The element type code inside an item number, by the workspace's pattern (its first group, upper case). Null without a pattern or a match. */
export function typeCodeOf(sku: string | null | undefined, pattern: string | undefined): string | null {
  if (!sku || !pattern) return null;
  try {
    const m = new RegExp(pattern).exec(sku);
    return m?.[1] ? m[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

/** The rule that gives a product its route: the first of `route_rules` whose item groups or type codes include the product (a rule naming
 *  neither takes any product), else `route_rule`. */
export function routeRuleFor(cfg: Pick<ItemPushConfig, "route_rule" | "route_rules" | "type_code_pattern">, p: Pick<ProductForPush, "sku" | "category">): RouteRule | null {
  const code = typeCodeOf(p.sku, cfg.type_code_pattern);
  const group = (p.category ?? "").trim().toLowerCase();
  for (const r of cfg.route_rules ?? []) {
    const named = (r.categories?.length ?? 0) + (r.type_codes?.length ?? 0) > 0;
    if (!named) return r;
    if (group && r.categories?.some((c) => c.toLowerCase() === group)) return r;
    if (code && r.type_codes?.some((t) => t.toUpperCase() === code)) return r;
  }
  return cfg.route_rule ?? null;
}

/** What a route needs from the operations master, as the words a person acts on, in the order they are asked for. */
const ROUTE_SETUP: { placeholder: string; word: string }[] = [
  { placeholder: "resource", word: "resource" }, { placeholder: "route_group", word: "route group" }, { placeholder: "cost_category", word: "cost category" },
];
const ROUTE_FIELD_WORD: Record<string, string> = { CostingOperationResourceId: "resource", RouteGroupId: "route group", ProcessCostCategoryId: "cost category", ProcessTime: "process time", OperationId: "operation" };

/** The route settings an operation lacks (only those the route's field map actually sends). Empty = the route can go. */
export function routeSetupMissing(cfg: Pick<ItemPushConfig, "entities" | "required">, vars: Vars, area: string | null): string[] {
  const out = new Set<string>();
  const template = Object.values(cfg.entities.route_properties.field_map).join(" ");
  for (const r of ROUTE_SETUP) {
    const v = vars[r.placeholder];
    if (template.includes(`{${r.placeholder}}`) && (v === undefined || v === null || String(v).trim() === "")) out.add(r.word);
  }
  for (const f of [
    ...missingFields(renderBody(cfg.entities.route_operation, { ...vars, route_id: "PENDING" }, area), cfg.required.route_operation),
    ...missingFields(renderBody(cfg.entities.route_properties, { ...vars, route_id: "PENDING" }, area), cfg.required.route_properties),
  ]) out.add(ROUTE_FIELD_WORD[f] ?? f);
  return [...out];
}

// ── A product's unit conversions, as the drawing build leaves them ───────────

/** `products.custom_data.fo_conversions`: [{ kind: "area" | "volume" | "weight", factor }], one piece = factor of that kind's unit. A row that cannot be used is dropped. */
export function readConversions(customData: Record<string, unknown> | null | undefined): ConversionForPush[] {
  const raw = customData?.fo_conversions;
  if (!Array.isArray(raw)) return [];
  const out: ConversionForPush[] = [];
  for (const r of raw) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const kind = CONVERSION_KINDS.find((k) => k === o.kind);
    const factor = Number(o.factor);
    if (!kind || !Number.isFinite(factor) || factor <= 0 || out.some((x) => x.kind === kind)) continue;
    out.push({ kind, factor: Math.round(factor * 1_000_000) / 1_000_000 });
  }
  return out;
}

export type PlannedConversion = { kind: ConversionKind; from: string; to: string; factor: number; vars: Vars; body: Body };

/** One of our unit symbols as the ERP spells it: the connection's own Unit list (Integration middleware > Mapping). Not in the list = sent as it is. */
export function erpUnit(rows: readonly { bpm: string; erp: string }[] | undefined, unit: string): string {
  const u = unit.trim();
  const hit = rows?.find((r) => r.bpm === u) ?? rows?.find((r) => r.bpm.toLowerCase() === u.toLowerCase());
  return hit?.erp.trim() || u;
}

/** The conversions this workspace has switched on, in the ERP's own units, ready to send. A kind that is off or has no unit is not planned. */
export function planConversions(cfg: Pick<ItemPushConfig, "entities" | "conversions">, items: readonly ConversionForPush[], itemNumber: string, area: string | null, units?: readonly { bpm: string; erp: string }[]): PlannedConversion[] {
  const out: PlannedConversion[] = [];
  for (const c of items) {
    const set = cfg.conversions[c.kind];
    if (!set?.enabled || !set.from_unit.trim() || !set.to_unit.trim()) continue;
    const from = erpUnit(units, set.from_unit), to = erpUnit(units, set.to_unit);
    const vars: Vars = { item_number: itemNumber, from_unit: from, to_unit: to, factor: c.factor };
    out.push({ kind: c.kind, from, to, factor: c.factor, vars, body: renderBody(cfg.entities.unit_conversion, vars, area) });
  }
  return out;
}

/** The F&O fields that identify a conversion row (item, from, to), found from the placeholders of the field map. Null when the map does not name all three. */
export function conversionLookupFields(entity: ItemPushEntity): { item: string; from: string; to: string } | null {
  const find = (ph: string) => Object.entries(entity.field_map).find(([, t]) => t.trim() === `{${ph}}`)?.[0];
  const item = find("item_number"), from = find("from_unit"), to = find("to_unit");
  return item && from && to ? { item, from, to } : null;
}

/** The stored lines a send may carry: a product named in the allow-list keeps only the components listed for it, every other product keeps all of its own. */
export function allowLines<T extends { parent_product_id: string; component_product_id: string }>(lines: readonly T[], allow: Record<string, readonly string[]> | undefined): T[] {
  if (!allow) return [...lines];
  return lines.filter((l) => {
    const ok = Object.prototype.hasOwnProperty.call(allow, l.parent_product_id) ? allow[l.parent_product_id] : null;
    return ok === null || ok.includes(l.component_product_id);
  });
}

// ── The plan for one product ─────────────────────────────────────────────────

export type PlannedLine = { line_no: number; component_sku: string; vars: Vars };
export type PlannedOp = { op_no: number; vars: Vars };

export type ProductPlan = {
  productId: string;
  sku: string;
  itemNumber: string;
  name: string;
  item: { vars: Vars; body: Body; update: Body | null; missing: string[]; hash: string };
  bom: null | { headerVars: Vars; lines: PlannedLine[]; hash: string; missing: string[] };
  route: null | { headerVars: Vars; ops: PlannedOp[]; hash: string };
  /** The route was left out for want of this setup (a resource, a cost category ...): only the route is skipped. */
  routeSetup: string[];
  conversions: PlannedConversion[];
  /** Stops this product. */
  problems: string[];
  warnings: string[];
};

const qty4 = (n: number) => Math.round(n * 10_000) / 10_000;

export function planProduct(a: {
  product: ProductForPush; lines: BomLineForPush[]; cfg: ItemPushConfig; prefix: string; area: string | null;
  /** SKUs sent together with this one: their F&O number carries the prefix too. */
  sentSkus: ReadonlySet<string>;
  /** The connection's Unit list: our symbol -> the ERP's. */
  units?: readonly { bpm: string; erp: string }[];
}): ProductPlan {
  const { product: p, cfg, prefix, area } = a;
  const sku = (p.sku ?? "").trim();
  const itemNumber = itemNumberOf(sku, prefix);
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!sku) problems.push("The product has no SKU, so it has no item number.");
  if (!(p.name ?? "").trim()) problems.push("The product has no name.");
  if (!(p.category ?? "").trim()) problems.push("The product has no category, which F&O needs as the item group.");
  if (!(p.uom ?? "").trim()) warnings.push("The product has no unit.");

  const itemVars: Vars = {
    item_number: itemNumber, name: (p.name ?? "").trim().slice(0, 200), search_name: (p.name ?? "").trim().slice(0, 60),
    description: (p.description ?? "").trim().slice(0, 1000), category: (p.category ?? "").trim(), uom: (p.uom ?? "").trim(),
  };
  const itemBody = renderBody(cfg.entities.item, itemVars, area);
  const update = Object.keys(cfg.entities.item_update.field_map).length ? renderBody(cfg.entities.item_update, itemVars, area) : null;
  const itemMissing = missingFields(itemBody, cfg.required.item);

  // Bill of materials: one line per component, quantity per ONE unit made.
  let bom: ProductPlan["bom"] = null;
  const usable = [...a.lines].filter((l) => l.qty > 0).sort((x, y) => x.sort_order - y.sort_order);
  if (usable.length) {
    const lines: PlannedLine[] = [];
    usable.forEach((l, idx) => {
      const csku = (l.component_sku ?? "").trim();
      if (!csku) { problems.push("A component has no SKU, so it cannot be a BOM line."); return; }
      const unit = (l.uom ?? l.component_uom ?? "").trim();
      if (!unit) warnings.push(`Component ${csku} has no unit.`);
      lines.push({
        line_no: idx + 1, component_sku: csku,
        vars: { component: a.sentSkus.has(csku) ? itemNumberOf(csku, prefix) : csku, qty: qty4(l.qty), uom: unit, scrap_pct: l.scrap_pct > 0 ? l.scrap_pct : null, line_no: idx + 1 },
      });
    });
    const headerVars: Vars = { item_number: itemNumber, bom_name: itemNumber.slice(0, 60), category: itemVars.category };
    const missing = new Set<string>();
    for (const l of lines) for (const f of missingFields(renderBody(cfg.entities.bom_line, { ...l.vars, bom_id: "PENDING" }, area), cfg.required.bom_line)) missing.add(f);
    if (!bomWarehouseSet(cfg)) warnings.push(WAREHOUSE_NOT_SET);
    bom = { headerVars, lines, missing: [...missing], hash: fingerprint({ name: headerVars.bom_name as string, lines: JSON.stringify(lines.map((l) => l.vars)) }) };
  }

  // Route: only when the setting is on. The product's own list wins; else the workspace's rule (hours per m3 times the element volume).
  let route: ProductPlan["route"] = null;
  let routeSetup: string[] = [];
  if (cfg.routes) {
    const r = readRoute(p.custom_data);
    for (const x of r.problems) warnings.push(x);
    let list = r.ops;
    const rule = list.length ? null : routeRuleFor(cfg, p);
    if (rule) {
      const cad = p.custom_data?.cad as { volume_m3?: unknown; area_m2?: unknown } | undefined;
      const hours = routeHours(cad?.volume_m3, rule, cad?.area_m2);
      if (hours !== null) list = [{ operation_id: rule.operation_id, process_time: hours }];
      else warnings.push(`No route: the product has no ${(rule.hours_per_m2 ?? 0) > 0 ? "area" : "volume"}, so the route's process time cannot be worked out.`);
    }
    if (list.length) {
      const ops: PlannedOp[] = list.map((o, idx) => {
        const d = { ...(cfg.route_defaults["*"] ?? {}), ...(cfg.route_defaults[o.operation_id] ?? {}) };
        return {
          op_no: idx + 1,
          vars: {
            operation_id: o.operation_id, process_time: o.process_time, op_no: idx + 1,
            resource: o.resource ?? d.resource, route_group: o.route_group ?? d.route_group, cost_category: o.cost_category ?? d.cost_category,
          },
        };
      });
      const setup = new Set<string>();
      for (const o of ops) for (const w of routeSetupMissing(cfg, o.vars, area)) setup.add(w);
      routeSetup = [...setup];
      if (!routeSetup.length) {
        const headerVars: Vars = { item_number: itemNumber, route_name: itemNumber.slice(0, 60), category: itemVars.category };
        route = { headerVars, ops, hash: fingerprint({ name: headerVars.route_name as string, ops: JSON.stringify(ops.map((o) => o.vars)) }) };
      }
    }
  }
  const conversions = planConversions(cfg, readConversions(p.custom_data), itemNumber, area, a.units);

  return {
    productId: p.id, sku, itemNumber, name: itemVars.name as string,
    item: { vars: itemVars, body: itemBody, update, missing: itemMissing, hash: fingerprint({ body: JSON.stringify(itemBody), update: JSON.stringify(update) }) },
    bom, route, routeSetup, conversions, problems, warnings,
  };
}

/** The body of a later step, once F&O has given the BOM or route its number. */
export function stepBody(cfg: ItemPushConfig, key: ItemPushEntityKey, vars: Vars, area: string | null): Body {
  return renderBody(cfg.entities[key], vars, area);
}

/** An OData key path for a PATCH: ReleasedProductsV2(dataAreaId='pcbs',ItemNumber='X'). */
export function keyPath(entitySet: string, key: Record<string, string>): string {
  return `${entitySet}(${Object.entries(key).map(([k, v]) => `${k}='${v.replace(/'/g, "''")}'`).join(",")})`;
}
