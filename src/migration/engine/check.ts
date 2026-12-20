import type {
  Canonical, CheckContext, CheckedRecord, CompanyMap, FieldDef, FieldRule, KeepRule, ListId, ObjectDef, ObjectId, Problem, RefKey, Scalar, SourceRow,
} from "../contract";
import { SEP, refId } from "../contract";
import { OBJECTS, OBJECT_BY_ID, PREFIXED } from "../model/objects";
import { plain } from "./decimal";
import { parseBool, parseDate, parseNumber, parseText } from "./parse";
import { decide, sameIgnoringCase } from "./values";
import { applyTransform } from "./transforms";

// Turns rows of the old system into records of the common model, following section 4 of the design. Pure: the same rows and context always give the same records.

export type UsedValue = { list: ListId; old_value: string; new_value: string | null; count: number };
export type CheckResult = { records: CheckedRecord[]; used: UsedValue[] };

/** Records that carry amounts in company currency; they cannot move into a company that keeps its books in another currency. */
const COMPANY_CURRENCY: ReadonlySet<ObjectId> = new Set<ObjectId>(["customer_invoices", "vendor_invoices", "ledger_balances", "stock_on_hand", "bank_balances", "ledger_history"]);

/** Records where two with the same new company and number cannot both load. Lines are in it because a line follows its order's number into the other company's order. */
const NO_DUPLICATES: ReadonlySet<ObjectId> = new Set<ObjectId>([
  "customers", "vendors", "items", "bank_accounts", "sales_orders", "purchase_orders", "sales_order_lines", "purchase_order_lines", "customer_invoices", "vendor_invoices",
]);

const ONE: Partial<Record<ObjectId, string>> = {
  customers: "Customer", vendors: "Vendor", items: "Item", bank_accounts: "Bank account", sales_orders: "Sales order", purchase_orders: "Purchase order",
  main_accounts: "Account", warehouses: "Warehouse", units: "Unit", payment_terms: "Payment terms",
};

const DIMENSIONS = "dimensions";

// ---- keys ------------------------------------------------------------------------------------------------------------------------------

function column(raw: SourceRow, name: string | null | undefined): Scalar {
  if (!name) return null;
  const v = raw[name];
  if (v !== undefined) return v;
  const wanted = name.toUpperCase();
  for (const k of Object.keys(raw)) if (k.toUpperCase() === wanted) return raw[k];
  return null;
}

const blank = (v: Scalar): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** The old value of a rule: its column after its clean-up, then each fallback column in turn while it is still empty. */
export function pick(raw: SourceRow, rule: FieldRule | undefined): Scalar {
  if (!rule) return null;
  let v = rule.source ? applyTransform(rule.transform, column(raw, rule.source), rule.param) : null;
  for (const a of rule.also ?? []) {
    if (!blank(v)) break;
    v = applyTransform(a.transform, column(raw, a.source), a.param);
  }
  return v;
}

const hasSource = (rule: FieldRule | undefined): boolean => !!rule && (!!rule.source || !!rule.also?.length);

/** Whether a row passes the load rule. No rule: every row does. */
export function keeps(raw: SourceRow, keep: KeepRule | null | undefined): boolean {
  if (!keep) return true;
  const v = column(raw, keep.column);
  const t = (v === null || v === undefined ? "" : String(v)).trim().toUpperCase();
  return keep.values.some((w) => {
    const x = w.trim().toUpperCase();
    return keep.match === "starts_with" ? t.startsWith(x) : t === x;
  });
}

const ruleMap = (fields: readonly FieldRule[]): Map<string, FieldRule> => new Map(fields.map((f) => [f.field, f]));

/** The old value of one field as the text that goes into a key: trimmed, numbers and dates in one spelling. */
function oldKeyPart(field: FieldDef | undefined, rule: FieldRule | undefined, raw: SourceRow): string {
  const v: Scalar = rule?.rule === "fixed" ? (rule.fixed ?? null) : hasSource(rule) ? pick(raw, rule) : null;
  if (field?.type === "number") {
    const n = parseNumber(v);
    if (n.ok) return n.value === null ? "" : plain(n.value);
  }
  if (field?.type === "date") {
    const d = parseDate(v);
    if (d.ok) return d.value ?? "";
  }
  return parseText(v) ?? "";
}

