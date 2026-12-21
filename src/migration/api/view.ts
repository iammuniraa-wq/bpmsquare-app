import type {
  CompanyMap, FieldRule, FieldView, JobRow, ListId, ObjectDef, ObjectId, ObjectRow, ObjectView, ProjectRow, ProjectView, RecordRow, RecordView, RunRow, Scalar, Store, SystemView,
  TotalsLine, TotalsView, ValueListView, WaitingItem,
} from "../contract";
import { canSign, compareTotals, nextAction, planCompanies, steps } from "../engine";
import type { ProgressInput } from "../engine";
import { LIST_LABEL, OBJECTS, OBJECT_BY_ID } from "../model/objects";
import { changedSinceRun } from "../runner/changed";
import type { ApiDeps } from "./deps";
import { projectOf } from "./guard";

const BRIDGE_FRESH_MS = 15 * 60 * 1000;

const supportedBy = (deps: ApiDeps, p: ProjectRow, id: ObjectId): boolean => deps.runner.targets[p.target_type].supports(id);

export function objectView(def: ObjectDef, row: ObjectRow | undefined, supported: boolean): ObjectView {
  return {
    id: def.id, label: def.label, group: def.group, included: row?.included ?? false, supported,
    total: row?.total ?? 0, ready: row?.ready ?? 0, waiting: row?.waiting ?? 0, loaded: row?.loaded ?? 0, failed: row?.failed ?? 0,
  };
}

const plainCompany = (c: CompanyMap): CompanyMap => ({
  old_code: c.old_code, old_name: c.old_name, old_currency: c.old_currency, mode: c.mode, new_code: c.new_code, new_name: c.new_name,
  new_currency: c.new_currency, key_prefix: c.key_prefix, restart_numbers: c.restart_numbers,
});

const KIND_LABEL: Record<JobRow["kind"], string> = {
  companies: "Reading the list of companies", schema: "Reading the structure of the old system", currency: "Reading the company currencies", read: "Reading", control: "Reading control totals",
  target_values: "Reading the lists of the new system", check: "Checking", company: "Preparing the companies in the new system", load: "Loading",
  poll: "Waiting for the new system", totals: "Reading the totals back", finish: "Finishing the run", evidence: "Reading D365", item: "Writing to D365",
};

function activityOf(jobs: JobRow[]): ProjectView["activity"] {
  const pending = jobs.filter((j) => j.status === "queued" || j.status === "leased").sort((a, b) => a.seq - b.seq);
  if (!pending.length) return null;
  const first = pending[0];
  const runId = first.run_id;
  // A run is its own batch; reading and checking are a batch up to the last run's end.
  let scope: JobRow[];
  if (runId) scope = jobs.filter((j) => j.run_id === runId);
  else {
    const boundary = Math.max(0, ...jobs.filter((j) => j.run_id !== null).map((j) => j.seq));
    scope = jobs.filter((j) => j.run_id === null && j.seq > boundary);
  }
  const done = scope.filter((j) => j.status === "done").length;
  const object = first.object ? OBJECT_BY_ID[first.object].label.toLowerCase() : "";
  const what = first.worker === "bridge" ? `Waiting for the bridge program: ${KIND_LABEL[first.kind].toLowerCase()} ${object}`.trim() : `${KIND_LABEL[first.kind]} ${object}`.trim();
  return { label: first.company && first.object ? `${what} (${first.company})` : what, done, total: Math.max(scope.filter((j) => j.status !== "stopped").length, done + pending.length) };
}

function problemOf(jobs: JobRow[]): string | null {
  const last = [...jobs].sort((a, b) => b.seq - a.seq)[0];
  return last && last.status === "failed" ? (last.message ?? "A step failed") : null;
}

