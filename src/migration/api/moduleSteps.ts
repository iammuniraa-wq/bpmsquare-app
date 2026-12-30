import type { Canonical, FieldRule, ObjectId, ProjectRow, RecordRow, Scalar } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { profileColumns } from "../ai/profile";
import { mayRead } from "../modules/gate";
import { hasMasked, maskRow } from "../modules/mask";
import { buildPrompt, SCHEMA, SYSTEM } from "../ai/prompt";
import { rulesFrom, toProposal } from "../ai/proposal";
import { toCsv } from "../targets/fo/files";
import { entityDef, entityTemplate, exactMapping, fieldsOf, mapAndCheck, mergeRules } from "../modules/entity";
import { answeredOff, prefillRows, stepStatus } from "../modules/engine";
import { candidates, POSTING_SCHEMA, POSTING_SYSTEM, postingPrompt, toProfiles, type Account, type Group } from "../modules/posting";
import { reconcile, MIN_REASON } from "../modules/recon";
import { reconcileProjects, type ProjectRecon } from "../modules/reconProject";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef, StepDef, StepRow } from "../modules/types";
import type { FieldLine, ManualLine, StepDetail } from "../modules/views";
import { parseFile, FileError } from "../sources/files";
import type { ApiDeps } from "./deps";
import { ApiError, list, readJson, str } from "./http";
import { assertChangeable, changed } from "./guard";
import * as files from "./files";
import { contextOf, moduleOf, putEntityRows, stepOf } from "./modules";

const NOT_EXPORTED = "Bank details are not exported";
const CLOSED = "Answer the question that switches this item on first";

// The steps of a module. A step that has an object of its own (customers, customer groups, open invoices) works through that object's screens;
// every other step is an "entity step": its template, mapping and check are made from the entity's field list.

type EntityStep = Extract<StepDef, { kind: "entity" }>;
type Base = { p: ProjectRow; def: ModuleDef; store: ModuleStore; step: StepDef };

async function base(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<Base> {
  const m = await moduleOf(deps, id, moduleText);
  return { ...m, step: stepOf(m.def, stepText) };
}
function entityStep(step: StepDef): EntityStep {
  if (step.kind !== "entity") throw new ApiError(422, "This step has no file of its own");
  return step;
}
const now = (deps: ApiDeps): string => deps.now().toISOString();

async function allRecords(deps: ApiDeps, projectId: string, object: ObjectId, states?: RecordRow["state"][]): Promise<RecordRow[]> {
  const out: RecordRow[] = [];
  let after: string | null = null;
  for (;;) {
    const page: RecordRow[] = await deps.store.records(projectId, { object, states, after, limit: 1000 });
    out.push(...page);
    if (page.length < 1000) return out;
    after = page[page.length - 1].id;
  }
}
const num = (v: Scalar | undefined): number => (typeof v === "number" ? v : Number(v) || 0);
const str1 = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v));

// ---- reading a step -----------------------------------------------------------------------------------------------------------------------

async function postingChart(deps: ApiDeps, projectId: string): Promise<{ accounts: Account[]; groups: Group[] }> {
  const live = ["ready", "loaded", "waiting"] as RecordRow["state"][];
  const [chart, groups] = await Promise.all([allRecords(deps, projectId, "main_accounts", live), allRecords(deps, projectId, "customer_groups", live)]);
  return {
    accounts: chart.filter((r) => r.data).map((r) => ({ number: str1(r.data?.number), name: str1(r.data?.name), type: r.data?.type == null ? null : str1(r.data.type) })).filter((a) => a.number),
    groups: groups.filter((r) => r.data).map((r) => ({ code: str1(r.data?.code), name: str1(r.data?.name) })).filter((g) => g.code),
  };
}

type ReconStep = Extract<StepDef, { kind: "reconcile" }>;
export type ProjectReconOf = ProjectRecon & {
  /** Whether the comparison holds the sign-off back: its item is on, its file is checked and the ledger balances are loaded. */
  applies: boolean;
  accepted: { reason: string; at: string; difference: number } | null;
};

