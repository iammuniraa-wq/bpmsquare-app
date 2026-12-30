import type { Scalar } from "../contract";
import { ACCOUNT_MAP_ITEM, accountMapOf, type AccountMap } from "./accountMap";
import { LEAVE_ITEM, MONEY_ITEMS, projectsNamed } from "./leaveOut";
import type { Card, CardRule, Decision, DecisionDetail, Effect, Option, Start } from "./cardTypes";
import { confirmText, contextText, decideText, differsText, disagreeText, fixText, flowText, gapText, handText, label, rereadText, sameText, setupText, sharedText, splitText, finishedText, sub } from "./cardText";
import { compareToTarget, type Compared } from "./compare";
import { scopeOf } from "./copy";
import { compareOne, keyText, type OneCompared, type Row } from "./compare";
import { fieldsOf } from "./entity";
import { FLOOR_BY_ID, floorAvailable, floorOf, floorRank, FLOORS, type FloorId } from "./floors";
import { howOf, pacedSeconds, type How } from "./how";
import { activeRules, compareFields, cutAtWord, emptyEvidence, keepOf, keysOfStep, planOf, type EntityStep, type ItemEvidence, type Plan, type PlanProblem } from "./plan";
import { contextMark, contextState, type ContextFacts } from "./context";
import { isMasked, maskValue } from "./mask";
import { refusalCard, type RefusalKind } from "./refusals";
import { itemState, type ItemState } from "./state";
import type { Answer, AnswerSource, EntityField, Infer, ModuleDef, ModuleId, Question, Scope, SourceKind, StepDef } from "./types";

// The question engine (section 6 of docs/design/migration-2050.md). `cardsOf` is a pure function of the definitions, the start, the companies, the evidence,
// the answers and the decisions. Nothing about what is asked or what is ready comes from an AI call. Cards are computed on every request and never stored;
// only decisions are stored. Undoing a decision is deleting it.

export type { Card, CardRule, Decision, DecisionDetail, Effect, Option, Start } from "./cardTypes";

export type TargetCompany = { code: string; name: string };
export type DocAnswerRow = { module: ModuleId; key: string; value: string; file: string; section: string; quote: string; verified: boolean };
export type RefusalRow = { module: ModuleId; step: string; company: string; kind: RefusalKind; records: { key: string; status: number; message: string }[]; explained?: string | null };

export type CardsInput = {
  /** Objects the project does not move (switched off in its object list): their items are not used. */
  excluded?: readonly string[];
  defs: readonly ModuleDef[];
  start: Start;
  source: TargetCompany | null;
  targets: readonly TargetCompany[];
  /** The source and the target are the same D365. */
  sameSystem: boolean;
  setup: { sqlReady: boolean; connected: boolean; sourceConnected: boolean; read: boolean; daySet: boolean; /** Lists a reading would ask. For the request budget. */ lists?: number };
  /** By "module:step". */
  evidence: Readonly<Record<string, ItemEvidence | undefined>>;
  /** Stored answers: a person's (kind user), a file's (kind data) and the document's (kind doc; counts only after its confirm card). */
  answers: readonly { module: ModuleId; key: string; value: string | null; source: AnswerSource }[];
  /** The document's answers, as rows for the confirm card. */
  docAnswers?: readonly DocAnswerRow[];
  /** Every stored decision of the project, oldest first. A row with no option is "ask me later". */
  decisions: readonly Decision[];
  /** The kept requirements documents, when this workspace can have them read again. */
  documents?: readonly { id: string; name: string; questions: string | null }[];
  /** The mark of the questions as they are now. */
  questionsNow?: string;
  load?: {
    /** "module:step|company" read back as loaded. */
    loaded?: readonly string[];
    /** "module:step|company" with a job running. */
    running?: readonly string[];
    refusals?: readonly RefusalRow[];
    /** Target companies fully loaded in the system in use. */
    companies?: readonly string[];
    /** By-hand items still open. */
    handOpen?: number;
    /** The sign-off comparisons are done. */
    compared?: boolean;
    signed?: boolean;
  };
  /** Who the connection writes as and in which company, read before numbered records go (modules/context.ts). null: not read. */
  context?: ContextFacts | null;
};

export type ItemView = {
  id: string; module: ModuleId; step: string; label: string; floor: FloorId; company: string;
  kind: StepDef["kind"]; state: ItemState; how: How; source: SourceKind | null; scope: Scope | null;
  records: number; counts: { new: number; same: number; differs: number; left_alone: number };
  plan: Plan | null; compared: Compared | null; one: OneCompared | null;
  /** Why it is not used, or why its list was not read, in words. */
  note: string | null;
  /** D365 did not give the list: nothing is known about what it holds. */
  unread: boolean;
  /** Left out because a person said finished records stay behind; kept although finished, because money is still on them. */
  left_out?: number;
  kept_balance?: number;
};
export type Picture = { items: ItemView[]; cards: Card[]; answered: string[]; effects: Effect[]; answers: Map<string, { value: string; from: string }> };

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
const lc = (s: string): string => s.toLowerCase();
/** The word a message names a list by: the last word of its label, in the singular ("Fixed asset locations" -> "location"). Too short to tell: nothing. */
const headWord = (label: string): string => { const w = lc(label).split(/\s+/).pop()?.replace(/s$/, "") ?? ""; return w.length >= 4 ? w : "\u0000"; };

/** The effects of every answered decision in order. A bulk card's `except` list takes its items out of the adopt and names them. */
export function effectsOf(decisions: readonly Decision[]): Effect[] {
  const out: Effect[] = [];
  for (const d of decisions) {
    if (d.option === null || !d.detail?.effects) continue;
    // On the finished-projects card the unticked rows are record keys, which live in the effect itself.
    const gone = new Set(d.detail.effects.some((e) => e.do === "leaveOut") ? [] : (d.detail.except ?? []));
    for (const e of d.detail.effects) {
      if (e.do === "adopt" && gone.size) out.push({ ...e, items: e.items.filter((i) => !gone.has(i)) });
      else out.push(e);
    }
    if (gone.size) out.push({ do: "except", items: [...gone] });
  }
  return out;
}

/** What an option stores when it is chosen: its effects with the typed value, the left-out items and the mapping of a split put in. Pure; the answer route stores the result. */
export function resolveEffects(card: Card, optionId: string, detail: { value?: string; except?: string[]; notThese?: string[]; map?: Record<string, string[]> } = {}): Effect[] | null {
  const o = card.options.find((x) => x.id === optionId);
  if (!o) return null;
  if (detail.value !== undefined && card.edit && detail.value.length > card.edit.max) return null;
  const effects = o.effects.flatMap((e): Effect[] => {
    if (e.do === "leaveOut" && detail.except?.length) return [{ ...e, keep: detail.except }];
    if (e.do === "set" && card.edit && detail.value !== undefined && typeof e.value === "string") return [{ ...e, value: detail.value }];
    if (e.do === "answer" && card.rule === "confirm" && detail.notThese?.includes(`${e.module}:${e.key}`)) return [];
    if (e.do === "assign" && e.by !== "all" && detail.map) return [{ ...e, by: { field: e.by.field, map: detail.map } }];
    return [e];
  });
  return effects;
}

// ---- the questions ------------------------------------------------------------------------------------------------------------------------

type Ans = { value: string; from: "user" | "doc" | "file" | "d365" };

function distinct(rows: readonly Row[], field: string): string[] {
  return [...new Set(rows.map((r) => text(r[field])).filter(Boolean))];
}

/** How the source company answers a question, from its rows. null = it cannot tell (the list was not read, or the question names no list). */
export function inferAnswer(inf: Infer, rows: readonly Row[] | null): string | null {
  if (rows === null) return null;
  if (inf.kind === "any") return rows.length ? inf.yes : inf.no;
  if (!rows.length) return null;
  if (inf.kind === "distinct") return distinct(rows, inf.field).length > 1 ? inf.many : inf.one;
  return rows.some((r) => text(r[inf.field]) !== "") ? inf.some : inf.none;
}