function waitingItems(objects: ObjectRow[], values: { list: ListId; old_value: string; new_value: string | null; used: number }[]): WaitingItem[] {
  const out: WaitingItem[] = [];
  const included = new Set(objects.filter((o) => o.included).map((o) => o.object));
  const withValues = new Set<ObjectId>();
  const groups = new Map<string, WaitingItem>();
  for (const v of values) {
    if (v.new_value !== null) continue;
    const owner = OBJECTS.find((o) => included.has(o.id) && (o.fields.some((f) => f.list === v.list || (f.id === "dimensions" && (v.list === "dimension_name" || v.list === "dimension_value")))))
      ?? OBJECTS.find((o) => included.has(o.id) && o.provides === v.list);
    if (!owner) continue;
    withValues.add(owner.id);
    const key = `${v.list}\u0001${v.old_value}`;
    const g = groups.get(key);
    if (g) g.count += v.used;
    else groups.set(key, { list: v.list, object: owner.id, field: owner.fields.find((f) => f.list === v.list)?.id ?? null, value: v.old_value, label: `${v.old_value} has no new value`, count: v.used });
  }
  out.push(...[...groups.values()].sort((a, b) => b.count - a.count));
  for (const o of objects) {
    if (!o.included || o.waiting <= 0 || withValues.has(o.object)) continue;
    out.push({ list: null, object: o.object, field: null, value: null, label: `${OBJECT_BY_ID[o.object].label} to fix`, count: o.waiting });
  }
  return out;
}

async function loadFacts(deps: ApiDeps, p: ProjectRow) {
  const s = deps.store;
  const [systems, bridge, companies, objects, values, runs, jobs] = await Promise.all([
    s.systems(p.id), s.bridge(p.id), s.companies(p.id), s.objects(p.id), s.values(p.id), s.runs(p.id), s.jobs(p.id),
  ]);
  return { systems, bridge, companies: companies.map(plainCompany), objects, values, runs, jobs };
}
type Facts = Awaited<ReturnType<typeof loadFacts>>;

export const tickKey = (runId: string, metric: string, company: string): string => `${runId}|${metric}|${company.toUpperCase()}`;
/** The ticks of one run, as compareTotals wants them. */
const ticks = (p: ProjectRow, runId: string): Set<string> =>
  new Set((p.options.checked ?? []).filter((k) => k.startsWith(`${runId}|`)).map((k) => k.slice(runId.length + 1)));

/** The last test run, the totals lines it produced, and whether anything changed after it started. */
async function testState(deps: ApiDeps, p: ProjectRow, f: Facts): Promise<{ run: RunRow | null; lines: TotalsLine[] | null; changed: boolean }> {
  const run = [...f.runs].filter((r) => r.kind === "test").sort((a, b) => b.no - a.no)[0] ?? null;
  if (!run) return { run: null, lines: null, changed: false };
  const store = deps.store;
  const loaded = await store.totals(p.id, run.id);
  const control = await store.totals(p.id, null);
  const included = new Set(f.objects.filter((o) => o.included).map((o) => o.object));
  const lines = loaded.length ? compareTotals({ companies: f.companies, included, control, loaded, byHand: deps.runner.targets[p.target_type].unreadable, ticked: ticks(p, run.id) }) : null;
  const changed = await changedSinceRun(store, p, run);
  return { run, lines, changed };
}

function progressInput(deps: ApiDeps, p: ProjectRow, f: Facts, t: { lines: TotalsLine[] | null; changed: boolean }, activity: ProjectView["activity"]): ProgressInput {
  const w = waitingItems(f.objects, f.values)[0];
  return {
    stage: p.stage, access: p.access, systems: f.systems.map((s) => ({ role: s.role, status: s.status })),
    bridge_connected: !!f.bridge && !f.bridge.revoked_at && !!f.bridge.last_seen_at,
    companies: f.companies,
    objects: OBJECTS.map((def) => ({ ...objectView(def, f.objects.find((o) => o.object === def.id), supportedBy(deps, p, def.id)) })),
    runs: f.runs, totals: t.lines, changed_since_run: t.changed, activity: activity ? activity.label : null,
    waiting_first: w ? { object: w.object, list: w.list } : null,
  };
}

const SUB_LEDGERS: ReadonlySet<ObjectId> = new Set<ObjectId>(["customer_invoices", "vendor_invoices", "bank_balances", "stock_on_hand"]);

