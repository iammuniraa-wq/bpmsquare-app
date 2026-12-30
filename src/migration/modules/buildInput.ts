import { LEAVE_ITEM, projectsNamed } from "./leaveOut";
import type { JobRow, ProjectRow, RunRow, Store, SystemRow } from "../contract";
import { questionsPrint } from "./ai";
import { MODULES } from "./defs";
import { buildPicture, effectsOf, type CardsInput, type Decision, type DocAnswerRow, type Picture, type RefusalRow, type Start, type TargetCompany } from "./cards";
import { hasCompanyOf } from "./copy";
import { defsFor } from "./copyDefs";
import { prefillRows } from "./engine";
import { exactMapping, fieldsOf, mapAndCheck } from "./entity";
import { floorOf, type FloorId } from "./floors";
import { groupRefusals, stopsLoad } from "./refusals";
import type { EvidenceRow, ModuleStore, StepEvidence, StoredDecision } from "./store";
import { blankEvidence } from "./store";
import { emptyEvidence, type ItemEvidence } from "./plan";
import type { Answer, ModuleDef, ModuleId, StepDef, StepRow } from "./types";

// Everything the question engine needs, gathered from the stores (docs/design/migration-2050.md sections 5 to 7). One function for the screen's routes and for the
// jobs that read and write, so both look at the same picture. Reads only the two stores it is given; never calls D365.

export type BuildDeps = { store: Store; modules: ModuleStore; now(): Date };
export const READING_FRESH_MS = 24 * 60 * 60 * 1000;
export const BUILD = "build";
export const CHECK = "check";

export type HandLine = { id: string; module: ModuleId; step: string; item: string; label: string; path: string; link: string | null; floor: FloorId; done: boolean; by: string | null; at: string | null; reason?: string; assist?: HandAssist };
/** What an assisted item shows beside its tick. `ok` as in modules/assist.ts; false until the person accepts it with a reason. */
export type HandAssist = { source: number | null; target: number | null; missing: string[]; ok: boolean | null; message: string | null; why: string | null; later: boolean };

/** An open by-hand item holds up the sign-off unless it is marked for later. */
export const holdsSignOff = (h: HandLine): boolean => !h.done && !h.assist?.later;

/** The page of a menu item in the system, from its address; null when the definition has no menu item name or the address is not known. */
export function menuLink(base: string | null | undefined, menuItem: string | undefined, company: string | null): string | null {
  if (!base || !menuItem || !/^[A-Za-z][A-Za-z0-9_]{1,80}$/.test(menuItem)) return null;
  try {
    const u = new URL(base);
    if (u.protocol !== "https:") return null;
    return `${u.origin}/?${company && /^[A-Za-z0-9_]{1,10}$/.test(company) ? `cmp=${company}&` : ""}mi=${menuItem}`;
  } catch {
    return null;
  }
}
export type Reading = { state: "none" | "reading" | "waiting" | "done" | "old" | "failed"; done: number; lists: number; at: string | null; wait_s: number | null; message: string | null; failed?: number; not_given?: string[] };

export type Built = {
  project: ProjectRow;
  start: Start;
  /** The system in use: the test system until the project is signed off. */
  system: "test" | "live";
  source: TargetCompany | null;
  targets: TargetCompany[];
  sameSystem: boolean;
  pending: string | null;
  input: CardsInput;
  picture: Picture;
  steps: Map<string, StepRow>;
  evidence: Record<string, StepEvidence>;
  stored: StoredDecision[];
  hand: HandLine[];
  reading: Reading;
  jobs: JobRow[];
  run: RunRow | null;
  defs: readonly ModuleDef[];
};

