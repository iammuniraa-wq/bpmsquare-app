import type { KeepRule, ObjectRow, ProjectRow, Proposal } from "../contract";
import type { ApiDeps } from "./deps";
import { ApiError, list, obj, oneOf, readJson, str } from "./http";
import { assertChangeable, changed, dependents, objectParam, projectOf } from "./guard";
import { mergeRules } from "./objects";
import { controlFromRows } from "../runner/controlFromRows";
import { objectDetail } from "./view";
import { profileColumns } from "../ai/profile";
import { buildPrompt, SCHEMA, SYSTEM } from "../ai/prompt";
import { keepFrom, rulesFrom, toProposal } from "../ai/proposal";

// The new system's field list, the AI proposal and the load rule of one object. The AI only proposes: nothing changes until an admin
// approves, and then the change goes through the same save path as a change made by hand.

/** Rows the AI's column profiles are made from. Enough to see every form a column takes; never sent whole. */
const SAMPLE_ROWS = 500;

async function objectRow(deps: ApiDeps, p: ProjectRow, object: string): Promise<ObjectRow> {
  const row = (await deps.store.objects(p.id)).find((o) => o.object === object);
  if (!row?.included) throw new ApiError(422, "Switch this data on first");
  return row;
}

export async function readModel(deps: ApiDeps, id: string, objectText: string | undefined) {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  await objectRow(deps, p, def.id);
  const target = deps.runner.targets[p.target_type];
  if (!target.entityFields || !target.entityOf?.(def.id)) throw new ApiError(422, `${def.label}: the new system's field list cannot be read for this data yet`);
  const systems = await deps.store.systems(p.id);
  const system = systems.find((s) => s.role === "target_test" && s.status === "ok") ?? systems.find((s) => s.role === "target_live" && s.status === "ok");
  if (!system) throw new ApiError(422, "Connect the new system first (Connect, Test system)");
  const client = await deps.runner.client(system);
  let got: Awaited<ReturnType<NonNullable<typeof target.entityFields>>>;
  try {
    got = await target.entityFields(client, def.id);
  } catch (e) {
    throw new ApiError(502, `The new system did not give its field list: ${String((e as Error).message ?? e).slice(0, 200)}`);
  }
  if (!got || !got.fields.length) throw new ApiError(502, "The new system gave no fields for this data");
  await deps.store.saveObject(p.id, def.id, { model: { source: "target", entity: got.entity, read_at: deps.now().toISOString(), fields: got.fields } });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: read ${got.fields.length} fields of ${got.entity}` });
  return objectDetail(deps, p, def.id);
}

export async function propose(deps: ApiDeps, id: string, objectText: string | undefined) {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  const row = await objectRow(deps, p, def.id);
  if (!deps.ai) throw new ApiError(503, "AI is not available here");
  if (!row.columns.length) throw new ApiError(422, "Read the old system or upload a file first: there are no columns yet");
  const records = await deps.store.records(p.id, { object: def.id, limit: SAMPLE_ROWS });
  if (!records.length) throw new ApiError(422, "There are no rows yet to learn the columns from");
  const { profiles, empty } = profileColumns(row.columns, records.map((r) => r.raw));
  const target = deps.runner.targets[p.target_type];
  const model = row.model?.fields ?? null;
  const targetName = (field: string) => target.fieldName(def.id, field);
  const answer = await deps.ai({
    system: SYSTEM,
    prompt: buildPrompt({
      def, targetName, entity: row.model?.entity ?? target.entityOf?.(def.id) ?? null, model, profiles, rows: records.length,
      current: row.fields.filter((f) => f.source && !f.field.startsWith("x:")).map((f) => ({ field: f.field, source: f.source as string })),
    }),
    schema: SCHEMA,
  });
  const mapped = row.fields.flatMap((f) => [f.source, ...(f.also ?? []).map((a) => a.source)]).filter((c): c is string => !!c);
  const proposal = toProposal(answer, { def, targetName, model, columns: row.columns, empty, mapped }, deps.now().toISOString());
  await deps.store.saveObject(p.id, def.id, { proposal });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: AI proposed a mapping of ${row.columns.length} columns` });
  return objectDetail(deps, p, def.id);
}

export async function patchProposal(deps: ApiDeps, id: string, objectText: string | undefined, request: Request) {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  const row = await objectRow(deps, p, def.id);
  const proposal: Proposal | null = row.proposal ?? null;
  if (!proposal) throw new ApiError(422, "There is no proposal. Press Propose with AI first");
  const b = await readJson(request);
  const ids = (v: unknown, label: string): Set<string> => new Set(v === undefined ? [] : list(v, label, 1000).map((x) => str(x, label, { max: 20, required: true })));
  const approve = ids(b.approve, "Approve");
  const reject = ids(b.reject, "Reject");
  const now = proposal.items.filter((i) => approve.has(i.id) && i.status !== "approved");
  for (const i of proposal.items) {
    if (approve.has(i.id)) i.status = "approved";
    else if (reject.has(i.id)) i.status = "rejected";
  }
  const patch: Partial<ObjectRow> = { proposal };
  let touched = false;
  let keyChanged = false;
  const given = rulesFrom(def, now);
  if (given.length) {
    const m = mergeRules(def, row.fields, given, false);
    patch.fields = m.rules;
    keyChanged = m.keyChanged;
    touched = true;
  }
  const keep = keepFrom(now);
  if (keep) { patch.keep = keep; touched = true; }
  await deps.store.saveObject(p.id, def.id, patch);
  if (touched) {
    if (patch.fields && p.access === "files") await controlFromRows(deps.store, p.id, def.id);
    await changed(deps.store, p, [def.id, ...(keyChanged ? dependents(def.id) : [])]);
    await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: ${now.length} AI proposals approved` });
  }
  return objectDetail(deps, p, def.id);
}

export async function putKeep(deps: ApiDeps, id: string, objectText: string | undefined, request: Request) {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  const row = await objectRow(deps, p, def.id);
  const b = await readJson(request);
  let keep: KeepRule | null = null;
  if (b.keep !== null && b.keep !== undefined) {
    const k = obj(b.keep, "Load rule");
    const column = str(k.column, "Column", { max: 100, required: true });
    if (!row.columns.some((c) => c.toUpperCase() === column.toUpperCase())) throw new ApiError(422, `${column} is not a column of the rows read`);
    const values = list(k.values, "Values", 20).map((v) => str(v, "Value", { max: 80, required: true }));
    if (!values.length) throw new ApiError(422, "Give at least one value");
    keep = { column, match: oneOf(k.match, "Match", ["equals", "starts_with"] as const), values };
  }
  await deps.store.saveObject(p.id, def.id, { keep });
  await changed(deps.store, p, [def.id]);
  return objectDetail(deps, p, def.id);
}