/** What deserves a look but stops nothing. */
function warningsOf(p: ProjectRow, f: Facts): string[] {
  if (p.stage === "live" || p.stage === "cleared" || p.options.control_accounts?.length) return [];
  const moving = f.objects.filter((o) => o.included && o.total > 0);
  if (!moving.some((o) => o.object === "ledger_balances") || !moving.some((o) => SUB_LEDGERS.has(o.object))) return [];
  return ["Ledger balances and open invoices, bank or stock are both moved. Name the control accounts, or those amounts arrive twice."];
}

export async function projectView(deps: ApiDeps, id: string): Promise<ProjectView> {
  const p = await projectOf(deps.store, id);
  const f = await loadFacts(deps, p);
  const t = await testState(deps, p, f);
  const activity = activityOf(f.jobs);
  const input = progressInput(deps, p, f, t, activity);
  const { tenant_id: _tenant, ...project } = p;
  const systems: SystemView[] = f.systems.map((s) => ({ role: s.role, product: s.product, config: s.config, has_secret: !!s.secrets, status: s.status, message: s.message }));
  const seen = f.bridge?.last_seen_at ?? null;
  const connected = !!f.bridge && !f.bridge.revoked_at && !!seen && deps.now().getTime() - Date.parse(seen) < BRIDGE_FRESH_MS;
  return {
    project, systems,
    bridge: f.bridge && !f.bridge.revoked_at ? { connected, last_seen_at: seen, machine: f.bridge.machine, version: f.bridge.version } : null,
    companies: f.companies,
    objects: OBJECTS.map((def) => objectView(def, f.objects.find((o) => o.object === def.id), supportedBy(deps, p, def.id))),
    waiting: waitingItems(f.objects, f.values),
    steps: steps(input), next: nextAction(input),
    runs: [...f.runs].sort((a, b) => b.no - a.no).map(({ tenant_id: _t, project_id: _p, started_by: _s, ...r }) => r),
    activity, problem: problemOf(f.jobs),
    warnings: warningsOf(p, f),
  };
}

/** Whether a sign-off is possible now, and on which run. */
export async function signCheck(deps: ApiDeps, p: ProjectRow): Promise<{ ok: boolean; why: string | null; run: string | null }> {
  const f = await loadFacts(deps, p);
  const t = await testState(deps, p, f);
  const r = canSign(progressInput(deps, p, f, t, activityOf(f.jobs)));
  return { ok: r.ok, why: r.why_not, run: t.run?.id ?? null };
}

/** Does the old side of this line only add up the records read, because the old system gives no total of its own? */
async function fromRows(deps: ApiDeps, p: ProjectRow, companies: CompanyMap[]): Promise<(line: TotalsLine) => boolean> {
  if (p.access === "files") return () => true;
  if (p.access === "online") {
    const own = deps.runner.onlinePacks[p.source_type]?.ownTotals ?? [];
    return (line) => !own.includes(line.metric);
  }
  const pack = deps.runner.bridgePacks[p.source_type];
  const schema = (await deps.store.bridge(p.id))?.schema ?? {};
  const plan = planCompanies(companies);
  return (line) => companies.some((c) => {
    const to = plan(c.old_code);
    if (!to || to.skip || to.new_code.toUpperCase() !== line.company.toUpperCase()) return false;
    return !pack || pack.totalSql(line.metric, { company: c.old_code, schema, cutover: p.cutover }) === null;
  });
}