/** The key of one old row inside its company. It depends only on the row and the columns chosen, so reading and checking always agree. */
export function rowKey(object: ObjectId, fields: readonly FieldRule[], raw: SourceRow): string {
  const def = OBJECT_BY_ID[object];
  const rules = ruleMap(fields);
  return def.key.map((k) => oldKeyPart(def.fields.find((f) => f.id === k), rules.get(k), raw)).join("|");
}

export function rowTitle(object: ObjectId, fields: readonly FieldRule[], raw: SourceRow): string {
  const def = OBJECT_BY_ID[object];
  const rules = ruleMap(fields);
  const title = oldKeyPart(def.fields.find((f) => f.id === def.title), rules.get(def.title), raw);
  return (title || rowKey(object, fields, raw)).slice(0, 200);
}

/** The rules a new project starts with: use the value list where the field has one, take the rest over, leave empty what the old system does not have. */
export function defaultFields(object: ObjectId, columns: Record<string, string | null>): FieldRule[] {
  return OBJECT_BY_ID[object].fields.map((f): FieldRule => {
    const source = columns[f.id] ?? null;
    return { field: f.id, source, rule: source === null ? "empty" : f.list ? "map" : "as_is" };
  });
}

// ---- companies -------------------------------------------------------------------------------------------------------------------------

export type CompanyPlan = {
  skip: boolean;
  new_code: string; prefix: string;
  /** More than one old company ends up in the new one. */
  merged: boolean;
  old_currency: string | null; new_currency: string | null;
  problem: string | null;
};

const newCodeOf = (c: CompanyMap): string => (c.mode === "as_is" ? c.old_code : c.new_code.trim() || c.old_code).trim();
const newCurrencyOf = (c: CompanyMap): string | null => (c.mode === "as_is" ? c.old_currency : (c.new_currency ?? c.old_currency));

export function planCompanies(companies: readonly CompanyMap[]): (oldCode: string) => CompanyPlan | null {
  const creators = new Map<string, CompanyMap>();
  for (const c of companies) if (c.mode === "as_is" || c.mode === "change") creators.set(newCodeOf(c).toUpperCase(), c);
  const plans = new Map<string, CompanyPlan>();
  const receives = new Map<string, number>();
  for (const c of companies) {
    const base = { prefix: c.key_prefix ?? "", old_currency: c.old_currency, merged: false };
    if (c.mode === "skip") { plans.set(c.old_code, { ...base, skip: true, new_code: "", new_currency: null, problem: null }); continue; }
    if (c.mode === "merge") {
      const into = c.new_code.trim();
      const creator = creators.get(into.toUpperCase());
      const problem = !into ? `Company ${c.old_code} is merged, but no company is chosen to merge it into`
        : !creator ? `Company ${c.old_code} is merged into ${into}, but no company in this project becomes ${into}` : null;
      plans.set(c.old_code, { ...base, skip: false, new_code: creator ? newCodeOf(creator) : into, new_currency: creator ? newCurrencyOf(creator) : null, problem });
    } else {
      plans.set(c.old_code, { ...base, skip: false, new_code: newCodeOf(c), new_currency: newCurrencyOf(c), problem: null });
    }
    const p = plans.get(c.old_code);
    if (p && !p.problem) receives.set(p.new_code.toUpperCase(), (receives.get(p.new_code.toUpperCase()) ?? 0) + 1);
  }
  for (const p of plans.values()) if (!p.skip && !p.problem) p.merged = (receives.get(p.new_code.toUpperCase()) ?? 0) > 1;
  const byUpper = new Map<string, CompanyPlan>();
  for (const [code, p] of plans) if (!byUpper.has(code.toUpperCase())) byUpper.set(code.toUpperCase(), p);
  return (oldCode) => plans.get(oldCode) ?? byUpper.get(oldCode.trim().toUpperCase()) ?? null;
}

// ---- references ------------------------------------------------------------------------------------------------------------------------

const followsSource = (rule: FieldRule | undefined): rule is FieldRule => !!rule && !!rule.source && (rule.rule === "as_is" || rule.rule === "map");