export const SHARED_OBJECTS: ReadonlySet<string> = new Set(["main_accounts", "dimension_values"]);
export const startOf = (p: ProjectRow): Start => p.options.start ?? (p.kind === "copy" ? "copy" : "move");
export const systemOf = (p: ProjectRow): "test" | "live" => (p.stage === "signed_off" || p.stage === "live" ? "live" : "test");
const hostOf = (s: SystemRow | undefined): string | null => {
  try {
    return s?.config.url ? new URL(s.config.url).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** A decision row as the engine reads it. A put-off card has no option. */
export function toDecision(d: StoredDecision): Decision {
  const card = d.key.startsWith("c:") ? d.key.slice(2).replace(/@\d+$/, "") : `decide:${d.module}:${d.key}`;
  return { card, option: d.value, detail: d.detail, at: d.answered_at, later_at: d.later_at };
}

const isRow = (r: unknown): r is EvidenceRow => !!r && typeof r === "object";

/** What the engine knows of one item: what was read, what a file brought, the standard rows, the field list. */
const SAMPLE_ROWS = 2000;

async function evidenceOf(deps: BuildDeps, p: ProjectRow, def: ModuleDef, step: StepDef, row: StepRow | undefined, ev: StepEvidence | undefined, role: "test" | "live", targets: readonly TargetCompany[], answers: Map<string, Answer>, objectTotals: Map<string, number | null>, splitOpen: boolean): Promise<ItemEvidence> {
  const e = emptyEvidence();
  if (step.kind === "object") {
    e.sourceCount = objectTotals.get(step.object) ?? null;
    if (splitOpen && targets.length >= 2 && /master/i.test(step.group)) {
      const page = await deps.store.records(p.id, { object: step.object, limit: SAMPLE_ROWS });
      e.sample = page.map((r) => ({ ...r.raw }));
    }
    return e;
  }
  if (step.kind !== "entity") return e;
  const model = row?.model ?? null;
  e.model = model;
  e.hasDataAreaId = hasCompanyOf(row);
  e.listFound = row?.extra.list ? row.extra.list.found : null;
  e.listMessage = row?.extra.list?.message ?? null;
  e.proof = row?.extra.proof ? row.extra.proof.writable : null;
  const x = ev ?? blankEvidence();
  e.source = x.source;
  e.sourceCount = x.source_count;
  for (const t of targets) {
    const snap = x.there[`${role}:${t.code}`];
    e.there[t.code] = snap ? snap.rows : null;
  }
  e.standard = prefillRows(step, { answers });
  if (row?.file_name && row.row_count > 0 && row.extra.input !== "system") {
    const fields = fieldsOf(step, model);
    const rows = await deps.modules.rows(p.id, def.id, step.id);
    const rules = row.mapping.length ? row.mapping : exactMapping(fields, row.columns);
    e.file = mapAndCheck(fields, rules, rows).out.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)));
    e.fileByUser = true;
    e.inputSet = row.extra.input_set === true;
  }
  return e;
}

const PAGE_OF_INVOICES = 2000;

async function invoiceProjects(store: BuildDeps["store"], projectId: string): Promise<EvidenceRow[]> {
  const found = new Set<string>();
  for (let after: string | null = null; ; ) {
    const page: Awaited<ReturnType<typeof store.records>> = await store.records(projectId, { object: "customer_invoices", limit: PAGE_OF_INVOICES, after });
    for (const id of projectsNamed(page.map((r) => r.raw as EvidenceRow))) found.add(id);
    if (page.length < PAGE_OF_INVOICES) return [...found].map((ProjectId) => ({ ProjectId }));
    after = page[page.length - 1].id;
  }
}

/** The hand items: every manual list of a module, and every entity item that is set by hand. A tick is stored on the step's row. */
export function handLines(defs: readonly ModuleDef[], steps: Map<string, StepRow>, handItems: ReadonlySet<string>, off: (module: ModuleId, step: StepDef) => boolean, link: (menuItem: string | undefined) => string | null = () => null): HandLine[] {
  const out: HandLine[] = [];
  for (const def of defs.filter((d) => d.available)) {
    for (const step of def.steps) {
      const id = `${def.id}:${step.id}`;
      const row = steps.get(id);
      const ticks = row?.extra.ticks ?? {};
      const floor = floorOf(step, def.id);
      if (step.kind === "manual") {
        if (off(def.id, step)) continue;
        for (const m of step.items) {
          const t = ticks[m.id];
          const found = row?.extra.assist?.[m.id];
          const assist: HandAssist | undefined = m.assist
            ? { source: found?.source ?? null, target: found?.target ?? null, missing: found?.missing ?? [], ok: found?.ok ?? null, message: found?.message ?? null, why: m.assist.why ?? null, later: !!m.assist.later }
            : undefined;
          out.push({ id: `${id}:${m.id}`, module: def.id, step: step.id, item: m.id, label: m.label, path: m.d365, link: link(m.assist?.open ?? m.menuItem), floor, done: !!t, by: t?.by ?? null, at: t?.at ?? null, ...(t?.reason ? { reason: t.reason } : {}), ...(assist ? { assist } : {}) });
        }
      } else if (step.kind === "entity" && handItems.has(id)) {
        const t = ticks[step.id];
        const cov = def.coverage.find((c) => "step" in c && c.step === step.id);
        const path = cov?.path ?? "";
        out.push({ id, module: def.id, step: step.id, item: step.id, label: step.label, path, link: link(cov?.menuItem), floor, done: !!t, by: t?.by ?? null, at: t?.at ?? null });
      }
    }
  }
  return out;
}

