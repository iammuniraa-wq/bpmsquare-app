import type { FieldRule, ObjectDef, ObjectId, RecordState } from "../contract";
import { FIELD_RULES, TRANSFORMS } from "../contract";
import type { ApiDeps } from "./deps";
import { ApiError, bool, list, obj, oneOf, readJson, str, strOrNull } from "./http";
import { assertChangeable, changed, dependents, objectParam, projectOf } from "./guard";
import { controlFromRows } from "../runner/controlFromRows";
import { objectDetail, recordViews } from "./view";

const X_NAME = /^x:[A-Za-z0-9_ ]{1,60}$/;
/** Room for every writable field of a large D365 entity. */
const MAX_RULES = 400;
const MAX_ALSO = 4;

function parseTransform(r: Record<string, unknown>, field: string): Pick<FieldRule, "transform" | "param"> {
  const out: Pick<FieldRule, "transform" | "param"> = {};
  if (r.transform !== undefined && r.transform !== null) out.transform = oneOf(r.transform, `Clean-up of ${field}`, TRANSFORMS);
  if (out.transform && r.param !== undefined && r.param !== null) out.param = str(r.param, `Setting of the clean-up of ${field}`, { max: 10 });
  return out;
}

function parseRules(def: ObjectDef, v: unknown): FieldRule[] {
  const seen = new Set<string>();
  return list(v, "Fields", MAX_RULES).map((raw) => {
    const r = obj(raw, "Field");
    const field = str(r.field, "Field", { max: 60, required: true });
    const own = def.fields.find((f) => f.id === field);
    if (!own && !X_NAME.test(field)) throw new ApiError(422, `${field} is not a field of ${def.label}`);
    if (seen.has(field)) throw new ApiError(422, `${field} is given twice`);
    seen.add(field);
    const rule = oneOf(r.rule, `Rule of ${field}`, FIELD_RULES);
    const source = strOrNull(r.source, `Old column of ${field}`, 100);
    const out: FieldRule = { field, source, rule, ...parseTransform(r, field) };
    if (r.also !== undefined && r.also !== null) {
      const also = list(r.also, `Other columns of ${field}`, MAX_ALSO).map((x) => {
        const a = obj(x, "Other column");
        return { source: str(a.source, `Other column of ${field}`, { max: 100, required: true }), ...parseTransform(a, field) };
      });
      if (also.length) out.also = also;
    }
    if (rule === "map" && own && !own.list) throw new ApiError(422, `${own.label} has no list of values to map`);
    if (rule === "fixed") {
      if (r.fixed === undefined || r.fixed === null) throw new ApiError(422, `Give the fixed value of ${own?.label ?? field}`);
      out.fixed = str(r.fixed, `Fixed value of ${field}`, { max: 400 });
    }
    if (rule === "as_is" && !source && !out.also && own) throw new ApiError(422, `Choose the old column of ${own.label}`);
    if (!own) {
      out.target = str(r.target, `New field name of ${field}`, { max: 60, required: true });
      out.label = str(r.label, `Label of ${field}`, { max: 60, required: true });
      if (rule === "map") throw new ApiError(422, "An added field cannot use a list of values");
    }
    return out;
  });
}

/**
 * Our fields from `given`, else as they were. Added fields: `replaceAdded` (a full list from the Fields tab) takes exactly the given
 * ones; otherwise (an applied proposal) the given ones replace those of the same name and the rest stay.
 */
export function mergeRules(def: ObjectDef, existing: readonly FieldRule[], given: readonly FieldRule[], replaceAdded: boolean): { rules: FieldRule[]; keyChanged: boolean } {
  const byId = new Map(given.map((r) => [r.field, r]));
  const rules: FieldRule[] = def.fields.map((f) => byId.get(f.id) ?? existing.find((r) => r.field === f.id) ?? { field: f.id, source: null, rule: "empty" as const });
  const added = given.filter((r) => r.field.startsWith("x:"));
  if (!replaceAdded) rules.push(...existing.filter((r) => r.field.startsWith("x:") && !byId.has(r.field)));
  rules.push(...added);
  if (rules.length > MAX_RULES) throw new ApiError(422, `At most ${MAX_RULES} fields`);
  const keyChanged = def.key.some((k) => JSON.stringify(existing.find((r) => r.field === k) ?? null) !== JSON.stringify(byId.get(k) ?? existing.find((r) => r.field === k) ?? null));
  return { rules, keyChanged };
}

export async function patchObject(deps: ApiDeps, id: string, objectText: string | undefined, request: Request): Promise<void> {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const row = (await deps.store.objects(p.id)).find((o) => o.object === def.id);
  const patch: { included?: boolean; fields?: FieldRule[] } = {};
  let touched: ObjectId[] = [];
  if (b.included !== undefined) {
    const inc = bool(b.included, "Included");
    if (inc && !deps.runner.targets[p.target_type].supports(def.id)) throw new ApiError(422, `${def.label} cannot be loaded into this new system`);
    if (inc !== (row?.included ?? false)) {
      patch.included = inc;
      touched = [def.id, ...dependents(def.id)];
    }
  }
  if (b.fields !== undefined) {
    const m = mergeRules(def, row?.fields ?? [], parseRules(def, b.fields), true);
    patch.fields = m.rules;
    touched = [...new Set([...touched, def.id, ...(m.keyChanged ? dependents(def.id) : [])])];
  }
  if (!Object.keys(patch).length) return;
  await deps.store.saveObject(p.id, def.id, patch);
  if (patch.fields && p.access === "files") await controlFromRows(deps.store, p.id, def.id);
  await changed(deps.store, p, touched);
}

export async function getObject(deps: ApiDeps, id: string, objectText: string | undefined) {
  const p = await projectOf(deps.store, id);
  return objectDetail(deps, p, objectParam(objectText).id);
}

const STATES: readonly RecordState[] = ["read", "ready", "waiting", "loaded", "failed", "skipped"];
const PAGE = 50;

export async function getRecords(deps: ApiDeps, id: string, objectText: string | undefined, url: URL) {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  const stateText = url.searchParams.get("state");
  const states = stateText ? [oneOf(stateText, "State", STATES)] : undefined;
  const after = url.searchParams.get("after") || null;
  if (after && after.length > 64) throw new ApiError(422, "after is not valid");
  const search = (url.searchParams.get("q") ?? "").trim().slice(0, 100) || undefined;
  const rows = await deps.store.records(p.id, { object: def.id, states, after, limit: PAGE + 1, search });
  const page = rows.slice(0, PAGE);
  const objectRow = (await deps.store.objects(p.id)).find((o) => o.object === def.id);
  return { rows: recordViews(def, objectRow?.fields ?? [], page), next: rows.length > PAGE ? page[page.length - 1].id : null };
}