const LEDGER_FIELD = /main.?account|ledger.?account|offset.?account/i;

export async function projectReconOf(deps: ApiDeps, p: ProjectRow, def: ModuleDef, step: ReconStep, store: ModuleStore): Promise<ProjectReconOf> {
  const [, ofStep] = (step.of ?? "").split(":");
  const of = def.steps.find((s) => s.id === ofStep);
  const ofRow = of ? await store.step(p.id, def.id, of.id) : null;
  const row = await store.step(p.id, def.id, step.id);
  const checked = !!ofRow?.file_name && ofRow.checked?.problems === 0;
  const lines = of?.kind === "entity" && checked
    ? mapAndCheck(fieldsOf(of, ofRow.model), ofRow.mapping, await store.rows(p.id, def.id, of.id)).out.map((r) => ({ account: str1(r.LedgerAccount), kind: str1(r.Kind), amount: num(r.Amount) }))
    : [];
  const gl = await allRecords(deps, p.id, "ledger_balances", ["ready", "loaded"]);
  const posting: string[] = [];
  if (step.posting) {
    const [module, id] = step.posting.split(":");
    const evidence = (await store.evidences(p.id))[step.posting];
    for (const r of [...(evidence?.source ?? []), ...(await store.rows(p.id, module, id))]) {
      for (const [field, v] of Object.entries(r)) if (LEDGER_FIELD.test(field) && v) posting.push(String(v).split("-")[0]);
    }
  }
  const accepted = row?.extra.accepted ?? null;
  const r = reconcileProjects({
    lines, linesKnown: checked, gl: gl.filter((x) => x.data).map((x) => ({ account: str1(x.data?.account), debit: num(x.data?.debit), credit: num(x.data?.credit) })),
    glKnown: gl.length > 0, posting, accepted,
  });
  const on = !of?.on || !answeredOff(def, of.on, { answers: new Map((await store.answers(p.id, def.id)).map((a) => [a.key, a])) });
  return { ...r, applies: on && checked && gl.length > 0, accepted: accepted ? { reason: accepted.reason, at: accepted.at, difference: accepted.difference } : null };
}

export async function reconOf(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore): Promise<NonNullable<StepDetail["recon"]>> {
  const row = await store.step(p.id, def.id, def.steps.find((s) => s.kind === "reconcile")?.id ?? "rec");
  const pp = def.steps.find((s) => s.kind === "entity" && s.propose === "posting_profiles");
  let control: string[] = p.options.control_accounts ?? [];
  if (pp && pp.kind === "entity") {
    const ppRow = await store.step(p.id, def.id, pp.id);
    if (ppRow?.file_name) {
      const { out } = mapAndCheck(fieldsOf(pp, ppRow.model), ppRow.mapping, await store.rows(p.id, def.id, pp.id));
      const accounts = out.map((r) => str1(r.SummaryMainAccountIdDisplayValue)).filter(Boolean);
      if (accounts.length) control = accounts;
    }
  }
  const [inv, gl] = await Promise.all([allRecords(deps, p.id, "customer_invoices", ["ready", "loaded"]), allRecords(deps, p.id, "ledger_balances", ["ready", "loaded"])]);
  const companies = (await deps.store.companies(p.id)).filter((c) => c.mode !== "skip");
  const currency = companies[0]?.new_currency ?? companies[0]?.old_currency ?? null;
  const objects = await deps.store.objects(p.id);
  const known = (o: ObjectId): boolean => (objects.find((x) => x.object === o)?.included ?? false) && (objects.find((x) => x.object === o)?.total ?? 0) > 0;
  const r = reconcile({
    invoices: inv.filter((x) => x.data).map((x) => ({ currency: x.data?.currency == null ? null : str1(x.data.currency), amount: num(x.data?.amount), lcy: num(x.data?.amount_lcy) })),
    invoicesKnown: known("customer_invoices") && inv.length > 0,
    gl: gl.filter((x) => x.data).map((x) => ({ account: str1(x.data?.account), debit: num(x.data?.debit), credit: num(x.data?.credit) })),
    glKnown: known("ledger_balances") && gl.length > 0,
    control, companyCurrency: currency, glByCurrency: row?.extra.gl ?? {}, accepted: row?.extra.accepted ?? null,
  });
  return { ...r, accepted: row?.extra.accepted ? { reason: row.extra.accepted.reason, at: row.extra.accepted.at, difference: row.extra.accepted.difference } : null, typed: row?.extra.gl ?? {} };
}

