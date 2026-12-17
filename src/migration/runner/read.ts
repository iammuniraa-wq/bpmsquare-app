import type { CompanyMap, JobRow, ObjectId, ProjectRow, SourceCompany, SourceRow, Store } from "../contract";
import { rowKey, rowTitle } from "../engine/check";
import { OBJECT_BY_ID } from "../model/objects";
import { expandRead } from "./plan";
import type { RState, StepResult, Tick } from "./util";
import { StepError, WRITE_PAGE, blankKey, clientFor, ensureFields, saveCounts } from "./util";

// Reading an online old system, and what reading through the bridge shares with it.

/** Finance & Operations takes company ids of at most four characters. */
const FO_COMPANY_MAX = 4;

function shortCode(code: string, taken: ReadonlySet<string>): string {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "") || "C";
  let out = clean.slice(0, FO_COMPANY_MAX);
  for (let i = 1; taken.has(out) && i < 1000; i += 1) {
    const n = String(i);
    out = clean.slice(0, FO_COMPANY_MAX - n.length) + n;
  }
  return out;
}

/**
 * What to save after the old system listed its companies. A company seen for the first time gets a proposal: the same code and name, or a new code of
 * four characters when the new system is Finance & Operations and the old code is longer. A company already in the project keeps every choice the user made;
 * only what the old system says about it (name, currency) is refreshed. In a company copy every other company is left out.
 * `skipNew`: in the final load a company that was not there at sign-off is left out.
 */
export function proposeCompanies(project: Pick<ProjectRow, "kind" | "target_type" | "options">, existing: readonly CompanyMap[], found: readonly SourceCompany[], skipNew = false): CompanyMap[] {
  const known = new Map(existing.map((c) => [c.old_code, c]));
  const taken = new Set<string>();
  for (const c of existing) if (c.mode !== "skip" && c.mode !== "merge") taken.add((c.mode === "as_is" ? c.old_code : c.new_code || c.old_code).toUpperCase());
  const companies = found.map((f) => ({ code: String(f.code ?? "").trim(), name: String(f.name ?? "").trim(), currency: f.currency ? String(f.currency).trim() || null : null })).filter((f) => f.code);
  for (const f of companies) if (!known.has(f.code) && f.code.length <= FO_COMPANY_MAX) taken.add(f.code.toUpperCase());

  const out: CompanyMap[] = [];
  const seen = new Set<string>();
  for (const f of companies) {
    if (seen.has(f.code)) continue;
    seen.add(f.code);
    const old = known.get(f.code);
    if (old) {
      const name = f.name || old.old_name || f.code;
      const asIs = old.mode === "as_is";
      const next: CompanyMap = {
        old_code: old.old_code, old_name: name, old_currency: f.currency ?? old.old_currency, mode: old.mode,
        new_code: old.new_code, new_name: asIs ? name : old.new_name, new_currency: asIs ? (f.currency ?? old.new_currency) : old.new_currency,
        key_prefix: old.key_prefix, restart_numbers: old.restart_numbers,
      };
      if (next.old_name !== old.old_name || next.old_currency !== old.old_currency || next.new_name !== old.new_name || next.new_currency !== old.new_currency) out.push(next);
      continue;
    }
    const base = { old_code: f.code, old_name: f.name || f.code, old_currency: f.currency, new_name: f.name || f.code, new_currency: f.currency, key_prefix: "", restart_numbers: true };
    if (skipNew || (project.kind === "copy" && project.options.copy_company && project.options.copy_company !== f.code)) {
      out.push({ ...base, mode: "skip", new_code: f.code });
    } else if (project.target_type === "fo" && f.code.length > FO_COMPANY_MAX) {
      const code = shortCode(f.code, taken);
      taken.add(code);
      out.push({ ...base, mode: "change", new_code: code });
    } else {
      out.push({ ...base, mode: "as_is", new_code: f.code });
    }
  }
  return out;
}

export async function saveCompanies(store: Store, project: ProjectRow, found: readonly SourceCompany[], runId: string | null = null): Promise<void> {
  const existing = await store.companies(project.id);
  const final = !!runId && (await store.runs(project.id)).some((r) => r.id === runId && r.kind === "final");
  const rows = proposeCompanies(project, existing, found, final);
  if (rows.length) await store.saveCompanies(project.id, rows);
}

const content = (raw: SourceRow): string => JSON.stringify(Object.keys(raw).sort().map((k) => [k, raw[k]]));
const SHOWN_KEYS = 8;

/**
 * Rows of the old system into the copy. The same row arriving twice lands on the same record, so a chunk or a page may be stored again.
 * Two different rows with one key would overwrite each other, so the reading stops and names them; with amounts, so would two equal ones.
 */