export async function totalsView(deps: ApiDeps, id: string): Promise<TotalsView> {
  const p = await projectOf(deps.store, id);
  const f = await loadFacts(deps, p);
  const latest = [...f.runs].sort((a, b) => b.no - a.no)[0] ?? null;
  const included = new Set(f.objects.filter((o) => o.included).map((o) => o.object));
  const lines = latest
    ? compareTotals({
      companies: f.companies, included, control: await deps.store.totals(p.id, null), loaded: await deps.store.totals(p.id, latest.id),
      byHand: deps.runner.targets[p.target_type].unreadable, ticked: ticks(p, latest.id),
    })
    : [];
  const isFromRows = await fromRows(deps, p, f.companies);
  const rows = lines.map((l) => ({ ...l, from_rows: isFromRows(l) }));
  const t = await testState(deps, p, f);
  const sign = canSign(progressInput(deps, p, f, t, activityOf(f.jobs)));
  const currencies = [...new Set(f.companies.filter((c) => c.mode !== "skip").map((c) => c.new_currency).filter((c): c is string => !!c))];
  const run = latest ? (({ tenant_id: _t, project_id: _p, started_by: _s, ...r }) => r)(latest) : null;
  return { run, currency: currencies.length === 1 ? currencies[0] : null, rows, can_sign: sign.ok, why_not: sign.why_not };
}

// ---- one object --------------------------------------------------------------------------------------------------------------------------

const listsOf = (def: ObjectDef): ListId[] => {
  const lists = new Set<ListId>(def.fields.flatMap((f) => (f.list ? [f.list] : [])));
  if (def.fields.some((f) => f.id === "dimensions")) {
    lists.add("dimension_name");
    lists.add("dimension_value");
  }
  return [...lists];
};

export async function objectDetail(deps: ApiDeps, p: ProjectRow, id: ObjectId) {
  const def = OBJECT_BY_ID[id];
  const target = deps.runner.targets[p.target_type];
  const row = (await deps.store.objects(p.id)).find((o) => o.object === id);
  const rules = row?.fields ?? [];
  const fields: FieldView[] = [
    ...def.fields.map((fd): FieldView => {
      const r: FieldRule = rules.find((x) => x.field === fd.id) ?? { field: fd.id, source: null, rule: "empty" };
      return { ...r, label: fd.label, target_name: target.fieldName(id, fd.id), required: !!fd.required, list: fd.list ?? null };
    }),
    ...rules.filter((r) => r.field.startsWith("x:")).map((r): FieldView => ({ ...r, label: r.label ?? r.field.slice(2), target_name: r.target ?? null, required: false, list: null })),
  ];
  const values: ValueListView[] = [];
  for (const list of listsOf(def)) {
    const [mine, options] = await Promise.all([deps.store.values(p.id, list), deps.store.targetValues(p.id, list)]);
    values.push({
      list, label: LIST_LABEL[list],
      rows: mine.map((v) => ({ old_value: v.old_value, new_value: v.new_value, used: v.used })).sort((a, b) => b.used - a.used || a.old_value.localeCompare(b.old_value)),
      options: options.map((o) => ({ value: o.value, label: o.label })),
    });
  }
  return {
    object: objectView(def, row, target.supports(id)), fields, source_columns: row?.columns ?? [], values,
    model: row?.model ? { entity: row.model.entity, read_at: row.model.read_at, fields: row.model.fields } : null,
    can_read_model: !!target.entityFields && !!target.entityOf?.(id),
    proposal: row?.proposal ?? null,
    keep: row?.keep ?? null,
  };
}

export function recordViews(def: ObjectDef, rules: FieldRule[], rows: RecordRow[]): RecordView[] {
  const column = (raw: Record<string, Scalar>, name: string | null): Scalar => {
    if (!name) return null;
    if (name in raw) return raw[name];
    const k = Object.keys(raw).find((x) => x.toUpperCase() === name.toUpperCase());
    return k ? raw[k] : null;
  };
  return rows.map((r) => ({
    id: r.id, key: r.old_key, title: r.title, old_company: r.old_company, new_company: r.new_company, new_key: r.new_key, state: r.state, problems: r.problems,
    rows: [
      ...def.fields.map((f) => ({ label: f.label, old: column(r.raw, rules.find((x) => x.field === f.id)?.source ?? null), new: r.data ? (r.data[f.id] ?? null) : null })),
      ...rules.filter((x) => x.field.startsWith("x:")).map((x) => ({ label: x.label ?? x.field.slice(2), old: column(r.raw, x.source), new: r.data ? (r.data[x.field] ?? null) : null })),
    ],
  }));
}