export async function getStep(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const ctx = await contextOf(deps, p, def, store);
  const row = ctx.rows.get(step.id);
  const status = stepStatus(def, step, ctx);
  const detail: StepDetail = {
    id: step.id, label: step.label, kind: step.kind, entity: null, object: null, file: null, fields: [], prefill: 0, proposal: null, checked: row?.checked ?? null, preview: [], manual: null,
    posting: null, recon: null, project_recon: null, tip: step.tip ?? null, approved: row?.status === "done" ? { by: row.done_by, at: row.done_at } : null, can_approve: false, why_not: status.blocked, load: step.kind === "object" ? "run" : "download",
  };
  if (step.kind === "object") {
    detail.object = { id: step.object, view: ctx.objects.get(step.object) ?? null };
    detail.can_approve = status.label === "Ready to approve";
    detail.why_not = detail.can_approve ? null : status.blocked ?? (status.state === "done" ? null : `${OBJECT_BY_ID[step.object].label}: ${status.label.toLowerCase()}`);
  }
  if (step.kind === "entity") {
    const fields = fieldsOf(step, row?.model ?? null);
    const by = new Map((row?.mapping ?? []).map((r) => [r.field, r]));
    const target = deps.runner.targets[p.target_type];
    detail.entity = { name: step.entity.name, fields: fields.length, core: !row?.model?.length, can_read: !!target.entityFieldsByName, read_name: row?.extra.entity ?? step.entity.public ?? null };
    detail.fields = fields.map((f): FieldLine => ({ name: f.name, label: f.label, type: f.type, required: !!f.required, key: !!f.key, source: by.get(f.name)?.source ?? null, fixed: by.get(f.name)?.rule === "fixed" ? by.get(f.name)?.fixed ?? null : null }));
    detail.prefill = prefillRows(step, ctx).length;
    detail.file = row?.file_name ? { name: row.file_name, rows: row.row_count, columns: row.columns } : null;
    detail.proposal = row?.proposal ? { items: row.proposal.items.filter((i) => i.kind !== "keep"), note: row.proposal.note } : null;
    if (row?.file_name && row.mapping.length) detail.preview = (mapAndCheck(fields, row.mapping, (await store.rows(p.id, def.id, step.id)).slice(0, 5)).out.slice(0, 5) as Record<string, Scalar>[]).map((r) => maskRow(step, r));
    const confirmed = step.propose ? !!row?.extra.posting?.confirmed || !row?.extra.posting : true;
    detail.can_approve = !!row?.file_name && !!row.mapping.length && !!row.checked && row.checked.problems === 0 && row.checked.ready > 0 && confirmed && row.status !== "done";
    detail.why_not = detail.can_approve || row?.status === "done" ? null : status.blocked ?? (!row?.file_name ? "Add a file first" : !row.mapping.length ? "Map the columns first" : !row.checked ? "Check the file first" : row.checked.problems ? "Fix the rows with problems and upload again" : !confirmed ? "Confirm the proposal first" : null);
    if (step.propose === "posting_profiles") {
      const posting = row?.extra.posting ?? null;
      const lines = row?.file_name ? mapAndCheck(fields, row.mapping, await store.rows(p.id, def.id, step.id)).out : [];
      const why = posting?.why ?? {};
      const chart = await postingChart(deps, p.id).catch(() => ({ accounts: [] as Account[], groups: [] as Group[] }));
      detail.posting = {
        mode: posting?.mode ?? null, confirmed: posting?.confirmed ?? false, missing: posting?.missing ?? [],
        lines: lines.map((l: Canonical) => ({ group: l.AccountOrGroupNumber == null ? null : str1(l.AccountOrGroupNumber), account: str1(l.SummaryMainAccountIdDisplayValue), description: str1(l.Description), why: why[str1(l.AccountOrGroupNumber) || "*"] ?? null })),
        accounts: candidates(chart.accounts).map((a) => ({ number: a.number, name: a.name })),
      };
    }
  }
  if (step.kind === "manual") {
    detail.manual = step.items.map((i): ManualLine => ({ id: i.id, label: i.label, detail: i.detail, d365: i.d365, link: null, by: row?.extra.ticks?.[i.id]?.by ?? null, at: row?.extra.ticks?.[i.id]?.at ?? null }));
    detail.why_not = null;
  }
  if (step.kind === "reconcile" && step.recon === "project") {
    const r = await projectReconOf(deps, p, def, step, store);
    detail.project_recon = r;
    detail.can_approve = r.can_sign && row?.status !== "done";
    detail.why_not = r.can_sign ? null : r.why_not;
  } else if (step.kind === "reconcile") {
    const r = await reconOf(deps, p, def, store);
    detail.recon = r;
    detail.can_approve = r.can_sign && row?.status !== "done";
    detail.why_not = r.can_sign ? null : r.why_not;
  }
  return detail;
}