/**
 * The job a running run is on. Jobs are claimed strictly in order, so it is the first open job of the run: being worked on (leased), between two steps (queued), or
 * waiting for D365 (queued with a time ahead). A leased job's own time is its lease, not a wait.
 */
export function currentJob(jobs: readonly JobRow[], run: RunRow | null): JobRow | null {
  if (!run) return null;
  return jobs.filter((j) => j.run_id === run.id && (j.status === "leased" || j.status === "queued")).sort((a, b) => a.seq - b.seq)[0] ?? null;
}

const waitS = (iso: string | null | undefined, now: Date): number | null => {
  if (!iso) return null;
  const s = Math.ceil((Date.parse(iso) - now.getTime()) / 1000);
  return s > 0 ? s : null;
};

function readingOf(check: StepRow | undefined, jobs: readonly JobRow[], now: Date, notGiven: string[]): Reading {
  const r = check?.extra.reading ?? null;
  if (!r) return { state: "none", done: 0, lists: 0, at: null, wait_s: null, message: null };
  const open = jobs.filter((j) => j.kind === "evidence" && (j.status === "queued" || j.status === "leased"));
  const wait = waitS(r.waiting_until, now);
  const base = { done: r.done, lists: r.lists, at: r.at, message: r.message, failed: r.failed ?? 0, not_given: notGiven };
  if (open.length) return { ...base, state: wait ? "waiting" : "reading", wait_s: wait };
  // Only the latest job of each list counts: a list that failed in an earlier reading and was read again since is not stuck.
  const latest = new Map<string, JobRow>();
  for (const j of jobs) {
    if (j.kind !== "evidence") continue;
    const st = j.state as { module?: string; step?: string; item?: string };
    const key = `${st.module ?? ""}:${st.step ?? ""}:${st.item ?? ""}`;
    const had = latest.get(key);
    if (!had || j.seq > had.seq) latest.set(key, j);
  }
  const stuck = [...latest.values()].filter((j) => j.status === "failed");
  if (stuck.length || (r.lists > 0 && r.failed >= r.lists)) return { ...base, state: "failed", wait_s: null, message: stuck[0]?.message ?? r.message };
  return { ...base, state: now.getTime() - Date.parse(r.at) > READING_FRESH_MS ? "old" : "done", wait_s: null };
}