/** Every record these rows point to, so the caller can look up their new numbers before the check. */
export function collectRefs(rows: readonly { old_company: string; raw: SourceRow }[], ctx: Pick<CheckContext, "object" | "fields" | "included" | "companies">): RefKey[] {
  const def = OBJECT_BY_ID[ctx.object];
  const rules = ruleMap(ctx.fields);
  const refFields = def.fields.filter((f) => f.ref && ctx.included.has(f.ref) && followsSource(rules.get(f.id)));
  if (refFields.length === 0) return [];
  const company = planCompanies(ctx.companies);
  const seen = new Set<string>();
  const out: RefKey[] = [];
  for (const row of rows) {
    if (company(row.old_company)?.skip) continue;
    for (const f of refFields) {
      const key = parseText(pick(row.raw, rules.get(f.id)));
      if (!key || !f.ref) continue;
      const ref: RefKey = { object: f.ref, company: row.old_company, key };
      const id = refId(ref);
      if (!seen.has(id)) { seen.add(id); out.push(ref); }
    }
  }
  return out;
}

// ---- the check -------------------------------------------------------------------------------------------------------------------------

type Run = {
  def: ObjectDef; ctx: CheckContext; rules: Map<string, FieldRule>;
  provided: ReadonlySet<ListId>;
  company: (oldCode: string) => CompanyPlan | null;
  used: Map<string, UsedValue>;
  /** Without the new system's format: the dimension of each position, learned from the values the new system holds. */
  slots?: Map<number, string>;
};

function note(run: Run, list: ListId, old: string, value: string | null): void {
  const id = list + SEP + old;
  const u = run.used.get(id);
  if (u) u.count += 1;
  else run.used.set(id, { list, old_value: old, new_value: value, count: 1 });
}

/** Whether the old code arrives with the project's own set-up data. With none of it read, nothing is promised and nothing is missing. */
function arrives(run: Run, list: ListId, old: string): { provided: boolean; missing: boolean } {
  const read = run.ctx.read?.get(list);
  if (!run.provided.has(list) || read?.size === 0) return { provided: false, missing: false };
  const missing = !!read && !read.has(old.toUpperCase());
  return { provided: !missing, missing };
}

function mapValue(run: Run, list: ListId, old: string): string | null {
  const value = decide(list, old, { user: run.ctx.values.get(list), existing: run.ctx.existing.get(list), ...arrives(run, list, old) });
  note(run, list, old, value);
  return value;
}

const noValue = (field: string, list: ListId, old: string): Problem => ({ code: "no_value", field, list, value: old, message: `${old} has no new value` });

/** Splits on the delimiter where it is not escaped with a backslash; the backslash goes, the escaped character stays. */
export function splitEscaped(text: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) { cur += text[++i]; continue; }
    if (c === delimiter) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * "--C\-0032---P26/14--" as D365 exports it: one value per dimension, in the order of the default dimension format, no names. Turned into
 * "Name=Value;..." with the new system's order; empty positions are skipped.
 */
function byPosition(run: Run, text: string, problems: Problem[]): string | null {
  const order = run.ctx.dimOrder;
  if (!order || !order.segments.length) {
    const slots = run.slots;
    if (!slots?.size) {
      problems.push({ code: "no_value", field: DIMENSIONS, value: text, message: `Dimensions: "${text}" has no names. Connect the new system so the order of its dimensions is known` });
      return null;
    }
    const pairs: string[] = [];
    for (const [i, raw] of splitEscaped(text, DISPLAY_DELIMITER).entries()) {
      const v = raw.trim();
      if (!v) continue;
      const name = slots.get(i);
      if (!name) {
        problems.push({ code: "no_value", field: DIMENSIONS, value: text, message: `Dimensions: part ${i + 1} of "${text}" (${v}) matches no dimension of the new system` });
        return null;
      }
      pairs.push(`${name}=${v}`);
    }
    return pairs.join(";");
  }
  const values = splitEscaped(text, order.delimiter);
  if (values.length > order.segments.length) {
    problems.push({ code: "no_value", field: DIMENSIONS, value: text, message: `Dimensions: "${text}" has ${values.length} parts; the new system's format has ${order.segments.length} (${order.segments.join(order.delimiter)})` });
    return null;
  }
  const pairs = values.map((v, i) => [order.segments[i], v.trim()] as const).filter(([, v]) => v);
  return pairs.length ? pairs.map(([n, v]) => `${n}=${v}`).join(";") : "";
}