// ---- template and file ----------------------------------------------------------------------------------------------------------------

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function template(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<Response> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  if (step.kind === "object") return files.template(deps, p.id, step.object);
  const e = entityStep(step);
  if (hasMasked(e)) throw new ApiError(422, NOT_EXPORTED);
  const ctx = await contextOf(deps, p, def, store);
  const bytes = await entityTemplate(e, fieldsOf(e, ctx.rows.get(step.id)?.model ?? null), prefillRows(e, ctx));
  return new Response(bytes as BodyInit, { headers: { "content-type": XLSX, "content-disposition": `attachment; filename="${def.id}-${step.id}-template.xlsx"`, "cache-control": "no-store" } });
}

export async function stepFile(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  await assertChangeable(deps.store, p);
  if (!(await mayRead(store, p.id, def, step))) throw new ApiError(422, CLOSED);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "The upload could not be read");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") throw new ApiError(422, "Choose a file");
  if (file.size > files.MAX_FILE_BYTES) throw new ApiError(413, "The file is too large (20 MB at most)");
  if (!/\.(xlsx|csv|txt)$/i.test(file.name)) throw new ApiError(422, "Upload an Excel or CSV file");
  let parsed: Awaited<ReturnType<typeof parseFile>>;
  try {
    parsed = await parseFile(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (err) {
    throw new ApiError(400, err instanceof FileError ? err.message : "The file could not be read. Save it as .xlsx or CSV and try again");
  }
  if (parsed.rows.length > files.MAX_FILE_ROWS) throw new ApiError(413, "The file has too many rows");
  await putEntityRows(store, p.id, def.id, e, file.name, parsed);
  await store.saveFile(p.id, { name: file.name, kind: "data", size: file.size, module: def.id, step: step.id, row_count: parsed.rows.length, columns: parsed.columns, summary: {} }, deps.userId);
  return getStep(deps, p.id, def.id, step.id);
}

/** Reads every field of the entity from the new system, so the template and the mapping carry all of them. */
export async function readFields(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  await assertChangeable(deps.store, p);
  const target = deps.runner.targets[p.target_type];
  if (!target.entityFieldsByName) throw new ApiError(422, "The new system cannot give a field list for this step");
  const row = await store.step(p.id, def.id, step.id);
  const b = await readJson(request);
  const name = str(b.entity, "Entity", { max: 60 }) || row?.extra.entity || e.entity.public || "";
  if (!name) throw new ApiError(422, "Give the name of the D365 entity to read");
  const systems = await deps.store.systems(p.id);
  const system = systems.find((s) => s.role === "target_test" && s.status === "ok") ?? systems.find((s) => s.role === "target_live" && s.status === "ok");
  if (!system) throw new ApiError(422, "Connect the new system first (Connect, Test system)");
  const client = await deps.runner.client(system);
  let got: Awaited<ReturnType<NonNullable<typeof target.entityFieldsByName>>>;
  try {
    got = await target.entityFieldsByName(client, name);
  } catch (err) {
    throw new ApiError(502, `The new system did not give its field list: ${String((err as Error).message ?? err).slice(0, 200)}`);
  }
  if (!got.fields.length) throw new ApiError(502, "The new system gave no fields for that entity");
  const columns = row?.columns ?? [];
  await store.saveStep(p.id, def.id, step.id, {
    model: got.fields, extra: { ...(row?.extra ?? {}), entity: got.entity, set: got.set ?? null, shared: got.company === undefined || got.company === null ? null : !got.company },
    mapping: mergeRules(row?.mapping ?? [], columns.length ? exactMapping(fieldsOf(e, got.fields), columns) : []), checked: null,
  });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label} / ${step.label}: read ${got.fields.length} fields of ${got.entity}` });
  return getStep(deps, p.id, def.id, step.id);
}

// ---- AI mapping, check, approval -------------------------------------------------------------------------------------------------------

export async function propose(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  await assertChangeable(deps.store, p);
  if (!deps.ai) throw new ApiError(503, "AI is not available here");
  const row = await store.step(p.id, def.id, step.id);
  const rows = row?.file_name ? await store.rows(p.id, def.id, step.id) : [];
  if (!row || !rows.length) throw new ApiError(422, "Add a file first: there are no columns yet");
  const fields = fieldsOf(e, row.model);
  const odef = entityDef(e, fields);
  const profiled = profileColumns(row.columns, rows.slice(0, 500));
  const empty = profiled.empty;
  // A personal item gives the AI its column names and counts only, never a value.
  const profiles = e.entity.personal ? profiled.profiles.map((x) => ({ ...x, samples: [], values: null, shapes: [] })) : profiled.profiles;
  const answer = await deps.ai({
    system: SYSTEM,
    prompt: buildPrompt({ def: odef, targetName: (f) => f, entity: e.entity.name, model: null, profiles, rows: rows.length, current: row.mapping.filter((r) => r.source).map((r) => ({ field: r.field, source: r.source as string })) }),
    schema: SCHEMA,
  });
  const mapped = row.mapping.flatMap((r) => [r.source, ...(r.also ?? []).map((a) => a.source)]).filter((c): c is string => !!c);
  const proposal = toProposal(answer, { def: odef, targetName: (f) => f, model: null, columns: row.columns, empty, mapped }, now(deps));
  await store.saveStep(p.id, def.id, step.id, { proposal });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label} / ${step.label}: AI proposed a mapping of ${row.columns.length} columns` });
  return getStep(deps, p.id, def.id, step.id);
}