export async function storeRows(t: Tick, object: ObjectId, company: string, raws: readonly SourceRow[]): Promise<void> {
  if (!raws.length) return;
  const fields = await ensureFields(t, object);
  const def = OBJECT_BY_ID[object];
  const amounts = def.group === "documents" || def.group === "balances";
  const rows: { old_company: string; old_key: string; title: string; raw: SourceRow }[] = [];
  const seen = new Map<string, string>();
  const twice = new Set<string>();
  for (const raw of raws) {
    const old_key = rowKey(object, fields, raw);
    if (blankKey(old_key)) continue;
    const before = seen.get(old_key);
    if (before !== undefined) {
      if (amounts || before !== content(raw)) twice.add(old_key);
      continue;
    }
    seen.set(old_key, content(raw));
    rows.push({ old_company: company, old_key, title: rowTitle(object, fields, raw), raw });
  }
  for (const [key, raw] of await t.store.readRows(t.project.id, object, company, [...seen.keys()])) if (content(raw) !== seen.get(key)) twice.add(key);
  if (twice.size) {
    const names = [...twice].slice(0, SHOWN_KEYS).map((k) => k.replace(/\|+$/, "").replace(/\|/g, " / ")).join(", ");
    throw new StepError(`${def.label}, company ${company}: more than one row has the same key: ${names}${twice.size > SHOWN_KEYS ? " and more" : ""}. Make the key unique in the old system, or change the key columns on the Fields tab`, "duplicate");
  }
  for (let i = 0; i < rows.length; i += WRITE_PAGE) await t.store.putRaw(t.project.id, object, rows.slice(i, i + WRITE_PAGE));
}

export async function noteColumns(t: Tick, object: ObjectId, columns: readonly string[]): Promise<void> {
  const row = (await t.store.objects(t.project.id)).find((o) => o.object === object);
  const have = row?.columns ?? [];
  const all = [...new Set([...have, ...columns])];
  if (all.length !== have.length) await t.store.saveObject(t.project.id, object, { columns: all });
}

export const finishRead = (t: Tick, object: ObjectId): Promise<unknown> => saveCounts(t.store, t.project.id, object, { read_at: t.deps.now().toISOString() });

const EXPORT_WAIT_MS = 10_000;
const EXPORT_LIMIT_MS = 60 * 60_000;

/** An online pack may answer "not ready yet": no rows and a cursor that is JSON text with "wait": true. */
function asksToWait(cursor: string): boolean {
  if (!cursor.startsWith("{")) return false;
  try {
    return (JSON.parse(cursor) as { wait?: unknown }).wait === true;
  } catch {
    return false;
  }
}

function onlinePack(t: Tick) {
  const pack = t.deps.onlinePacks[t.project.source_type];
  if (!pack) throw new StepError("This old system cannot be read online", "no_pack");
  return pack;
}
function need<T>(value: T | null, what: string): T {
  if (value === null) throw new StepError(`A job has no ${what}`, "plan");
  return value;
}

export async function companiesStep(t: Tick, job: JobRow): Promise<StepResult> {
  const pack = onlinePack(t);
  const found = await pack.companies(await clientFor(t, "source"));
  await saveCompanies(t.store, t.project, found, job.run_id);
  await expandRead(t.store, t.project, job, { ownTotals: pack.ownTotals });
  return { done: true };
}

/** One page. The first page of a job empties the object for that company first, so reading again replaces the rows; the cursor is saved after the rows. */
export async function readStep(t: Tick, job: JobRow): Promise<StepResult> {
  const object = need(job.object, "object");
  const company = need(job.company, "company");
  const pack = onlinePack(t);
  const state: RState = job.state;
  const cursor = state.cursor ?? null;
  const client = await clientFor(t, "source");
  await ensureFields(t, object);
  if (cursor === null) await t.store.clearRaw(t.project.id, object, company);
  const page = await pack.read(client, object, { company, cutover: t.project.cutover, cursor });
  await storeRows(t, object, company, page.rows);
  if (page.rows.length) await noteColumns(t, object, Object.keys(page.rows[0]));
  const rows = (state.rows ?? 0) + page.rows.length;
  if (page.next !== null && !page.rows.length && asksToWait(page.next)) {
    // The old system is still preparing its export. Not a failure, so no try is counted; the cursor may be long and is never put in a message.
    const since = state.waiting_since ?? t.deps.now().toISOString();
    if (t.deps.now().getTime() - Date.parse(since) >= EXPORT_LIMIT_MS) throw new StepError("The old system did not finish the export", "export");
    return { done: false, state: { cursor: page.next, rows, waiting_since: since }, waitMs: EXPORT_WAIT_MS };
  }
  if (page.next !== null && page.next !== cursor) return { done: false, state: { cursor: page.next, rows } };
  await finishRead(t, object);
  return { done: true, state: { cursor, rows } };
}

/** A control total the old system adds up itself, kept by OLD company. Null = it could not be read, and the Totals tab says so. */
export async function controlStep(t: Tick, job: JobRow): Promise<StepResult> {
  const metric = need(job.metric, "metric");
  const company = need(job.company, "company");
  const amount = await onlinePack(t).total(await clientFor(t, "source"), metric, { company, cutover: t.project.cutover });
  await t.store.saveTotals(t.project.id, null, [{ metric, company, old_amount: amount, new_amount: null }]);
  return { done: true };
}