type Sorted = { sort: [number, number, number, number]; card: Card; items: string[] };

type Item = { id: string; module: ModuleId; def: ModuleDef; step: StepDef; floor: FloorId; order: number };

export function buildPicture(inp: CardsInput): Picture {
  const { start, targets, defs } = inp;
  const available = defs.filter((d) => d.available);
  const effects = effectsOf(inp.decisions);
  const decided = new Map(inp.decisions.filter((d) => d.option !== null).map((d) => [d.card, d] as const));
  const later = inp.decisions.filter((d) => d.option === null && d.later_at).sort((a, b) => (a.later_at ?? "").localeCompare(b.later_at ?? ""));
  const laterRank = new Map(later.map((d, i) => [d.card, i] as const));
  const ev = (id: string): ItemEvidence => inp.evidence[id] ?? emptyEvidence();

  const items: Item[] = available.flatMap((def) => def.steps.flatMap((step, n): Item[] => (step.kind === "questions" ? [] : [{ id: `${def.id}:${step.id}`, module: def.id, def, step, floor: floorOf(step, def.id), order: n }])));
  const itemById = new Map(items.map((i) => [i.id, i] as const));
  const questionsOf = (def: ModuleDef): Question[] => def.questions;

  // ---- answers: a person's first, then what the sources say.
  const finals = new Map<string, Ans>();
  for (const a of inp.answers) if (a.value !== null && a.source.kind === "user") finals.set(`${a.module}:${a.key}`, { value: a.value, from: "user" });
  const docFrom = new Set<string>();
  for (const d of inp.decisions) {
    if (d.option === null) continue;
    for (const e of d.detail?.effects ?? []) {
      if (e.do !== "answer") continue;
      const k = `${e.module}:${e.key}`;
      if (d.card.startsWith("confirm:")) docFrom.add(k); else finals.set(k, { value: e.value, from: "user" });
    }
  }
  const fileAnswers = new Map<string, string>();
  for (const a of inp.answers) if (a.value !== null && a.source.kind === "data") fileAnswers.set(`${a.module}:${a.key}`, a.value);
  const docAnswers = new Map<string, string>();
  for (const a of inp.answers) if (a.value !== null && a.source.kind === "doc" && docFrom.has(`${a.module}:${a.key}`)) docAnswers.set(`${a.module}:${a.key}`, a.value);
  for (const e of effects) if (e.do === "answer" && docFrom.has(`${e.module}:${e.key}`)) docAnswers.set(`${e.module}:${e.key}`, e.value);

  const sourceRows = (id: string): Row[] | null => ev(id).source;
  const d365Answer = (def: ModuleDef, q: Question): string | null => {
    if (start !== "copy" || !q.infer) return null;
    return inferAnswer(q.infer, sourceRows(q.infer.item));
  };
  type Eff = { q: Question; def: ModuleDef; final: Ans | null; sources: Ans[]; disagree: Ans[] | null };
  const eff = new Map<string, Eff>();
  for (const def of available) {
    for (const q of questionsOf(def)) {
      if (q.per) continue;
      const k = `${def.id}:${q.key}`;
      const sources: Ans[] = [];
      const file = fileAnswers.get(k); if (file !== undefined) sources.push({ value: file, from: "file" });
      const doc = docAnswers.get(k); if (doc !== undefined) sources.push({ value: doc, from: "doc" });
      const d = d365Answer(def, q); if (d !== null) sources.push({ value: d, from: "d365" });
      let final = finals.get(k) ?? null;
      let disagree: Ans[] | null = null;
      if (!final && q.ask !== "always" && sources.length) {
        const values = new Set(sources.map((s) => s.value));
        if (values.size > 1) disagree = sources; else final = sources[0];
      }
      eff.set(k, { q, def, final, sources, disagree });
    }
  }
  const answerOf = (module: ModuleId, key: string): string | null => eff.get(`${module}:${key}`)?.final?.value ?? null;
  // A follow-up question is not asked while its gate is switched off, so what hangs on it is off too.
  const questionOff = (module: ModuleId, key: string): boolean => {
    const e = eff.get(`${module}:${key}`);
    if (e?.q.when && questionOff(module, e.q.when.key)) return true;
    const v = e?.final?.value;
    return !!e && v !== undefined && (e.q.offWhen ?? ["No"]).includes(v);
  };

  // ---- items: what each is, per target company.
  const adopted = new Set<string>();
  for (const e of effects) {
    if (e.do === "adopt") e.items.forEach((i) => adopted.add(i));
    if (e.do === "assign") adopted.add(e.item);
    if (e.do === "keep" || e.do === "set") adopted.add(e.item);
  }
  const excepted = new Set(effects.flatMap((e) => (e.do === "except" ? e.items : [])));
  const offByDecision = new Set(effects.flatMap((e) => (e.do === "off" ? [e.item] : [])));
  const handByDecision = new Set(effects.flatMap((e) => (e.do === "hand" ? [e.item] : [])));
  const loadedSet = new Set(inp.load?.loaded ?? []);
  const runningSet = new Set(inp.load?.running ?? []);
  const refusedSet = new Set((inp.load?.refusals ?? []).map((r) => `${r.module}:${r.step}|${r.company}`));

  const counted = (it: Item): number | null => {
    const e = ev(it.id);
    return e.source ? e.source.length : e.sourceCount;
  };
  const offReason = (it: Item): string | null => {
    const s = it.step;
    if (s.on && questionOff(it.module, s.on)) return "Switched off by your answer";
    if (offByDecision.has(it.id)) return "Not needed";
    if (it.step.kind === "object" && inp.excluded?.includes(it.step.object)) return "Not moved in this migration";
    if (s.kind === "entity" || s.kind === "object") {
      const e = ev(it.id);
      if (start === "copy" && e.listFound !== false && counted(it) === 0 && !e.file.length) return `${inp.source?.name ?? "The source"} has none`;
    }
    return null;
  };

  const views: ItemView[] = [];
  const openQ = (it: Item, company: string): number => (it.step.kind === "entity" ? 1 : company ? 1 : 1);
  void openQ;
  // An item that was not read names nobody yet: a rule that keeps only the records it names waits for it, rather than keeping none.
  const named = (company: string) => (item: string, field: string | null): Set<string> | null => {
    const e = ev(item);
    return e.source !== null || e.file.length || e.doc.length || Object.keys(e.there).length ? known(company)(item, field) : null;
  };
  const known = (company: string) => (item: string, field: string | null): Set<string> | null => {
    const it = itemById.get(item);
    if (!it || it.step.kind !== "entity") return null;
    const e = ev(item);
    const fields = fieldsOf(it.step, e.model);
    const keys = keysOfStep(it.step, fields);
    const f = field ?? keys[keys.length - 1];
    if (!f) return null;
    const there = e.there[company];
    const own = views.find((v) => v.id === item && v.company === company)?.plan;
    const values = new Set<string>();
    let any = false;
    if (there) { any = true; for (const r of there) if (text(r[f])) values.add(text(r[f])); }
    // What a list the cockpit never writes will hold is only what the new company holds now.
    if (own && it.step.entity.write !== "never") { any = true; for (const r of own.rows) if (text(r[f])) values.add(text(r[f])); }
    return any ? values : null;
  };

  const chainOf = (step: EntityStep): string[] => {
    const out: string[] = [];
    let next = step.entity.follows?.item;
    while (next && !out.includes(next)) {
      out.push(next);
      const up = itemById.get(next)?.step;
      next = up?.kind === "entity" ? up.entity.follows?.item : undefined;
    }
    return out;
  };

  // An item is planned after the items it takes its records or values from, wherever it stands in its module.
  const planned: Item[] = [];
  const seen = new Set<string>();
  const place = (it: Item): void => {
    if (seen.has(it.id)) return;
    seen.add(it.id);
    if (it.step.kind === "entity") {
      const named = (it.step.entity.rules ?? []).flatMap((r) => (r.onlyNamedBy ?? []).map((x) => x.item));
      for (const up of [it.step.entity.follows?.item, ...(it.step.entity.refs ?? []).map((r) => r.item), ...named, it.step.entity.accounts ? ACCOUNT_MAP_ITEM : undefined]) {
        const found = up ? itemById.get(up) : undefined;
        if (found) place(found);
      }
    }
    planned.push(it);
  };
  items.forEach(place);

  // Read from the rows as they came, not from a plan: a balance file dropped later keeps its projects from then on.
  const money = new Set(MONEY_ITEMS.flatMap((id) => (itemById.has(id) ? [ev(id).source, ev(id).doc, ev(id).file, ev(id).sample ?? null] : [])).flatMap((rows) => [...projectsNamed(rows ?? [])]));
  const sourceCode = inp.source?.code ?? null;
  const maps = new Map<string, AccountMap | null>();
  const mapFor = (company: string): AccountMap | null => {
    if (!maps.has(company)) {
      const rows = views.find((v) => v.id === ACCOUNT_MAP_ITEM && v.company === company)?.plan?.rows;
      maps.set(company, rows?.length ? accountMapOf(rows) : null);
    }
    return maps.get(company) ?? null;
  };
  for (const it of planned) {
    for (const t of targets.length ? targets : [{ code: "", name: "" }]) {
      const e = ev(it.id);
      const fl = floorAvailable(FLOOR_BY_ID[it.floor], defs);
      const off = offReason(it);
      const key = `${it.id}|${t.code}`;
      let plan: Plan | null = null;
      let compared: Compared | null = null;
      let one: OneCompared | null = null;
      let how: How = "hand";
      let scope: Scope | null = null;
      let fields: EntityField[] = [];
      if (it.step.kind === "entity") {
        const step = it.step as EntityStep;
        fields = fieldsOf(step, e.model);
        scope = scopeOf(step.entity, e.model, e.hasDataAreaId);
        const answer = (k: string): string | null => answerOf(it.module, k);
        const chain = chainOf(step);
        const chainFiltered = chain.some((id) => { const up = itemById.get(id); return up?.step.kind === "entity" && activeRules(up.step, (k) => answerOf(up.module, k)).some((r) => !!r.onlyNamedBy?.length); });
        plan = off ? null : planOf({ item: it.id, step, fields, scope, company: t.code, sourceCompany: sourceCode, evidence: e, effects, known: known(t.code), named: named(t.code), chain, money, answer, chainFiltered, ...(step.entity.accounts ? { accountMap: mapFor(t.code) } : {}) });
        how = howOf(step, { listFound: e.listFound, planned: plan?.rows.length ?? 0, writable: e.proof });
        if (activeRules(step, answer).some((r) => r.hand)) how = "hand";
        // A list held in the cockpit is its own record: its rows show as they are.
        const there = step.entity.held ? plan?.rows ?? null : e.there[t.code];
        if (plan?.source && there && how !== "hand") {
          const keys = keysOfStep(step, fields);
          const cf = compareFields(step, fields, plan.rows);
          if (step.entity.shape === "one") one = compareOne(plan.rows[0] ?? null, there[0] ?? null, cf);
          else compared = compareToTarget(plan.rows, there, keys, cf);
        }
      } else how = howOf(it.step, { listFound: null, planned: 0, writable: null });
      if (handByDecision.has(it.id)) how = "hand";

      const shared = scope === "shared" || (it.step.kind === "object" && start === "copy" && !!inp.sameSystem && (it.step.object === "main_accounts" || it.step.object === "dimension_values"));
      // An empty read of a one-record list is not "to insert": D365 takes an update only, once it has made the record.
      const noRecord = it.step.kind === "entity" && it.step.entity.shape === "one" && !off && how !== "hand" && how !== "checked" && !!plan?.source && e.there[t.code]?.length === 0;
      const keep = keepOf(effects, it.id, t.code);
      const differsOpen = compared ? compared.rows.filter((r) => r.state === "differs").length : one && one.differs.length ? 1 : 0;
      const decidedDiffers = differsOpen > 0 && effects.some((e) => e.do === "keep" && e.item === it.id && e.company === t.code);
      const hasSource = it.step.kind === "entity" ? !!plan?.source : (counted(it) ?? 1) > 0 || start !== "copy";
      const state = itemState({
        floorUnavailable: !fl, off: !!off, how, start, sameSystem: inp.sameSystem, shared,
        hasList: it.step.kind === "entity" && (!!it.step.entity.set || e.listFound === true),
        read: it.step.kind === "entity" ? e.listFound !== null || e.source !== null : true,
        loaded: loadedSet.has(key), loading: runningSet.has(key), refused: refusedSet.has(key), asks: false,
        noRecord: !!noRecord,
        plan: { hasSource, problems: plan?.problems.length ?? 0, differsOpen: decidedDiffers ? 0 : differsOpen },
      });
      void keep;
      const notGiven = !off && !handByDecision.has(it.id) && e.listFound === false ? (e.listMessage ?? "D365 did not give this list.") : null;
      views.push({
        id: it.id, module: it.module, step: it.step.id, label: it.step.label, floor: it.floor, company: t.code, kind: it.step.kind, state, how, source: plan?.source ?? null, scope,
        records: plan?.rows.length ?? 0,
        // A one-record list (parameters) has no record comparison: its single record counts as new, same or differs.
        counts: compared
          ? { new: compared.counts.new, same: compared.counts.same, differs: compared.counts.differs, left_alone: compared.counts.extra }
          : { new: one && (one.state === "new" || one.state === "fill") ? 1 : 0, same: one?.state === "same" ? 1 : 0, differs: one?.state === "differs" ? 1 : 0, left_alone: 0 },
        plan, compared, one, note: off ?? notGiven ?? (noRecord ? `Open the page once in ${t.code}` : null), unread: notGiven !== null,
        ...(plan?.leftOut ? { left_out: plan.leftOut } : {}), ...(plan?.keptForBalance ? { kept_balance: plan.keptForBalance } : {}),
      });
    }
  }
  const at = new Map(items.map((i, n) => [i.id, n]));
  views.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  const viewOf = (id: string, company: string): ItemView | undefined => views.find((v) => v.id === id && v.company === company);
  const first = targets[0]?.code ?? "";

  // ---- the cards.
  const made: Sorted[] = [];
  const seq = { n: 0 };
  const add = (sort: [number, number, number], card: Card, itemIds: string[] = []): void => {
    made.push({ sort: [sort[0], sort[1], sort[2], seq.n++], card, items: itemIds });
  };
  const addCard = add;
  const opt = (id: string, lab: string, effectsList: Effect[], words: string[], o: { sub?: string; source?: SourceKind } = {}): Option => ({ id, label: label(lab), sub: o.sub ? sub(o.sub) : undefined, source: o.source, effects: effectsList, words: words.map(lc) });
  const countsOf = (ids: readonly string[]): Partial<Record<FloorId, number>> => {
    const c: Partial<Record<FloorId, number>> = {};
    for (const id of ids) { const f = itemById.get(id)?.floor; if (f) c[f] = (c[f] ?? 0) + 1; }
    return c;
  };
  const floorSort = (f: FloorId | null): number => (f ? floorRank(f) : 0);
  const itemSort = (id: string): number => itemById.get(id)?.order ?? 0;
  const targetNames = targets.map((t) => t.code);
  const sourceName = inp.source?.code ?? "the source";

  // setup
  const s = inp.setup;
  const lists = s.lists ?? items.filter((i) => i.step.kind === "entity").length;
  const requests = lists * (1 + Math.max(1, targets.length)) + lists;
  const setup = ((): Card | null => {
    const mk = (what: string, w: { title: string; why: string }, options: Option[], o: { blocks?: boolean; later?: boolean } = {}): Card => ({
      id: `setup:build:${what}`, rule: "setup", module: "build", floor: null, company: null, title: w.title, why: w.why, options, counts: {}, records: 0, blocks: o.blocks ?? true, later: o.later ?? false, info: "setup",
    });
    if (!s.sqlReady) return mk("sql", setupText.sql(), []);
    if (!s.connected) return mk("connect", setupText.connect(), [opt("connect", "Open the connection", [{ do: "open", panel: "connection" }], ["connect", "open", "connection"])]);
    if (!targets.length) return mk("companies", setupText.companies(), [opt("companies", "Open the companies", [{ do: "open", panel: "companies" }], ["companies", "open", "company"])]);
    if (start === "copy" && !s.sourceConnected) return mk("source", setupText.source(), [opt("connect", "Open the connection", [{ do: "open", panel: "connection" }], ["connect", "open", "connection"])]);
    if (!s.read) return mk("read", setupText.read(inp.source ? inp.source.code : null, targetNames, requests, Math.max(1, Math.ceil(pacedSeconds(requests) / 60))), [opt("read", "Yes, read D365 now", [{ do: "read" }], ["yes", "read", "go"])]);
    return null;
  })();
  if (setup) {
    const refusals = (inp.load?.refusals ?? []);
    void refusals;
    return { items: views, cards: [{ ...setup }], answered: [], effects, answers: new Map() };
  }
  const needsDay = items.some((i) => "cutover" in i.step && i.step.cutover && !offReason(i) && !(i.step.on && questionOff(i.module, i.step.on)));
  if (needsDay && !s.daySet) {
    add([3, 0, 0], {
      id: "setup:build:day", rule: "setup", module: "build", floor: null, company: null, ...setupText.day(),
      options: [opt("day", "Open name and day", [{ do: "open", panel: "day" }], ["day", "date", "open"])], counts: {}, records: 0, blocks: true, later: true, info: "setup",
    });
  }

  const stale = (inp.documents ?? []).find((d) => d.questions !== inp.questionsNow && !decided.has(`reread:build:${d.id}:${inp.questionsNow}`));
  if (stale) {
    const w = rereadText.card(stale.name);
    add([-1, 0, 0], {
      id: `reread:build:${stale.id}:${inp.questionsNow}`, rule: "reread", module: "build", floor: null, company: null, ...w,
      options: [opt("again", rereadText.again, [{ do: "reread", file: stale.id }], ["read", "again", "yes"]), opt("later", rereadText.notNow, [{ do: "later" }], ["not now", "later", "no", "skip"])],
      counts: {}, records: 0, blocks: false, later: false, info: "reread",
    });
  }

  // refusals first
  for (const r of inp.load?.refusals ?? []) {
    const it = itemById.get(`${r.module}:${r.step}`);
    if (!it) continue;
    const st = it.step.kind === "entity" ? it.step : null;
    const refItem = ((): { label: string; item: string; keys: string[] } | null => {
      const refs = (st?.entity.refs ?? []).filter((x) => itemById.has(x.item));
      if (!st || !refs.length) return null;
      // The refused records as the source has them, for the values their reference fields carry.
      const refusedKeys = new Set(r.records.map((x) => x.key.toLowerCase()));
      const ownKeys = keysOfStep(st, fieldsOf(st, ev(it.id).model));
      const refused = (ev(it.id).source ?? []).filter((x) => refusedKeys.has(keyText(x, ownKeys).toLowerCase()));
      const used = (field: string): Set<string> => new Set(refused.map((x) => text(x[field]).toLowerCase()).filter(Boolean));
      // The reference D365 names: by its field, by the name of its list, or by a value of it in the message. Else the first reference.
      const said = r.records.map((x) => x.message.toLowerCase()).join(" ");
      const names = (x: (typeof refs)[number]): boolean => said.includes(x.field.toLowerCase()) || said.includes(headWord(itemById.get(x.item)?.step.label ?? ""));
      const ref = refs.find(names) ?? refs.find((x) => [...used(x.field)].some((v) => v.length > 1 && said.includes(v))) ?? refs[0];
      const ri = itemById.get(ref.item);
      if (!ri) return null;
      const rows = ev(ri.id).source ?? [];
      const rkeys = ri.step.kind === "entity" ? keysOfStep(ri.step, fieldsOf(ri.step, ev(ri.id).model)) : [];
      // Only the records the refused ones use, when they can be told; else every record of the list, as before.
      const want = used(ref.field);
      const matchOf = (x: Row): string => lc(text(x[ref.match ?? rkeys[rkeys.length - 1] ?? ""]));
      const picked = want.size ? rows.filter((x) => want.has(matchOf(x))) : [];
      return { label: ri.step.label, item: ri.id, keys: (picked.length ? picked : rows).map((x) => keyText(x, rkeys)) };
    })();
    const c = refusalCard({ module: r.module, step: r.step, item: it.id, label: it.step.label, floor: it.floor, company: r.company, refItem, records: r.records, kind: r.kind, explained: r.explained ?? null, sourceName: inp.source?.name ?? null, personal: !!st?.entity.personal });
    if (c) add([0, 0, 0], c, [it.id]);
  }

  // same
  const same = items.filter((it) => {
    if (start !== "copy" || adopted.has(it.id) || excepted.has(it.id)) return false;
    if (it.step.kind !== "entity" && it.step.kind !== "object") return false;
    if (!floorAvailable(FLOOR_BY_ID[it.floor], defs) || offReason(it)) return false;
    const e = ev(it.id);
    if ((counted(it) ?? 0) < 1 || e.doc.length || (e.file.length)) return false;
    const vs = views.filter((v) => v.id === it.id);
    if (vs.some((v) => v.how === "hand" || v.how === "checked")) return false;
    return vs.every((v) => (v.plan ? !v.plan.disagree && v.plan.problems.length === 0 : true)) && !it.def.steps.some(() => false);
  }).filter((it) => !(targets.length > 1 && it.step.kind === "object" && /master/i.test(it.step.group) && !adopted.has(it.id)));
  if (same.length) {
    const ids = same.map((i) => i.id);
    const w = sameText.all(same.length, sourceName);
    const byFloor = FLOORS.map((f) => ({ f, n: same.filter((i) => i.floor === f.id) })).filter((x) => x.n.length);
    add([2, 0, 0], {
      id: "same:build:all", rule: "same", module: "build", floor: null, company: null, ...w,
      options: [opt("yes", sameText.yes(same.length), [{ do: "adopt", items: ids, source: "d365" }], ["yes", "copy", "all", "same"], { source: "d365" })],
      look: [...byFloor.map((x) => ({ label: x.f.label, value: String(x.n.length) })), ...same.map((i) => ({ label: i.step.label, value: String(counted(i) ?? 0), item: i.id }))],
      counts: countsOf(ids), records: same.reduce((n, i) => n + (counted(i) ?? 0), 0), blocks: true, later: false, info: "same",
    }, ids);
  }
  for (const it of items.filter((i) => excepted.has(i.id) && !adopted.has(i.id) && !offReason(i))) {
    const w = sameText.one(it.step.label, sourceName);
    add([floorSort(it.floor), itemSort(it.id), 1], {
      id: `same:${it.module}:${it.step.id}`, rule: "same", module: it.module, floor: it.floor, company: null, ...w,
      options: [
        opt("yes", "Yes, copy it", [{ do: "adopt", items: [it.id], source: "d365" }], ["yes", "copy"], { source: "d365" }),
        opt("off", "Not needed", [{ do: "off", item: it.id }], ["no", "off", "skip", "not"]),
        opt("hand", "I set it up in D365", [{ do: "hand", item: it.id }], ["hand", "myself"]),
      ],
      counts: countsOf([it.id]), records: counted(it) ?? 0, blocks: true, later: true,
    }, [it.id]);
  }

  // confirm
  const docRows = (inp.docAnswers ?? []);
  const files = [...new Set(docRows.map((r) => r.file))];
  for (const file of files) {
    const id = `confirm:build:${file}`;
    if (decided.has(id)) continue;
    const rows = docRows.filter((r) => r.file === file);
    const w = confirmText.all(rows.length);
    add([4, 0, 0], {
      id, rule: "confirm", module: "build", floor: null, company: null, ...w,
      options: [opt("yes", "Yes, use them", rows.map((r) => ({ do: "answer" as const, module: r.module, key: r.key, value: r.value })), ["yes", "use", "ok"], { source: "doc" })],
      look: [...rows].sort((a, b) => Number(a.verified) - Number(b.verified)).map((r) => ({ label: `${r.module}:${r.key} = ${r.value}`, value: r.section, note: r.verified ? r.quote : `Check the quote: ${r.quote}` })),
      counts: {}, records: rows.length, blocks: true, later: false, info: "confirm",
    });
  }

  // questions
  const affectedOf = (def: ModuleDef, q: Question): { steps: StepDef[]; hand: boolean } => {
    const steps = def.steps.filter((st) => st.on === q.key || (st.kind === "entity" && (st.entity.rules ?? []).some((r) => r.question === q.key)) || (st.kind === "entity" && (st.entity.prefill ?? []).some((r) => r.when?.key === q.key || Object.values(r.values).some((v) => v.includes(`\${${q.key}}`)))) || (st.kind === "manual" && st.items.some((i) => i.on === q.key)));
    return { steps, hand: steps.length > 0 && steps.every((st) => st.kind === "manual") };
  };
  const settled = (def: ModuleDef, st: StepDef): boolean => {
    if (st.kind === "manual") return true;
    const it = itemById.get(`${def.id}:${st.id}`);
    if (!it) return true;
    if (offReason(it)) return true;
    const v = viewOf(it.id, first);
    if (v && (v.how === "hand" || v.how === "checked")) return true;
    return (counted(it) ?? 0) > 0;
  };
  const rank = (a: readonly string[], pref: string | null): Option["id"][] => (pref ? [pref, ...a.filter((x) => x !== pref)] : [...a]);
  const sourceLabel = (k: Ans["from"]): string => (k === "d365" ? sourceName : k === "doc" ? "Document" : k === "file" ? "File" : "You");
  const sourceKind = (k: Ans["from"]): SourceKind => (k === "d365" ? "d365" : k === "doc" ? "doc" : k === "file" ? "file" : "user");
  const ORDER: Ans["from"][] = ["file", "doc", "d365"];

  for (const def of available) {
    for (const q of questionsOf(def)) {
      if (q.per) continue;
      const e = eff.get(`${def.id}:${q.key}`)!;
      if (e.final?.from === "user") continue;
      if (q.when && answerOf(def.id, q.when.key) !== q.when.is) continue;
      if (q.manyTargets && targets.length < 2) continue;
      const aff = affectedOf(def, q);
      const fl = aff.steps.length ? floorOf(aff.steps[0], def.id) : ((def.steps.find((x) => x.kind !== "questions") && floorOf(def.steps.find((x) => x.kind !== "questions")!, def.id)) ?? "fnd");
      if (!floorAvailable(FLOOR_BY_ID[fl], defs)) continue;
      const first0 = aff.steps[0] ? def.steps.indexOf(aff.steps[0]) : -1;
      const sortKey: [number, number, number] = [floorSort(fl), first0 < 0 ? -1 : first0, 2];
      const affItems = aff.steps.map((x) => `${def.id}:${x.id}`);
      const k = `${def.id}:${q.key}`;
      // two sources disagree
      if (e.disagree) {
        const ordered = [...e.disagree].sort((a, b) => ORDER.indexOf(a.from) - ORDER.indexOf(b.from));
        const w = disagreeText.question(q.title ?? q.label, ordered.map((x) => `${sourceLabel(x.from)}: ${x.value}`));
        add([sortKey[0], sortKey[1], 0], {
          id: `disagree:${def.id}:${q.key}`, rule: "disagree", module: def.id, floor: fl, company: null, ...w,
          options: ordered.slice(0, 3).map((x) => opt(x.value, x.value, [{ do: "answer", module: def.id, key: q.key, value: x.value }], [x.value], { sub: sourceLabel(x.from), source: sourceKind(x.from) })),
          counts: countsOf(affItems), records: 0, blocks: true, later: true, info: "disagree",
        }, affItems);
        continue;
      }
      const always = q.ask === "always";
      const sourceAnswered = !!e.final;
      if (!always && sourceAnswered) continue;
      // nothing to ask when the item it would switch is already settled by the source
      if (!always && start === "copy" && (aff.steps.length === 0 || aff.steps.every((x) => settled(def, x)))) continue;
      const rec = ((): string | null => {
        const by = (from: Ans["from"]): string | null => e.sources.find((x) => x.from === from)?.value ?? null;
        if (start === "copy") return by("d365") ?? q.standard ?? null;
        if (start === "move") return (always ? by("file") ?? by("doc") : by("file")) ?? q.standard ?? null;
        return (always ? by("doc") : null) ?? q.standard ?? null;
      })();
      const ordered = rank(q.options, rec && q.options.includes(rec) ? rec : null);
      const w = decideText.asked(q.title ?? q.label);
      add(sortKey, {
        id: `decide:${def.id}:${q.key}`, rule: "decide", module: def.id, floor: fl, company: null, ...w,
        options: ordered.slice(0, 3).map((v) => opt(v, v, [{ do: "answer", module: def.id, key: q.key, value: v }], [v], { sub: q.subs?.[v], source: rec === v ? (start === "copy" && by0(e, "d365", v) ? "d365" : "standard") : undefined })),
        counts: countsOf(affItems.length ? affItems : []), records: 0, blocks: true, later: true, info: q.tip ?? "decide", recommended: rec !== null && q.options.includes(rec),
      }, affItems);
      void k;
    }
    // a question asked once for each company whose record has an empty required field
    for (const q of questionsOf(def).filter((x) => x.per)) {
      const item = q.per!.emptyRequired;
      const it = itemById.get(item);
      if (!it || it.step.kind !== "entity") continue;
      const fields = fieldsOf(it.step as EntityStep, ev(item).model);
      for (const t of targets) {
        const k = `${def.id}:${q.key}@${t.code}`;
        const has = inp.answers.some((a) => a.module === def.id && a.key === `${q.key}@${t.code}` && a.value !== null) || effects.some((x) => x.do === "answer" && x.module === def.id && x.key === `${q.key}@${t.code}`);
        if (has) continue;
        const there = ev(item).there[t.code]?.[0];
        if (!there) continue;
        const empty = fields.filter((f) => f.required && text(there[f.name]) === "");
        if (!empty.length) continue;
        const w = decideText.per(q.title ?? q.label, t.code);
        add([floorSort(it.floor), it.order, 2], {
          id: `decide:${def.id}:${q.key}:${t.code}`, rule: "decide", module: def.id, floor: it.floor, company: t.code, ...w,
          options: q.options.slice(0, 3).map((v) => opt(v, v, [{ do: "answer", module: def.id, key: `${q.key}@${t.code}`, value: v }], [v])),
          look: empty.map((f) => ({ label: f.label, value: "empty" })), counts: countsOf([item]), records: 0, blocks: true, later: true, info: "decide",
        }, [item]);
        void k;
      }
    }
  }

  // items: gap, split
  for (const it of items) {
    const v = viewOf(it.id, first);
    if (!v || offReason(it) || !floorAvailable(FLOOR_BY_ID[it.floor], defs)) continue;
    const st = it.step;
    if (v.plan?.disagree) {
      const ks = v.plan.disagree;
      add([floorSort(it.floor), it.order, 0], {
        id: `disagree:${it.module}:${st.id}`, rule: "disagree", module: it.module, floor: it.floor, company: null, ...disagreeText.item(st.label, ks.map((x) => (x === "d365" ? sourceName : x))),
        options: ks.slice(0, 3).map((x) => opt(x, x === "d365" ? sourceName : x[0].toUpperCase() + x.slice(1), [{ do: "adopt", items: [it.id], source: x }], [x], { source: x })),
        counts: countsOf([it.id]), records: 0, blocks: true, later: true, info: "disagree",
      }, [it.id]);
      continue;
    }
    if (start !== "copy" && st.kind === "entity" && !v.source && v.how !== "hand" && v.how !== "checked" && !adopted.has(it.id)) {
      const e = ev(it.id);
      const hasList = !!st.entity.set || e.listFound === true;
      if (hasList) {
        const std = e.standard.length > 0 || (st.entity.prefill ?? []).length > 0;
        const w = gapText.item(st.label);
        const options: Option[] = [
          ...(std ? [opt("standard", gapText.standard, [{ do: "adopt", items: [it.id], source: "standard" }], ["standard", "default", "yes"], { source: "standard" })] : []),
          opt("file", gapText.file, [{ do: "open", panel: "files" }], ["file", "drop", "upload"]),
          opt("hand", gapText.hand, [{ do: "hand", item: it.id }], ["hand", "myself"]),
          opt("off", gapText.off, [{ do: "off", item: it.id }], ["off", "not", "skip", "no"]),
        ];
        add([floorSort(it.floor), it.order, 2], { id: `gap:${it.module}:${st.id}`, rule: "gap", module: it.module, floor: it.floor, company: null, ...w, options, counts: countsOf([it.id]), records: 0, blocks: true, later: true, info: "gap", recommended: std }, [it.id]);
      }
    }
    if (targets.length >= 2 && ((st.kind === "object" && /master/i.test(st.group) && !adopted.has(it.id)) || (st.kind === "entity" && st.entity.splits)) && !effects.some((x) => x.do === "assign" && x.item === it.id)) {
      const rows = ev(it.id).sample ?? ev(it.id).source ?? [];
      // A field whose values name the new companies comes first, even when one value is a stray.
      const hits = (c: { vals: string[] }): number => c.vals.filter((x) => targets.some((t) => lc(t.code) === lc(x) || lc(t.name) === lc(x))).length;
      const cands = rows.length ? [...new Set(rows.flatMap((r) => Object.keys(r)))].map((f) => ({ f, vals: distinct(rows, f) })).filter((c) => c.vals.length >= 2 && c.vals.length <= 8).sort((a, b) => hits(b) - hits(a) || a.vals.length - b.vals.length).slice(0, 2) : [];
      const match = (c: { vals: string[] }): boolean => c.vals.every((x) => targets.some((t) => lc(t.code) === lc(x) || lc(t.name) === lc(x)));
      const mapOf = (vals: string[]): Record<string, string[]> => Object.fromEntries(vals.map((x) => [x, targets.filter((t) => lc(t.code) === lc(x) || lc(t.name) === lc(x)).map((t) => t.code)]));
      const fieldOpts = cands.map((c) => opt(`f:${c.f}`, c.f, [{ do: "assign", item: it.id, by: { field: c.f, map: mapOf(c.vals) } }], [c.f], { sub: `${c.vals.length} different values` }));
      const all = opt("all", splitText.all, [{ do: "assign", item: it.id, by: "all" }], ["all", "everyone", "every"]);
      const rec = cands.find(match);
      const options = rec ? [fieldOpts[cands.indexOf(rec)], all, ...fieldOpts.filter((x) => x !== fieldOpts[cands.indexOf(rec)])] : [all, ...fieldOpts];
      add([floorSort(it.floor), it.order, 3], { id: `split:${it.module}:${st.id}`, rule: "split", module: it.module, floor: it.floor, company: null, ...splitText.item(st.label), options: options.slice(0, 3), counts: countsOf([it.id]), records: counted(it) ?? 0, blocks: true, later: true, info: "split" }, [it.id]);
    }
  }

  // finished projects: one question, asked while some could be left out.
  const prj = itemById.get(LEAVE_ITEM);
  if (start === "copy" && prj?.step.kind === "entity" && prj.step.entity.leaveOut && !offReason(prj) && floorAvailable(FLOOR_BY_ID[prj.floor], defs)) {
    const { field, values } = prj.step.entity.leaveOut;
    const rows = ev(prj.id).source ?? [];
    const keys = keysOfStep(prj.step, fieldsOf(prj.step, ev(prj.id).model));
    const open = (r: Row): boolean => !money.has(lc(keyText(r, keys)));
    const stages = distinct(rows.filter(open), field);
    const usual = stages.filter((x) => values.some((v) => lc(v) === lc(x)));
    // No usual word anywhere: a person is asked which stage means finished, unless there is only one stage.
    const asked = usual.length ? usual : stages.length > 1 ? stages.slice(0, 2) : [];
    const gone = rows.filter((r) => open(r) && asked.some((x) => lc(x) === lc(text(r[field]))));
    if (gone.length) {
      const all: Option = opt("bring", "Bring all", [{ do: "later" }], ["bring", "all", "no", "keep"]);
      const leave = (id: string, name: string, stagesOut: string[]): Option => opt(id, name, [{ do: "leaveOut", item: prj.id, values: stagesOut }], ["leave", "out", "yes"]);
      const options = usual.length ? [leave("yes", "Leave out", usual), all] : [...asked.map((x, i) => leave(`s${i}`, `Leave out "${x}"`, [x])), all];
      add([floorSort(prj.floor), prj.order, 3], {
        id: `finished:${prj.module}:${prj.step.id}`, rule: "finished", module: prj.module, floor: prj.floor, company: null,
        ...(usual.length ? finishedText.some(gone.length, usual.join(", ")) : finishedText.which()),
        options: options.slice(0, 3),
        ...(usual.length ? { look: gone.slice(0, 200).map((r) => ({ label: `${keyText(r, keys)} ${text(r.ProjectName)}`.trim(), value: text(r[field]), item: keyText(r, keys) })) } : {}),
        counts: countsOf([prj.id]), records: gone.length, blocks: true, later: true, info: "finished", ...(usual.length ? {} : { recommended: false }),
      }, [prj.id]);
    }
  }

  // fix, differs, shared
  const fixSeen = new Set<string>();
  for (const it of items) {
    if (it.step.kind !== "entity" || offReason(it) || !floorAvailable(FLOOR_BY_ID[it.floor], defs)) continue;
    const step = it.step as EntityStep;
    for (const t of targets) {
      const v = viewOf(it.id, t.code);
      if (!v?.plan?.source || v.how === "hand" || v.how === "checked") continue;
      if (start === "copy" && v.scope === "shared" && inp.sameSystem) continue;
      const groups = new Map<string, PlanProblem[]>();
      for (const p of v.plan.problems) {
        const perCo = p.kind === "per_company";
        const id = `fix:${it.module}:${step.id}:${p.field}:${p.kind}${perCo ? `:${t.code}` : ""}`;
        groups.set(id, [...(groups.get(id) ?? []), p]);
      }
      for (const [id, ps] of groups) {
        if (fixSeen.has(id) || decided.has(id)) continue;
        fixSeen.add(id);
        const p0 = ps[0];
        const field = v.plan ? (fieldsOf(step, ev(it.id).model).find((f) => f.name === p0.field) ?? null) : null;
        const keys = ps.map((p) => p.key);
        const n = ps.length;
        const itemName = step.label;
        const fname = field?.label ?? p0.label;
        const skip = opt("skip", `Leave these ${n} out`, [{ do: "skip", item: it.id, keys }], ["skip", "leave", "out", "no"]);
        const base = { id, rule: "fix" as CardRule, module: it.module, floor: it.floor, company: p0.kind === "per_company" ? t.code : null, counts: countsOf([it.id]), records: n, blocks: true, later: true, info: "fix" };
        const at: [number, number, number] = [floorSort(it.floor), it.order, 4];
        // A masked field's values never reach a card: no typed-in value, no option named after a value, the look inside shows the last characters.
        const add = (sort: [number, number, number], card: Card, itemIds: string[] = []): void => addCard(sort, !isMasked(step, p0.field) ? card : {
          ...card, edit: undefined, options: card.options.filter((o) => !o.id.startsWith("v:") && !o.id.startsWith("u:") && o.id !== "use"), ...(card.look ? { look: card.look.map((l) => ({ ...l, value: maskValue(l.value) })) } : {}),
        }, itemIds);
        // A field the new company may leave empty, with the fields that go with it (no number sequence: no automatic numbers).
        const also = step.entity.mayBeEmpty?.[p0.field];
        const none = also ? opt("empty", fixText.leaveEmpty, [p0.field, ...Object.keys(also)].map((f): Effect => ({ do: "set", item: it.id, keys, field: f, value: f === p0.field ? "" : also[f] })), ["empty", "none", "no"]) : null;
        if (p0.kind === "waits") {
          const by = p0.item ? itemById.get(p0.item)?.step.label ?? p0.item : "another item";
          add(at, { ...base, ...fixText.waits(itemName, by), options: [opt("read", "Yes, read D365 now", [{ do: "read" }], ["yes", "read", "go"]), opt("hand", "I set it up in D365", [{ do: "hand", item: it.id }], ["hand", "myself"])] }, [it.id]);
        } else if (p0.kind === "long") {
          const max = field?.max ?? 0;
          const w = fixText.long(n, fname, max);
          if (n === 1) add(at, { ...base, ...w, edit: { item: it.id, key: p0.key, field: p0.field, label: fname, value: cutAtWord(p0.value, max), max }, options: [opt("use", "Use this short version", [{ do: "set", item: it.id, keys: [p0.key], field: p0.field, value: cutAtWord(p0.value, max) }], ["use", "yes", "ok"]), opt("skip", "Leave it out", [{ do: "skip", item: it.id, keys }], ["skip", "leave", "out"])] }, [it.id]);
          else add(at, { ...base, ...w, options: [opt("cut", fixText.cut(max), [{ do: "set", item: it.id, keys, field: p0.field, value: { cut: max } }], ["cut", "short", "yes"]), skip], look: ps.slice(0, 20).map((p) => ({ label: p.key, value: p.value })) }, [it.id]);
        } else if (p0.kind === "empty") {
          const counts = new Map<string, number>();
          for (const r of v.plan.rows) { const x = text(r[p0.field]); if (x) counts.set(x, (counts.get(x) ?? 0) + 1); }
          const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
          add(at, { ...base, ...fixText.empty(n, itemName, fname), options: [...top.map((val) => opt(`v:${val}`, val, [{ do: "set", item: it.id, keys, field: p0.field, value: val }], [val])), skip].slice(0, 3) }, [it.id]);
        } else if (p0.kind === "duplicate") {
          add(at, { ...base, ...fixText.duplicate(n, itemName), options: [opt("first", "Keep the first of each", [{ do: "skip", item: it.id, keys: [...new Set(keys)], later: true }], ["first", "keep", "yes"]), opt("none", "Leave them all out", [{ do: "skip", item: it.id, keys: [...new Set(keys)] }], ["none", "all", "out"])] }, [it.id]);
        } else if (p0.kind === "type") {
          add(at, { ...base, ...fixText.type(n, fname, field?.type ?? "value"), options: [skip] }, [it.id]);
        } else if (p0.kind === "unmapped") {
          const lastAssign = [...effects].reverse().find((x) => x.do === "assign" && x.item === it.id);
          const by = lastAssign && lastAssign.do === "assign" && lastAssign.by !== "all" ? lastAssign.by : null;
          const every = by ? opt("every", "Put them in every company", [{ do: "assign", item: it.id, by: { field: by.field, map: { ...by.map, ...Object.fromEntries([...new Set(ps.map((p) => p.value))].map((val) => [val, targets.map((x) => x.code)])) } } }], ["every", "all", "yes"]) : null;
          add(at, { ...base, ...fixText.unmapped(n, itemName), options: [...(every ? [every] : []), skip], look: ps.slice(0, 20).map((p) => ({ label: p.key, value: p.value })) }, [it.id]);
        } else if (p0.kind === "account") {
          const toMap = itemById.has(ACCOUNT_MAP_ITEM) ? [opt("map", fixText.addToMap, [{ do: "open", panel: "item", item: ACCOUNT_MAP_ITEM }], ["map", "add", "file"])] : [];
          add(at, { ...base, ...fixText.account(n, itemName, fname), options: [...toMap, skip, opt("hand", "I set it up in D365", [{ do: "hand", item: it.id }], ["hand", "myself"])].slice(0, 3), look: ps.slice(0, 20).map((p) => ({ label: p.key, value: p.value })), recommended: false }, [it.id]);
        } else if (p0.kind === "per_company") {
          const proposal = ps.map((p) => ({ key: p.key, value: `${t.code}-${p.value}`.slice(0, field?.max ?? 20) }));
          const ref = (step.entity.refs ?? []).find((r) => r.field === p0.field);
          const there = ref ? known(t.code)(ref.item, ref.match ?? null) : null;
          const exists = !!there && proposal.every((x) => [...there].some((v) => lc(v) === lc(x.value)));
          const use = proposal.map((x) => opt(`u:${x.key}`, `Use ${x.value}`, [{ do: "set", item: it.id, keys: [x.key], field: p0.field, value: x.value }], ["use", "yes"])).slice(0, 1);
          const empty = none && !exists;
          add(at, { ...base, ...(empty ? fixText.per_company_empty(fname, t.code) : fixText.per_company(fname, t.code)), options: [...(empty ? [none] : []), ...use, ...(none && !empty ? [none] : []), skip].slice(0, 3), look: proposal.map((x) => ({ label: x.key, value: x.value })) }, [it.id]);
        } else {
          const refIt = p0.item ? itemById.get(p0.item) : undefined;
          const have = refIt?.step.kind === "entity" ? (ev(refIt.id).source ?? []) : [];
          const rk = refIt?.step.kind === "entity" ? keysOfStep(refIt.step, fieldsOf(refIt.step, ev(refIt.id).model)) : [];
          const wanted = new Set(ps.map((p) => lc(p.value)));
          const wantKeys = have.filter((r) => wanted.has(lc(text(r[rk[rk.length - 1] ?? ""])))).map((r) => keyText(r, rk));
          const bring = refIt && wantKeys.length ? [opt("add", "Bring them too", [{ do: "add", item: refIt.id, keys: wantKeys, from: "d365" }], ["add", "bring", "yes"], { source: "d365" })] : [];
          add(at, { ...base, ...(none ? fixText.per_company_empty(fname, t.code) : fixText.ref(n, itemName, refIt?.step.label ?? "records")), options: [...(none ? [none] : []), ...bring, skip, opt("hand", "I set it up in D365", [{ do: "hand", item: it.id }], ["hand", "myself"])].slice(0, 3) }, [it.id]);
        }
      }
      // differs
      const dId = `differs:${it.module}:${step.id}:${t.code}`;
      const nd = (v.compared?.counts.differs ?? 0) + (v.one?.differs.length ? 1 : 0);
      const keptAlready = effects.some((x) => x.do === "keep" && x.item === it.id && x.company === t.code);
      if (nd > 0 && !keptAlready && !decided.has(dId)) {
        const w = differsText.item(t.code, nd, step.label);
        const shown = (f: string, v: string): string => (isMasked(step, f) ? maskValue(v) : v);
        const look = (v.compared?.rows ?? []).filter((r) => r.state === "differs").slice(0, 20).flatMap((r) => r.differs.map((f) => ({ label: `${r.key} · ${f}`, value: shown(f, text(ev(it.id).there[t.code]?.find((x) => keyText(x, keysOfStep(step, fieldsOf(step, ev(it.id).model))) === r.key)?.[f])), note: shown(f, text(r.row[f])) })));
        add([floorSort(it.floor), it.order, 5], {
          id: dId, rule: "differs", module: it.module, floor: it.floor, company: t.code, ...w, why: v.scope === "shared" ? "This changes it for every company in D365. Nothing changes unless you choose the source." : w.why,
          options: [opt("d365", differsText.keep(t.code), [{ do: "keep", item: it.id, company: t.code, side: "d365" }], ["keep", "there", "yes", "d365"]), opt("plan", differsText.use(sourceName), [{ do: "keep", item: it.id, company: t.code, side: "plan" }], ["use", "source", "plan", "change"], { source: "d365" })],
          look, counts: countsOf([it.id]), records: nd, blocks: true, later: true, info: "differs",
        }, [it.id]);
      }
    }
  }
  const sharedNew = items.filter((it) => {
    if (it.step.kind !== "entity" || adopted.has(it.id) || offReason(it)) return false;
    if (start === "copy" && inp.sameSystem) return false;
    const v = viewOf(it.id, first);
    return v?.scope === "shared" && (v.compared?.counts.new ?? 0) > 0 && v.how !== "hand" && v.how !== "checked";
  });
  if (sharedNew.length && !decided.has("shared:build:new")) {
    const n = sharedNew.reduce((x, it) => x + (viewOf(it.id, first)?.compared?.counts.new ?? 0), 0);
    add([6, 0, 0], {
      id: "shared:build:new", rule: "shared", module: "build", floor: null, company: null, ...sharedText.all(n),
      options: [
        opt("yes", "Yes, add them", [{ do: "adopt", items: sharedNew.map((i) => i.id), source: "d365" }], ["yes", "add"]),
        opt("no", "No, leave them out", sharedNew.flatMap((it) => (viewOf(it.id, first)?.compared?.rows ?? []).filter((r) => r.state === "new").length ? [{ do: "skip" as const, item: it.id, keys: (viewOf(it.id, first)?.compared?.rows ?? []).filter((r) => r.state === "new").map((r) => r.key) }] : []), ["no", "leave", "out"]),
      ],
      look: sharedNew.map((i) => ({ label: i.step.label, value: String(viewOf(i.id, first)?.compared?.counts.new ?? 0), item: i.id })),
      counts: countsOf(sharedNew.map((i) => i.id)), records: n, blocks: true, later: true, info: "shared",
    }, sharedNew.map((i) => i.id));
  }

  // context: before the first numbered record goes to a company, who the connection writes as and in which company it works is shown and confirmed.
  // D365 takes a new number from the sequence of the company the session works in, not of the company in the record; nothing here goes on silently.
  if (s.read) {
    const f = inp.context ?? null;
    for (const t of targets) {
      const numbered = items.filter((it) => it.step.kind === "entity" && !!it.step.entity.numbered && !offReason(it)).filter((it) => {
        const v = viewOf(it.id, t.code);
        return !!v && v.records > 0 && v.how !== "hand" && v.how !== "checked" && !["loaded", "off", "na", "shared"].includes(v.state);
      });
      if (!numbered.length) continue;
      const seqs = [...new Map(numbered.map((it) => { const n = (it.step as EntityStep).entity.numbered!; return [n.sequence, n.label] as const; })).entries()];
      const state = contextState(f, t.code);
      const yes = opt("yes", contextText.yes, [{ do: "ack" }], ["yes", "go", "on", "ok"]);
      const again = opt("again", contextText.again, [{ do: "recheck" }], ["again", "read", "check"]);
      const w = state === "same" ? contextText.same(t.code)
        : state === "differs" ? contextText.differs(f!.company!, t.code)
        : contextText.unknown(t.code, f ? `It could not be read: ${f.message ?? "D365 did not say why."}` : "It is not read yet.");
      const options = state === "same" ? [yes, again]
        : state === "differs" ? [again, opt("accept", contextText.accept, [{ do: "ack" }], ["anyway", "accept", "know"])]
        : [again, opt("checked", contextText.checked, [{ do: "ack" }], ["checked", "hand", "myself"])];
      const look = [
        { label: contextText.user, value: f?.user ?? contextText.notRead },
        { label: contextText.works, value: f?.company ?? contextText.notRead },
        { label: contextText.target, value: t.code },
        ...seqs.map(([code, name]) => { const x = f?.sequences[t.code.toUpperCase()]?.[code]; return { label: contextText.sequence(name), value: x?.code ?? (f ? "none" : contextText.notRead), note: contextText.manual(x?.manual ?? null) }; }),
        ...numbered.map((it) => ({ label: it.step.label, value: String(viewOf(it.id, t.code)?.records ?? 0), item: it.id })),
      ];
      add([floorSort(numbered[0].floor), 9999, 0], {
        id: `context:build:${t.code}:${contextMark(f, t.code, seqs.map(([code]) => code))}`, rule: "context", module: "build", floor: null, company: t.code, ...w,
        options, look, counts: countsOf(numbered.map((i) => i.id)), records: 0, blocks: true, later: false, info: "context", ...(state === "same" || state === "differs" ? {} : { recommended: false }),
      }, numbered.map((i) => i.id));
    }
  }

  // after the load: by hand, next company, sign-off, done
  const L = inp.load;
  const loadedCos = new Set(L?.companies ?? []);
  const cur = targets.find((t) => loadedCos.has(t.code));
  if (cur && (L?.handOpen ?? 0) > 0) {
    add([8, 0, 0], { id: "hand:build:list", rule: "hand", module: "build", floor: null, company: null, ...handText.list(L!.handOpen!), options: [opt("show", "Show the list", [{ do: "open", panel: "hand" }], ["show", "list", "open"]), opt("later", "Carry on, I do these later", [{ do: "later" }], ["later", "carry", "on", "skip"])], counts: {}, records: L!.handOpen!, blocks: false, later: false, info: "hand" });
  }
  const notYet = targets.filter((t) => !loadedCos.has(t.code));
  if (cur && notYet.length) {
    const nx = notYet[0];
    add([8, 1, 0], { id: `next:build:${nx.code}`, rule: "next", module: "build", floor: null, company: nx.code, ...flowText.next(cur.code, nx.code), options: [opt("go", `Start ${nx.code}`, [{ do: "company", code: nx.code }], ["yes", "start", "next", "go"])], counts: {}, records: 0, blocks: false, later: false, info: "next" });
  } else if (cur && !notYet.length && L?.compared && !L.signed) {
    add([8, 2, 0], { id: "signoff:build:all", rule: "signoff", module: "build", floor: null, company: null, ...flowText.signoff(L.handOpen ?? 0), options: [opt("sign", "Sign off", [{ do: "sign" }], ["sign", "yes", "off"])], counts: {}, records: 0, blocks: false, later: false, info: "signoff" });
  } else if (cur && !notYet.length && L?.signed) {
    add([8, 3, 0], { id: "done:build:all", rule: "done", module: "build", floor: null, company: null, ...flowText.done(), options: [opt("ok", "Close", [], ["ok", "close"])], counts: {}, records: 0, blocks: false, later: false, info: "done" });
  }

  // order
  const rank0 = (m: Sorted): [number, number, number, number] => {
    const c = m.card;
    if (c.rule === "refusal") return [0, 0, 0, m.sort[3]];
    if (laterRank.has(c.id)) return [7, laterRank.get(c.id)!, 0, 0];
    return m.sort;
  };
  const cards = made
    .filter((m) => !decided.has(m.card.id) || m.card.rule === "refusal")
    .map((m) => ({ ...m, key: rank0(m) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.key[3] - b.key[3])
    .map((m) => m.card);

  // items that an open card covers ask; the state is then recomputed
  const covered = new Set(made.filter((m) => cards.includes(m.card)).flatMap((m) => m.items));
  const fixed = views.map((v) => (covered.has(v.id) && (v.state === "ready") ? { ...v, state: "asks" as ItemState } : v));
  void sameLater;
  return { items: fixed, cards, answered: [...decided.keys()], effects, answers: new Map([...finals].map(([k, a]) => [k, { value: a.value, from: a.from }])) };
}

const sameLater = 0;
const by0 = (e: { sources: { value: string; from: string }[] }, from: string, v: string): boolean => e.sources.some((x) => x.from === from && x.value === v);

export const cardsOf = (inp: CardsInput): Card[] => buildPicture(inp).cards;