export async function patchProposal(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  await assertChangeable(deps.store, p);
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.proposal) throw new ApiError(422, "There is no proposal. Press Propose with AI first");
  const b = await readJson(request);
  const ids = (v: unknown): Set<string> => new Set(v === undefined ? [] : list(v, "List", 1000).map((x) => str(x, "Id", { max: 20, required: true })));
  const approve = ids(b.approve), reject = ids(b.reject);
  const proposal = row.proposal;
  const fresh = proposal.items.filter((i) => approve.has(i.id) && i.status !== "approved");
  for (const i of proposal.items) {
    if (approve.has(i.id)) i.status = "approved";
    else if (reject.has(i.id)) i.status = "rejected";
  }
  const rules: FieldRule[] = rulesFrom(entityDef(e, fieldsOf(e, row.model)), fresh);
  await store.saveStep(p.id, def.id, step.id, { proposal, mapping: mergeRules(row.mapping, rules), checked: rules.length ? null : row.checked });
  return getStep(deps, p.id, def.id, step.id);
}

export async function check(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.file_name) throw new ApiError(422, "Add a file first");
  if (!row.mapping.length) throw new ApiError(422, "Map the columns first");
  const r = mapAndCheck(fieldsOf(e, row.model), row.mapping, await store.rows(p.id, def.id, step.id));
  // A personal item keeps no value in the sample: the row, the field and what is wrong.
  const sample = e.entity.personal ? r.issues.slice(0, 8).map((x) => `Row ${x.row + 2}: ${x.label} (${x.kind})`) : r.sample;
  await store.saveStep(p.id, def.id, step.id, { checked: { ready: r.ready, problems: r.problems, at: now(deps), sample }, status: "todo", done_by: null, done_at: null });
  return getStep(deps, p.id, def.id, step.id);
}