const DISPLAY_DELIMITER = "-";

/**
 * When the new system does not give its format: each position of the display values is named after the one dimension of the new system that
 * holds the values found there ("C-0032" exists only as F_Customer=C-0032). A position whose values point at two dimensions, or at none, stays
 * unnamed, and its records wait.
 */
function learnSlots(run: Run, rows: readonly { raw: SourceRow }[]): void {
  const rule = run.rules.get(DIMENSIONS);
  const known = run.ctx.existing.get("dimension_value");
  if (run.ctx.dimOrder?.segments.length || !rule || !hasSource(rule) || !known?.size) return;
  const owners = new Map<string, Set<string>>();
  for (const pair of known) {
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const v = pair.slice(at + 1).trim().toUpperCase();
    if (!owners.has(v)) owners.set(v, new Set());
    owners.get(v)!.add(pair.slice(0, at).trim());
  }
  const votes = new Map<number, Map<string, number>>();
  for (const row of rows) {
    const text = pick(row.raw, rule);
    if (typeof text !== "string" || !text.trim() || text.includes("=")) continue;
    for (const [i, raw] of splitEscaped(text.trim(), DISPLAY_DELIMITER).entries()) {
      const names = owners.get(raw.trim().toUpperCase());
      if (!names || names.size !== 1) continue;
      const name = [...names][0];
      const m = votes.get(i) ?? new Map<string, number>();
      m.set(name, (m.get(name) ?? 0) + 1);
      votes.set(i, m);
    }
  }
  const slots = new Map<number, string>();
  for (const [i, m] of votes) {
    // A clear majority names the position: a stray value that also exists under another dimension does not undo it.
    const [top, second] = [...m].sort((a, b) => b[1] - a[1]);
    if (!second || top[1] >= 2 * second[1]) slots.set(i, top[0]);
  }
  run.slots = slots;
}

/** "Department=010;CostCenter=200": the name and the pair each go through their value list, then the text is put together again in the same order. */
function mapDimensions(run: Run, given: string, problems: Problem[]): string | null {
  const out: string[] = [];
  const text = given.includes("=") ? given : byPosition(run, given.trim(), problems);
  if (!text) return null;
  for (const part of text.split(";").map((p) => p.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at <= 0) {
      problems.push({ code: "no_value", field: DIMENSIONS, value: part, message: `Dimensions: "${part}" is not written as Name=Value` });
      continue;
    }
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (!value) continue;
    const pair = `${name}=${value}`;
    const chosen = run.ctx.values.get("dimension_value")?.get(pair)?.trim();
    let full: string | null;
    if (chosen !== undefined && (chosen === "" || chosen.includes("="))) {
      // The user's choice names the new dimension itself, so the old name needs no new one.
      full = chosen;
    } else {
      const newName = mapValue(run, "dimension_name", name);
      if (newName === null) { problems.push(noValue(DIMENSIONS, "dimension_name", name)); continue; }
      if (newName === "") continue;
      full = chosen !== undefined ? `${newName}=${chosen}`
        // Looked up in the new system under the new name, and in the set-up data that was read under the old one.
        : decide("dimension_value", `${newName}=${value}`, { existing: run.ctx.existing.get("dimension_value"), ...arrives(run, "dimension_value", pair) });
    }
    note(run, "dimension_value", pair, full);
    if (full === null) { problems.push(noValue(DIMENSIONS, "dimension_value", pair)); continue; }
    if (full !== "") out.push(full);
  }
  return out.length ? out.join(";") : null;
}