/** Gathers the stores into the engine's input and runs the engine once. `compared` is the sign-off check the API layer made. */
export async function loadBuilding(deps: BuildDeps, p: ProjectRow, o: { compared?: boolean; defs?: readonly ModuleDef[]; companiesLoaded?: readonly string[]; /** A card id whose stored answer is left out, to make that card again. */ without?: string; /** Whether a stored document can be read by AI here. Absent = it cannot. */ canRead?: () => Promise<boolean> } = {}): Promise<Built> {
  const defs = o.defs ?? defsFor(p);
  const available = defs.filter((d) => d.available);
  const start = startOf(p);
  const system = systemOf(p);
  const [systems, companies, objects, pending] = await Promise.all([deps.store.systems(p.id), deps.store.companies(p.id), deps.store.objects(p.id), deps.modules.pending(p.id)]);
  const src = systems.find((s) => s.role === "source");
  const tgt = systems.find((s) => s.role === "target_test");
  const live = systems.find((s) => s.role === "target_live");
  const inUse = system === "live" ? live : tgt;
  const sameSystem = !!src && !!tgt && hostOf(src) !== null && hostOf(src) === hostOf(tgt);
  const copy = p.options.copy_targets;
  const targets: TargetCompany[] = copy?.length ? copy.map((c) => ({ code: c.code, name: c.name })) : companies.filter((c) => c.mode !== "skip").map((c) => ({ code: c.new_code, name: c.new_name }));
  const sourceCode = p.options.copy_company ?? null;
  const source: TargetCompany | null = sourceCode ? { code: sourceCode, name: src?.info.companies?.find((c) => c.code === sourceCode)?.name ?? sourceCode } : null;
  const [jobs, runs, steps0, answers0] = await Promise.all([
    deps.store.jobs(p.id), deps.store.runs(p.id), Promise.all(available.map((d) => deps.modules.steps(p.id, d.id))), Promise.all(available.map((d) => deps.modules.answers(p.id, d.id))),
  ]);
  const buildSteps = await deps.modules.steps(p.id, BUILD);
  const steps = new Map<string, StepRow>();
  available.forEach((d, i) => steps0[i].forEach((r) => steps.set(`${d.id}:${r.step}`, r)));
  const check = buildSteps.find((r) => r.step === CHECK);
  const run = runs.find((r) => r.status === "running") ?? null;
  const notGiven = available.flatMap((d) => d.steps.filter((s) => s.kind === "entity" && steps.get(`${d.id}:${s.id}`)?.extra.list?.found === false).map((s) => s.label));
  const reading = readingOf(check, jobs, deps.now(), notGiven);
  const questionsNow = questionsPrint(MODULES);
  let documents = o.canRead ? (await deps.modules.files(p.id)).filter((f) => f.kind === "requirements" && !!f.summary.path && f.summary.questions !== questionsNow) : [];
  if (documents.length && !(await o.canRead!())) documents = [];
  const answers = available.flatMap((d, i) => answers0[i].map((a) => ({ module: d.id, key: a.key, value: a.value, source: a.source })));
  const docAnswers: DocAnswerRow[] = answers.flatMap((a) => (a.source.kind === "doc" && a.value !== null ? [{ module: a.module, key: a.key, value: a.value, file: a.source.file, section: a.source.section, quote: a.source.quote, verified: a.source.verified }] : []));

  const lists = available.flatMap((d) => d.steps.filter((s) => s.kind === "entity")).length;
  const setupFlags = { sqlReady: pending === null, connected: !!inUse && inUse.status === "ok", sourceConnected: !!src && src.status === "ok", read: reading.state !== "none", daySet: p.cutover !== null, lists };
  let stored: StoredDecision[] = [];
  let evidence: Record<string, StepEvidence> = {};
  if (pending === null) [stored, evidence] = await Promise.all([deps.modules.decisions(p.id), deps.modules.evidences(p.id)]);
  const decisions = stored.map(toDecision).filter((d) => d.card !== o.without);

  const objectTotals = new Map<string, number | null>(objects.map((r) => [r.object, r.read_at ? r.total : null]));
  const evidences: Record<string, ItemEvidence> = {};
  // An object item whose split is answered needs no sample of its records any more.
  const assigned = new Set(effectsOf(decisions).flatMap((e) => (e.do === "assign" ? [e.item] : [])));
  for (const d of available) {
    const ctxAnswers = new Map(answers.filter((a) => a.module === d.id && a.value !== null).map((a) => [a.key, { key: a.key, value: a.value, source: a.source }] as const));
    for (const s of d.steps) {
      if (s.kind === "questions") continue;
      const id = `${d.id}:${s.id}`;
      evidences[id] = await evidenceOf(deps, p, d, s, steps.get(id), evidence[id], system, targets, ctxAnswers, objectTotals, !assigned.has(id));
    }
  }

  // Open invoices are records, not rows of a plan: the projects they name are collected only when some project could be left out.
  const projects = evidences[LEAVE_ITEM]?.source;
  if (projects?.some((r) => String(r.ProjectStage ?? "").trim() !== "") && evidences["ar:open"]) evidences["ar:open"].sample = await invoiceProjects(deps.store, p.id);

  // What is loaded, running and refused, from what the loads wrote down.
  const loaded: string[] = [];
  const refusals: RefusalRow[] = [];
  for (const d of available) {
    for (const s of d.steps) {
      const id = `${d.id}:${s.id}`;
      if (s.kind === "object") {
        const pushes = steps.get(id)?.extra.pushes ?? {};
        // Loaded for a company only when the records OF THAT company were loaded and read back (the note a load writes); the counts say nothing about which company.
        const own = (code: string): boolean => { const n = pushes[system === "live" ? `live:${code}` : code]; return n?.state === "done" && !!n.read_back_at; };
        // Main accounts and dimension values are one list for every company of a D365: loaded once, they are loaded for all of them.
        const everywhere = SHARED_OBJECTS.has(s.object) && targets.some((t) => own(t.code));
        for (const t of targets) if (everywhere || own(t.code)) loaded.push(`${id}|${t.code}`);
        continue;
      }
      const pushes = steps.get(id)?.extra.pushes ?? {};
      for (const t of targets) {
        const ps = pushes[system === "live" ? `live:${t.code}` : t.code];
        if (!ps) continue;
        if (ps.state === "done" && ps.read_back_at) loaded.push(`${id}|${t.code}`);
        if (ps.state === "failed" && ps.refused?.length) {
          for (const g of groupRefusals(ps.refused)) if (stopsLoad(g.kind)) refusals.push({ module: d.id, step: s.id, company: t.code, kind: g.kind, records: g.records, explained: g.kind === "unknown" ? ps.explained ?? null : null });
        }
      }
    }
  }
  const cur = currentJob(jobs, run);
  const running = ((): string[] => {
    if (!cur || !cur.company) return [];
    const st = cur.state as { module?: string; step?: string };
    if (cur.kind === "item" && st.module && st.step) return [`${st.module}:${st.step}|${cur.company}`];
    if (cur.kind === "load" && cur.object) return available.flatMap((d) => d.steps.filter((x) => x.kind === "object" && x.object === cur.object).map((x) => `${d.id}:${x.id}|${cur.company}`));
    return [];
  })();

  const input: CardsInput = {
    excluded: objects.filter((x) => !x.included).map((x) => x.object),
    defs, start, source, targets, sameSystem, questionsNow, documents: documents.map((f) => ({ id: f.id, name: f.name, questions: f.summary.questions ?? null })), setup: setupFlags, evidence: evidences, answers, docAnswers, decisions,
    load: { loaded, running, refusals, companies: o.companiesLoaded ? [...o.companiesLoaded] : [], handOpen: 0, compared: o.compared ?? false, signed: p.stage === "signed_off" || p.stage === "live" },
    // What was read on the other system says nothing about this one.
    context: check?.extra.context?.system === system ? check.extra.context : null,
  };
  let picture = buildPicture(input);
  const handItems = new Set(picture.items.filter((i) => i.state === "hand").map((i) => i.id));
  const offKey = (module: ModuleId, q: string): boolean => {
    const a = answers.find((x) => x.module === module && x.key === q && x.source.kind !== "doc")?.value;
    const final = picture.answers.get(`${module}:${q}`)?.value ?? a;
    const def = available.find((d) => d.id === module)?.questions.find((x) => x.key === q);
    if (def?.when && offKey(module, def.when.key)) return true;
    return !!final && (def?.offWhen ?? ["No"]).includes(final);
  };
  const offStep = (module: ModuleId, s: StepDef): boolean => !!s.on && offKey(module, s.on);
  const hand = handLines(defs, steps, handItems, offStep, (mi) => menuLink(inUse?.config.url, mi, targets[0]?.code ?? null));

  // The companies that are completely loaded feed the "next company", "by hand" and "sign off" cards, so the picture is made again once they are known.
  const counted = picture.items.filter((i) => i.state !== "na" && i.state !== "off" && i.state !== "hand" && i.state !== "checked");
  const done = targets.filter((t) => {
    // The sign-off comparisons are not loaded: they belong to the sign-off card, so they never hold a company back.
    const mine = counted.filter((i) => i.company === t.code && i.kind !== "reconcile");
    return mine.length > 0 && mine.every((i) => i.state === "loaded" || i.state === "shared");
  }).map((t) => t.code);
  const handOpen = hand.filter(holdsSignOff).length;
  if (done.length || handOpen) {
    input.load = { ...input.load, companies: done, handOpen };
    picture = buildPicture(input);
  }
  return { project: p, start, system, source, targets, sameSystem, pending, input, picture, steps, evidence, stored, hand, reading, jobs, run, defs };
}