export async function approve(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const d = await getStep(deps, p.id, def.id, step.id);
  if (step.kind !== "object" && step.kind !== "entity" && step.kind !== "reconcile") throw new ApiError(422, "This step is not approved here");
  if (step.kind === "entity") {
    // The check is made again: the file or the mapping may have changed since the button was last shown.
    await check(deps, p.id, def.id, step.id);
  }
  const after = step.kind === "entity" ? await getStep(deps, p.id, def.id, step.id) : d;
  if (!after.can_approve) throw new ApiError(422, after.why_not ?? "This cannot be approved yet");
  await store.saveStep(p.id, def.id, step.id, { status: "done", done_by: deps.userId, done_at: now(deps) });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label} / ${step.label}: ${step.kind === "reconcile" ? "signed off" : "approved"}` });
  if (step.kind === "object") await changed(deps.store, p, []);
  return getStep(deps, p.id, def.id, step.id);
}

export async function reopen(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  await store.saveStep(p.id, def.id, step.id, { status: "todo", done_by: null, done_at: null });
  return getStep(deps, p.id, def.id, step.id);
}

export async function tick(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  if (step.kind !== "manual") throw new ApiError(422, "This step has no checklist");
  const b = await readJson(request);
  const item = str(b.item, "Item", { max: 30, required: true });
  if (!step.items.some((i) => i.id === item)) throw new ApiError(404, "Item not found");
  const row = await store.step(p.id, def.id, step.id);
  const ticks = { ...(row?.extra.ticks ?? {}) };
  if (b.done === true) ticks[item] = { by: deps.userId, at: now(deps) };
  else delete ticks[item];
  await store.saveStep(p.id, def.id, step.id, { extra: { ...(row?.extra ?? {}), ticks } });
  return getStep(deps, p.id, def.id, step.id);
}

/** The mapped, checked rows as a CSV in the entity's own field names, for the Data management import. Rows with problems are left out. */
export async function dataFile(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<Response> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = entityStep(step);
  if (hasMasked(e)) throw new ApiError(422, NOT_EXPORTED);
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.file_name || !row.mapping.length) throw new ApiError(422, "Map the columns first");
  const r = mapAndCheck(fieldsOf(e, row.model), row.mapping, await store.rows(p.id, def.id, step.id));
  const cols = fieldsOf(e, row.model).map((f) => f.name).filter((n) => row.mapping.some((m) => m.field === n));
  const good = r.out.filter((_, i) => !r.bad.has(i));
  const csv = toCsv(cols, good.map((rec) => cols.map((c) => rec[c] ?? null)));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${def.id}-${step.id}.csv"`, "cache-control": "no-store" } });
}

// ---- posting profiles -------------------------------------------------------------------------------------------------------------------

function postingStep(def: ModuleDef, step: StepDef): EntityStep {
  const e = entityStep(step);
  if (e.propose !== "posting_profiles") throw new ApiError(422, "This step has no proposal");
  void def;
  return e;
}