function typed(field: FieldDef, v: Scalar, problems: Problem[]): Scalar {
  if (field.type === "number") {
    const n = parseNumber(v);
    if (n.ok) return n.value;
    problems.push({ code: "bad_number", field: field.id, value: n.shown, message: `${field.label}: "${n.shown}" is not a number` });
    return null;
  }
  if (field.type === "date") {
    const d = parseDate(v);
    if (d.ok) return d.value;
    problems.push({ code: "bad_date", field: field.id, value: d.shown, message: `${field.label}: "${d.shown}" is not a date` });
    return null;
  }
  if (field.type === "bool") {
    const b = parseBool(v);
    if (b.ok) return b.value;
    problems.push({ code: "bad_number", field: field.id, value: b.shown, message: `${field.label}: "${b.shown}" is not yes or no` });
    return null;
  }
  return parseText(v);
}

function fieldValue(run: Run, field: FieldDef, row: { old_company: string; raw: SourceRow }, plan: CompanyPlan, problems: Problem[]): Scalar {
  const rule = run.rules.get(field.id);
  if (!rule || rule.rule === "empty") return null;
  if (rule.rule === "fixed") return typed(field, rule.fixed ?? null, problems);
  const value = typed(field, pick(row.raw, rule), problems);
  if (typeof value !== "string") return value;
  if (field.id === DIMENSIONS) return mapDimensions(run, value, problems);
  if (field.ref) {
    if (!run.ctx.included.has(field.ref)) return (PREFIXED.has(field.ref) ? plan.prefix : "") + value;
    const found = run.ctx.refs.get(refId({ object: field.ref, company: row.old_company, key: value }));
    if (found !== undefined) return found;
    problems.push({ code: "no_ref", field: field.id, value, message: `${ONE[field.ref] ?? OBJECT_BY_ID[field.ref].label} ${value} does not exist in the copy` });
    return value;
  }
  if (field.list && rule.rule === "map") {
    const mapped = mapValue(run, field.list, value);
    if (mapped === null) { problems.push(noValue(field.id, field.list, value)); return value; }
    return mapped === "" ? null : mapped;
  }
  return value;
}

const keyText = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : typeof v === "number" ? plain(v) : String(v));

/** A set-up record of a list: the user may have given its code another new value. Returns the code as the new system's list would spell it. */
function renameProvided(run: Run, data: Canonical, list: ListId): string | null {
  if (run.def.id === "dimension_values") {
    const value = typeof data.value === "string" ? data.value : null;
    const name = typeof data.dimension === "string" ? data.dimension : null;
    if (!value || !name) return null;
    return `${name}=${value}`;
  }
  const field = run.def.key[0];
  const old = data[field];
  if (typeof old !== "string") return null;
  const chosen = run.ctx.values.get(list)?.get(old)?.trim();
  if (chosen) data[field] = chosen;
  return data[field] as string;
}