export async function proposePosting(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  const e = postingStep(def, step);
  await assertChangeable(deps.store, p);
  if (!deps.ai) throw new ApiError(503, "AI is not available here");
  const ctx = await contextOf(deps, p, def, store);
  const answer = ctx.answers.get("pp")?.value;
  if (!answer) throw new ApiError(422, "Answer the receivables account question first");
  const mode = answer === "One for all" ? "one" : "group";
  const { accounts, groups } = await postingChart(deps, p.id);
  if (!accounts.length) throw new ApiError(422, "Read and check the chart of accounts first");
  if (mode === "group" && !groups.length) throw new ApiError(422, "Read and check the customer groups first");
  const shown = candidates(accounts);
  const raw = await deps.ai({ system: POSTING_SYSTEM, prompt: postingPrompt(mode, groups, shown), schema: POSTING_SCHEMA });
  const made = toProfiles(raw, mode, groups, shown);
  if (!made.rows.length) throw new ApiError(422, "No receivables account in the chart fits. Upload the profiles instead");
  const fields = fieldsOf(e, null);
  const columns = fields.map((f) => f.name);
  await store.putRows(p.id, def.id, step.id, { file_name: "AI proposal from the chart of accounts", columns, rows: made.rows.map((r) => r.row) });
  await store.saveStep(p.id, def.id, step.id, {
    mapping: exactMapping(fields, columns), proposal: null,
    extra: { posting: { mode, confirmed: false, missing: made.missing, why: Object.fromEntries(made.rows.map((r) => [str1(r.row.AccountOrGroupNumber) || "*", r.why])) } },
  });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label} / ${step.label}: AI proposed ${made.rows.length} receivables accounts` });
  return getStep(deps, p.id, def.id, step.id);
}

export async function setPostingAccount(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  postingStep(def, step);
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const group = b.group === null || b.group === undefined ? "" : str(b.group, "Group", { max: 20 });
  const account = str(b.account, "Account", { max: 20, required: true });
  const { accounts } = await postingChart(deps, p.id);
  if (!accounts.some((a) => a.number === account)) throw new ApiError(422, "That account is not in the chart of accounts");
  const row = await store.step(p.id, def.id, step.id);
  const rows = await store.rows(p.id, def.id, step.id);
  const hit = rows.findIndex((r) => str1(r.AccountOrGroupNumber) === group);
  if (!row || hit < 0) throw new ApiError(404, "That customer group has no profile");
  rows[hit] = { ...rows[hit], SummaryMainAccountIdDisplayValue: account };
  await store.putRows(p.id, def.id, step.id, { file_name: row.file_name ?? "AI proposal from the chart of accounts", columns: row.columns, rows });
  await store.saveStep(p.id, def.id, step.id, { mapping: row.mapping, extra: { ...row.extra, posting: row.extra.posting ? { ...row.extra.posting, confirmed: false } : null } });
  return getStep(deps, p.id, def.id, step.id);
}

export async function confirmPosting(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  postingStep(def, step);
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.extra.posting) throw new ApiError(422, "There is no proposal to confirm");
  await store.saveStep(p.id, def.id, step.id, { extra: { ...row.extra, posting: { ...row.extra.posting, confirmed: true } }, checked: null });
  return getStep(deps, p.id, def.id, step.id);
}

// ---- sign-off ------------------------------------------------------------------------------------------------------------------------------

export async function putRecon(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<StepDetail> {
  const { p, def, store, step } = await base(deps, id, moduleText, stepText);
  if (step.kind !== "reconcile") throw new ApiError(422, "This step has no comparison");
  const b = await readJson(request);
  const row = await store.step(p.id, def.id, step.id);
  const extra = { ...(row?.extra ?? {}) };
  if (b.gl !== undefined) {
    const gl: Record<string, number> = {};
    for (const [k, v] of Object.entries((b.gl ?? {}) as Record<string, unknown>)) {
      if (v === null || v === "") continue;
      const cur = k.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur) || typeof v !== "number" || !Number.isFinite(v)) throw new ApiError(422, "A GL balance needs a three-letter currency and a number");
      gl[cur] = v;
    }
    extra.gl = gl;
    extra.accepted = null;
  }
  if (b.accept !== undefined) {
    if (b.accept === null) extra.accepted = null;
    else {
      const reason = str((b.accept as { reason?: unknown }).reason, "Reason", { max: 300, required: true });
      if (reason.length < MIN_REASON) throw new ApiError(422, "Say why the difference is accepted");
      const r = step.recon === "project" ? await projectReconOf(deps, p, def, step, store) : await reconOf(deps, p, def, store);
      extra.accepted = { reason, by: deps.userId, at: now(deps), difference: r.gap };
    }
  }
  await store.saveStep(p.id, def.id, step.id, { extra, status: "todo", done_by: null, done_at: null });
  return getStep(deps, p.id, def.id, step.id);
}