function checkOne(run: Run, row: { old_company: string; old_key: string; raw: SourceRow }): CheckedRecord {
  const { def, ctx } = run;
  const title = rowTitle(def.id, ctx.fields, row.raw) || row.old_key;
  const head = { old_company: row.old_company, old_key: row.old_key, title };
  const plan = run.company(row.old_company);
  const stuck = (message: string): CheckedRecord => ({ ...head, new_company: null, new_key: null, data: null, state: "waiting", problems: [{ code: "no_company", field: null, message }] });
  if (!plan) return stuck(`Company ${row.old_company} is not in this project`);
  if (plan.skip) return { ...head, new_company: null, new_key: null, data: null, state: "skipped", problems: [] };
  if (plan.problem) return stuck(plan.problem);
  if (!keeps(row.raw, ctx.keep)) return { ...head, new_company: null, new_key: null, data: null, state: "skipped", problems: [] };

  const problems: Problem[] = [];
  const data: Canonical = {};
  for (const field of def.fields) data[field.id] = fieldValue(run, field, row, plan, problems);
  for (const rule of ctx.fields) {
    if (!rule.field.startsWith("x:") || rule.rule === "empty") continue;
    const v = rule.rule === "fixed" ? (rule.fixed ?? null) : pick(row.raw, rule);
    data[rule.field] = typeof v === "string" ? parseText(v) : v;
  }

  if (def.id === "dimension_values") {
    // The user's choice for "OldName=Value" decides both parts of a dimension value that is itself being copied.
    const oldName = parseText(column(row.raw, run.rules.get("dimension")?.source));
    const oldValue = parseText(column(row.raw, run.rules.get("value")?.source));
    const chosen = oldName && oldValue ? ctx.values.get("dimension_value")?.get(`${oldName}=${oldValue}`)?.trim() : undefined;
    if (chosen) {
      const at = chosen.indexOf("=");
      if (at > 0) data.dimension = chosen.slice(0, at).trim();
      data.value = at > 0 ? chosen.slice(at + 1).trim() : chosen;
    }
  }
  const code = def.provides ? renameProvided(run, data, def.provides) : null;

  if (PREFIXED.has(def.id) && plan.prefix) {
    const field = def.key[0];
    if (typeof data[field] === "string") data[field] = plan.prefix + data[field];
  }

  const flagged = new Set(problems.map((p) => p.field));
  for (const field of def.fields) {
    const v = data[field.id];
    if (field.required && (v === null || v === undefined || v === "") && !flagged.has(field.id)) {
      const rule = run.rules.get(field.id);
      const why = !rule || rule.rule === "empty" || (rule.rule !== "fixed" && !hasSource(rule))
        ? `${field.label} is empty: no old column is chosen for it. Choose a column or a fixed value on the Fields tab`
        : `${field.label} is empty. The new system needs it`;
      problems.push({ code: "missing", field: field.id, message: why });
    }
    if (typeof v === "string" && field.max && v.length > field.max) {
      problems.push({ code: "too_long", field: field.id, value: v, message: `${field.label} is ${v.length} characters long. The new system takes ${field.max}` });
    }
  }

  if (COMPANY_CURRENCY.has(def.id) && plan.old_currency && plan.new_currency && plan.old_currency.trim().toUpperCase() !== plan.new_currency.trim().toUpperCase()) {
    problems.push({ code: "no_value", field: null, message: "Balances cannot move into a company with another currency" });
  }

  const balance = def.group === "balances";
  const new_key = balance ? (plan.merged ? `${row.old_company}:${row.old_key}` : row.old_key) : def.key.map((k) => keyText(data[k])).join("|");
  const done = (state: CheckedRecord["state"], list: Problem[]): CheckedRecord => ({ ...head, new_company: plan.new_code, new_key, data, state, problems: list });

  // The code is already in the new system: that one is used, nothing is loaded and nothing is wrong.
  if (def.provides && code !== null && sameIgnoringCase(ctx.existing.get(def.provides), code) !== null) return done("skipped", []);

  // The record itself is already in the new system (read per record, for objects that have no code list): it stays as it is and is not sent again.
  if (ctx.existingKeys?.get(def.id)?.has(plan.new_code.toUpperCase() + SEP + new_key.toUpperCase())) return done("skipped", []);

  if (def.provides || NO_DUPLICATES.has(def.id)) {
    const slot = plan.new_code.toUpperCase() + SEP + new_key.toUpperCase();
    const me = row.old_company + SEP + row.old_key;
    const first = ctx.taken.get(slot);
    if (first === undefined) ctx.taken.set(slot, me);
    else if (first !== me) {
      // After a merge both companies bring the same account or group: one is enough.
      if (def.provides) return done("skipped", []);
      const [company, key] = first.split(SEP);
      const advice = company === row.old_company ? "" : ". Set a number prefix for one of the companies";
      problems.push({ code: "duplicate", field: def.key[def.key.length - 1], value: new_key, message: `Already used by ${company} ${key}${advice}` });
    }
  }
  return done(problems.length ? "waiting" : "ready", problems);
}

/** Checks rows of one object. `ctx.taken` is added to, so call it page after page with the same map and duplicates are found across pages. */
export function checkRows(rows: readonly { old_company: string; old_key: string; raw: SourceRow }[], ctx: CheckContext): CheckResult {
  const provided = new Set<ListId>();
  for (const o of OBJECTS) if (o.provides && ctx.included.has(o.id)) provided.add(o.provides);
  const run: Run = { def: OBJECT_BY_ID[ctx.object], ctx, rules: ruleMap(ctx.fields), provided, company: planCompanies(ctx.companies), used: new Map() };
  learnSlots(run, rows);
  const records = rows.map((row) => checkOne(run, row));
  return { records, used: [...run.used.values()] };
}
