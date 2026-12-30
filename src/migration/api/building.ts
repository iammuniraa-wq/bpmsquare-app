import type { JobRow, ProjectRow } from "../contract";
import type { BuildingView, FloorCard, FloorView, ItemDetail, RecordState, SayResult } from "../modules/buildingView";
import { currentJob, loadBuilding, startOf, type Built } from "../modules/buildInput";
import { resolveEffects, type Card, type Effect } from "../modules/cards";
import type { DecisionDetail } from "../modules/cardTypes";
import { keysOfStep } from "../modules/plan";
import { fieldsOf } from "../modules/entity";
import { FLOORS, FLOOR_BY_ID, floorAvailable, isFloorId, type FloorId } from "../modules/floors";
import { holdsFloors, mayLoad } from "../modules/loadPlan";
import { say } from "../modules/say";
import { floorCounts } from "../modules/state";
import type { StoredDecision } from "../modules/store";
import { planContextRead, planReading } from "../runner/evidence";
import { closeGates } from "../modules/gate";
import { isMasked, maskRow, maskValue } from "../modules/mask";
import { understand } from "../modules/buildingAi";
import { signoffCompared } from "./signoff";
import { rereadFile } from "./modules";
import { LoadError, startLoad as start } from "../runner/buildingLoad";
import { holdsSignOff } from "../modules/buildInput";
import { MIN_REASON } from "../modules/recon";
import type { FileRow } from "../modules/store";

import type { ApiDeps } from "./deps";
import { assertEditable, assertOpen, projectOf, runningRun } from "./guard";
import { ApiError, bool, obj, readJson, str } from "./http";

// The routes of the building (section 9 of docs/design/migration-2050.md). Nothing here calls D365: a reading is a job, and the view only shows what the jobs kept.

const MAX_TEXT = 200;
const MAX_ROWS = 200;
const MAX_LIST = 200;

const modulesOf = (deps: ApiDeps) => {
  if (!deps.modules) throw new ApiError(503, "The modules are not available");
  return deps.modules;
};
async function build(deps: ApiDeps, p: ProjectRow, o: { compared?: boolean; without?: string } = {}): Promise<Built> {
  const canRead = deps.ai && deps.readDocument && deps.staging && p.stage !== "live" && p.stage !== "cleared" ? async () => (deps.aiOn ? deps.aiOn() : true) : undefined;
  const first = await loadBuilding({ store: deps.store, modules: modulesOf(deps), now: deps.now }, p, { ...o, canRead });
  // The comparisons are made only when the sign-off card could show: every company is loaded and nobody signed yet.
  const load = first.input.load;
  if (o.compared !== undefined || !load || load.signed || !first.targets.length || first.targets.some((t) => !(load.companies ?? []).includes(t.code))) return first;
  if (!(await signoffCompared(deps, p))) return first;
  return loadBuilding({ store: deps.store, modules: modulesOf(deps), now: deps.now }, p, { ...o, canRead, compared: true });
}
async function startLoad(deps: ApiDeps, p: ProjectRow, o: { company: string; system: "test" | "live"; retry?: boolean; floors?: FloorId[] }): Promise<void> {
  try {
    await start({ ...deps, supports: (object) => deps.runner.targets[p.target_type].supports(object) }, p, o);
  } catch (e) {
    if (e instanceof LoadError) throw new ApiError(e.status, e.message);
    throw e;
  }
}
const label = (p: ProjectRow): string => `${p.ref} ${p.name}`;

/** The key a decision is stored under: the question's own key for a "decide" card, else "c:" + the card. */
const keyOf = (card: Card): string => (card.rule === "decide" ? card.id.split(":").slice(2).join(":") : `c:${card.id}`);
const isRefusalCard = (card: Pick<Card, "rule">): boolean => card.rule === "refusal";

function itemsOf(effects: readonly Effect[] | undefined): string[] {
  const out: string[] = [];
  for (const e of effects ?? []) {
    if (e.do === "adopt" || e.do === "except") out.push(...e.items);
    else if ("item" in e) out.push(e.item);
  }
  return out;
}

/** The newest decision a person may take back: an answer (not a card put off, not a refusal), whose items are not loaded or loading. */
function undoable(b: Built): StoredDecision | null {
  const answered = b.stored.filter((d) => d.value !== null && !/@\d+$/.test(d.key));
  const last = answered[answered.length - 1];
  if (!last) return null;
  const touched = new Set(itemsOf(last.detail?.effects));
  if (b.picture.items.some((i) => touched.has(i.id) && (i.state === "loaded" || i.state === "loading"))) return null;
  return last;
}

/** The stored answer of a card, when it is one that may still be changed: its items are not in D365 yet. */
function answeredCard(b: Built, cardId: string): StoredDecision | null {
  const d = b.stored.find((x) => x.value !== null && !/@\d+$/.test(x.key) && (x.key.startsWith("c:") ? x.key.slice(2) : `decide:${x.module}:${x.key}`) === cardId);
  return d ?? null;
}
const inD365 = (b: Built, d: StoredDecision): boolean => {
  const touched = new Set(itemsOf(d.detail?.effects));
  return b.picture.items.some((i) => touched.has(i.id) && (i.state === "loaded" || i.state === "loading"));
};

function floorCard(b: Built, id: FloorId, company: string | null): FloorCard {
  const f = FLOOR_BY_ID[id];
  const available = floorAvailable(f, b.defs);
  const mine = b.picture.items.filter((i) => i.floor === id && i.company === (company ?? i.company));
  const held = (i: { module: string; step: string }): boolean => { const s = b.defs.find((d) => d.id === i.module)?.steps.find((x) => x.id === i.step); return s?.kind === "entity" && !!s.entity.held; };
  const n = floorCounts(mine.map((i) => ({ state: i.state, there: held(i) })));
  const open = b.picture.cards.filter((c) => c.floor === id).length;
  const states = mine.map((i) => i.state);
  const state: FloorCard["state"] = !available ? "na"
    : n.total === 0 ? "empty"
    : states.includes("refused") ? "refused"
    : states.includes("loading") ? "loading"
    : n.loaded === n.total ? "loaded"
    : n.ready === n.total && open === 0 ? "ready"
    : "filling";
  const blocked = b.picture.cards.some((c) => c.blocks && holdsFloors(c, [id]));
  const may_load = available && !!company && !b.pending && !b.run && b.reading.state !== "none" && b.reading.state !== "reading" && b.reading.state !== "waiting" && !blocked && mayLoad(mine);
  return { id, label: f.label, short: f.short, level: f.level, lane: f.lane, available, total: n.total, ready: n.ready, loaded: n.loaded, open, hand: n.hand, state, may_load };
}

const companyOf = (b: Built, wanted: string | null | undefined): string | null => {
  if (wanted && b.targets.some((t) => t.code === wanted)) return wanted;
  const loaded = new Set(b.input.load?.companies ?? []);
  return (b.targets.find((t) => !loaded.has(t.code)) ?? b.targets[0])?.code ?? null;
};

function whyNot(b: Built, company: string | null, may: boolean): string | null {
  if (may) return null;
  if (b.pending) return "Run the database update first.";
  if (b.run) return "A load is going.";
  if (!company) return "Choose a company first.";
  if (b.reading.state === "none" || b.reading.state === "reading" || b.reading.state === "waiting") return "D365 has not been read yet.";
  if (b.picture.cards.some((c) => c.blocks)) return "Answer the open question first.";
  return "Nothing is ready to load.";
}

export async function viewOf(deps: ApiDeps, p: ProjectRow, o: { company?: string | null; card?: string | null } = {}): Promise<BuildingView> {
  const b = await build(deps, p);
  const company = companyOf(b, o.company);
  const mine = b.picture.items.filter((i) => i.company === (company ?? i.company));
  let wanted = o.card ? b.picture.cards.find((c) => c.id === o.card) : undefined;
  if (o.card && !wanted) {
    const old = answeredCard(b, o.card);
    if (old && !inD365(b, old)) wanted = (await build(deps, p, { without: o.card })).picture.cards.find((c) => c.id === o.card);
  }
  const next = b.reading.state === "reading" || b.reading.state === "waiting" ? undefined : wanted ?? b.picture.cards[0];
  const may = !b.pending && !b.run && !!company && b.reading.state !== "reading" && b.reading.state !== "waiting" && !b.picture.cards.some((c) => c.blocks) && mayLoad(mine);
  const counted = mine.filter((i) => i.state !== "na" && i.state !== "off" && i.state !== "hand" && i.state !== "checked");
  const done = new Set(b.input.load?.companies ?? []);
  const last = b.run ?? null;
  const job = currentJob(b.jobs, last);
  const objectItem = (object: string | null | undefined): string | null => (object ? b.defs.flatMap((d) => d.steps.filter((x) => x.kind === "object" && x.object === object).map((x) => `${d.id}:${x.id}`))[0] ?? null : null);
  // The item the run is on. A job that only reads the new system (target values) names none, so the screen shows the next one that does.
  const named = (j: JobRow): string | null => (j.kind === "item" && (j.state as { module?: string; step?: string }).module && (j.state as { step?: string }).step ? `${(j.state as { module: string }).module}:${(j.state as { step: string }).step}` : j.kind === "load" || j.kind === "check" ? objectItem(j.object) : null);
  const itemId = job ? named(job) ?? b.jobs.filter((j) => j.run_id === last?.id && (j.status === "leased" || j.status === "queued") && j.seq > job.seq).sort((x, y) => x.seq - y.seq).map(named).find((x) => x !== null) ?? null : null;
  // A leased job's time is its lease. Only a job that went back to the queue with a time ahead is waiting for D365.
  const wait = job && job.status === "queued" ? Math.ceil((Date.parse(job.not_before) - deps.now().getTime()) / 1000) : 0;
  const undo = undoable(b);
  return {
    project: { id: p.id, name: p.name, start: startOf(p), stage: p.stage },
    source: b.source,
    companies: b.targets.map((t) => ({ code: t.code, name: t.name, loaded: done.has(t.code) })),
    company,
    system: b.system,
    floors: FLOORS.map((f) => floorCard(b, f.id, company)),
    total: counted.length, ready: counted.filter((i) => ["ready", "loading", "loaded", "shared"].includes(i.state)).length, loaded: counted.filter((i) => i.state === "loaded" || i.state === "shared").length,
    card: next ? { ...next, recommended: next.recommended !== false } : null,
    dots: { answered: b.picture.answered.length, open: b.picture.cards.length },
    undo: undo ? { label: undo.detail?.label ?? undo.value ?? "the last answer" } : null,
    reading: b.reading,
    run: last ? { id: last.id, state: wait > 0 ? "waiting" : "running", floor: itemId ? (b.picture.items.find((i) => i.id === itemId)?.floor ?? null) : null, item: itemId, wait_s: wait > 0 ? wait : null } : null,
    may_load: may,
    why_not: whyNot(b, company, may),
    hand_open: b.hand.filter(holdsSignOff).length,
    ai: !!deps.ai,
    needs_update: b.pending,
  };
}

export async function getBuilding(deps: ApiDeps, id: string, url: URL): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  return viewOf(deps, p, { company: url.searchParams.get("company"), card: url.searchParams.get("card") });
}

/** Plans the reading of D365: one job per list, bottom floor first. Reading never writes. */
export async function read(deps: ApiDeps, id: string, request: Request): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A load is going. Stop it before reading again");
  const body: Record<string, unknown> = await readJson(request).catch(() => ({}));
  const modules = modulesOf(deps);
  if ((await modules.pending(p.id)) !== null) throw new ApiError(409, "Run the database update first");
  const systems = await deps.store.systems(p.id);
  const need = systems.find((s) => s.role === (p.stage === "signed_off" || p.stage === "live" ? "target_live" : "target_test"));
  if (!need || need.status !== "ok") throw new ApiError(422, "Connect and test the new system first");
  // A floor given reads only its lists: one new list need not wait for the whole company to be read again.
  const floors = floorsOf(body.floors);
  await planReading(deps.store, modules, p, { again: body.again === true, at: deps.now().toISOString(), ...(floors ? { floors } : {}) });
  return viewOf(deps, p);
}

// ---- the answer ------------------------------------------------------------------------------------------------------------------------

const strList = (v: unknown, label: string): string[] | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > MAX_LIST || v.some((x) => typeof x !== "string" || x.length > 120)) throw new ApiError(422, `${label} is not valid`);
  return v as string[];
};

async function backToTesting(deps: ApiDeps, p: ProjectRow): Promise<void> {
  if (p.stage === "signed_off") await deps.store.updateProject(p.id, { stage: "testing", signed_off_by: null, signed_off_at: null, signed_off_run: null });
}

/** The building signs off on its own gates: every company loaded in test and every comparison made, which is what puts the sign-off card on the screen. */
async function signBuilding(deps: ApiDeps, p: ProjectRow, b: Built): Promise<void> {
  if (p.stage === "live" || p.stage === "cleared") throw new ApiError(409, "This migration can no longer be signed off");
  if (!b.picture.cards.some((c) => c.rule === "signoff")) throw new ApiError(409, "Load every company and compare the totals first");
  const run = [...(await deps.store.runs(p.id))].filter((r) => r.kind === "test" && r.status === "done").sort((x, y) => y.no - x.no)[0];
  await deps.store.updateProject(p.id, { stage: "signed_off", signed_off_by: deps.userId, signed_off_at: deps.now().toISOString(), signed_off_run: run?.id ?? null });
  await deps.audit({ id: p.id, label: label(p), action: "update", note: "Signed off" });
}

async function closeRead(deps: ApiDeps, p: ProjectRow, b: Built): Promise<void> {
  for (const id of await closeGates(modulesOf(deps), p.id, b.defs)) {
    const [m, st] = id.split(":");
    const lbl = b.defs.find((d) => d.id === m)?.steps.find((x) => x.id === st)?.label ?? id;
    await deps.audit({ id: p.id, label: label(p), action: "update", note: `Deleted what was read of ${lbl}` });
  }
}

async function apply(deps: ApiDeps, p: ProjectRow, b: Built, card: Card, option: string, detail: { value?: string; except?: string[]; notThese?: string[]; map?: Record<string, string[]> }, company: string | null): Promise<void> {
  const modules = modulesOf(deps);
  const effects = resolveEffects(card, option, detail);
  if (!effects) throw new ApiError(422, "That answer is not allowed");
  const again = effects.find((e) => e.do === "reread");
  if (again?.do === "reread") {
    await rereadFile(deps, p.id, again.file, new Request("http://migration.local/read", { method: "POST" }));
    return;
  }
  // "Not now" goes behind the other questions; with none to go behind, it is put away until the questions change again.
  if (card.rule === "reread" && b.picture.cards.length > 1) {
    await modules.putLater(p.id, card.module, keyOf(card), deps.userId);
    return;
  }
  const o = card.options.find((x) => x.id === option);
  const touchesRecords = effects.some((e) => e.do !== "open" && e.do !== "read" && e.do !== "sign" && e.do !== "company" && e.do !== "retry" && e.do !== "later" && e.do !== "ack" && e.do !== "recheck");
  const later = effects.some((e) => e.do === "later");
  // "Go on" is kept with the person and the time: it is what the company check was answered with. It changes no record, so a sign-off stands.
  const acked = effects.some((e) => e.do === "ack");
  if (touchesRecords || later || acked || card.rule === "decide") {
    if (!later && (touchesRecords || card.rule === "decide")) await backToTesting(deps, p);
    const stored: DecisionDetail = { effects, label: o?.label, title: card.title, floor: card.floor, ...detail };
    let key = keyOf(card);
    if (isRefusalCard(card)) {
      const n = b.stored.filter((d) => d.module === card.module && d.key.startsWith(`${key}@`)).length;
      key = `${key}@${n}`;
    }
    await modules.putDecision(p.id, card.module, key, { value: card.rule === "decide" ? option : option, detail: stored }, deps.userId);
  }
  await deps.audit({ id: p.id, label: label(p), action: "update", note: `Answered: ${card.title.slice(0, 80)}` });
  for (const e of effects) {
    if (e.do === "read") await planReading(deps.store, modules, p, { at: deps.now().toISOString() });
    if (e.do === "recheck") await planContextRead(deps.store, modules, p, deps.now().toISOString());
    if (e.do === "sign") await signBuilding(deps, p, b);
    if (e.do === "retry") {
      const o = { company: company ?? card.company ?? companyOf(b, null) ?? "", system: b.system, retry: true };
      // A refusal met in a one-floor load is retried on that floor when a question elsewhere still holds the whole building.
      try {
        await startLoad(deps, p, o);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409 || !card.floor) throw err;
        await startLoad(deps, p, { ...o, floors: [card.floor] });
      }
    }
  }
  // An answer that switches a gated list off takes away what was read of it.
  if (effects.some((e) => e.do === "answer")) await closeRead(deps, p, b);
}

export async function answer(deps: ApiDeps, id: string, request: Request): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  const body = await readJson(request);
  const cardId = str(body.card, "Card", { max: 200, required: true });
  const option = str(body.option, "Option", { max: 60, required: true });
  const b = await build(deps, p);
  let card = b.picture.cards.find((c) => c.id === cardId);
  if (!card) {
    // An answered question is asked again, with its options, when nothing of it is in D365.
    const old = answeredCard(b, cardId);
    if (old && inD365(b, old)) throw new ApiError(409, "Already in D365. Change it there.");
    card = old ? (await build(deps, p, { without: cardId })).picture.cards.find((c) => c.id === cardId) : undefined;
  }
  if (!card) throw new ApiError(409, "This question has changed");
  if (b.run && !isRefusalCard(card)) throw new ApiError(409, "A load is going. Stop it before changing an answer");
  if (b.pending && card.id !== "setup:build:sql") throw new ApiError(409, "Run the database update first");
  if (!card.options.some((o) => o.id === option)) throw new ApiError(422, "That is not one of the answers");
  const d = body.detail === undefined ? {} : obj(body.detail, "Detail");
  const detail: { value?: string; except?: string[]; notThese?: string[]; map?: Record<string, string[]> } = {};
  if (body.value !== undefined) {
    const value = str(body.value, "Value", { max: 200 });
    if (!card.edit) throw new ApiError(422, "This question takes no typed value");
    if (value.length > card.edit.max) throw new ApiError(422, `At most ${card.edit.max} characters`);
    detail.value = value;
  }
  detail.except = strList(d.except, "The left-out items");
  detail.notThese = strList(d.notThese, "The left-out answers");
  if (d.map !== undefined) {
    const m = obj(d.map, "The mapping");
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(m)) out[k.slice(0, 60)] = strList(v, "The mapping") ?? [];
    detail.map = out;
  }
  for (const k of Object.keys(detail) as (keyof typeof detail)[]) if (detail[k] === undefined) delete detail[k];
  await apply(deps, p, b, card, option, detail, b.picture.cards.some((c) => c.id === card.id) ? (card.company ?? null) : null);
  return viewOf(deps, await projectOf(deps.store, id));
}

async function undoNow(deps: ApiDeps, p: ProjectRow): Promise<void> {
  await assertEditable(deps.store, p);
  const b = await build(deps, p);
  const last = undoable(b);
  if (!last) throw new ApiError(409, "There is nothing to take back");
  await backToTesting(deps, p);
  await modulesOf(deps).deleteAnswer(p.id, last.module, last.key);
  await closeRead(deps, p, b);
  await deps.audit({ id: p.id, label: label(p), action: "update", note: `Took back: ${(last.detail?.title ?? last.key).slice(0, 80)}` });
}

export async function undo(deps: ApiDeps, id: string): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  await undoNow(deps, p);
  return viewOf(deps, p);
}

async function laterNow(deps: ApiDeps, p: ProjectRow, cardId: string): Promise<void> {
  assertOpen(p);
  const b = await build(deps, p);
  if (b.run) throw new ApiError(409, "A load is going");
  const card = b.picture.cards.find((c) => c.id === cardId);
  if (!card) throw new ApiError(409, "This question has changed");
  if (!card.later || isRefusalCard(card)) throw new ApiError(422, "This question cannot wait");
  if (b.picture.cards.length < 2) throw new ApiError(409, "There is no other question to show first");
  await modulesOf(deps).putLater(p.id, card.module, keyOf(card), deps.userId);
}

export async function later(deps: ApiDeps, id: string, request: Request): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  const body = await readJson(request);
  await laterNow(deps, p, str(body.card, "Card", { max: 200, required: true }));
  return viewOf(deps, p);
}

export async function sayIt(deps: ApiDeps, id: string, request: Request): Promise<SayResult> {
  const p = await projectOf(deps.store, id);
  const body = await readJson(request);
  const text = str(body.text, "Text", { max: MAX_TEXT, required: true });
  const cardId = typeof body.card === "string" ? body.card : null;
  const b = await build(deps, p);
  const card = (cardId ? b.picture.cards.find((c) => c.id === cardId) : undefined) ?? b.picture.cards[0] ?? null;
  const said = say(text, card);
  const running = !!b.run;
  // Fixed words first. Only when they find nothing, and the workspace has AI, the card and the words go to the model, which only suggests: nothing is stored here.
  if (said.do === "none" && deps.ai && card && !running) {
    const u = await understand(deps.ai, card, text);
    if (u.intent === "show" && isFloorId(u.floor)) return { did: "show", floor: u.floor };
    if (u.intent === "choose" && u.option) {
      const o = card.options.find((x) => x.id === u.option);
      if (o) return { did: "confirm", confirm: { option: o.id, value: null, text: `${o.label}?` } };
    }
    if (u.intent === "value" && u.option && u.value && card.edit) return { did: "confirm", confirm: { option: u.option, value: u.value, text: `Use ${u.value}?` } };
    if (u.intent === "ask" && u.say) return { did: "said", say: u.say };
  }
  if (said.do === "show") return { did: "show", floor: said.floor };
  if (said.do === "none" || (running && !(said.do === "choose" && card && isRefusalCard(card)))) {
    const last = card?.options[card.options.length - 1];
    return { did: "none", say: last ? `I am not sure which one you mean. Try "${last.label}".` : "I am not sure which one you mean." };
  }
  if (said.do === "undo") {
    await undoNow(deps, p);
    return { did: "undone", view: await viewOf(deps, p) };
  }
  if (said.do === "later") {
    if (!card) return { did: "none", say: "There is no question to put off." };
    await laterNow(deps, p, card.id);
    return { did: "later", view: await viewOf(deps, p) };
  }
  if (!card) return { did: "none", say: "There is no open question." };
  assertOpen(p);
  if (card.edit) {
    const o = card.options.find((x) => x.id === said.option);
    if (o && o.effects.some((e) => e.do === "set")) return { did: "confirm", confirm: { option: said.option, value: card.edit.value, text: `${o.label}?` } };
  }
  await apply(deps, p, b, card, said.option, {}, card.company);
  return { did: "answered", view: await viewOf(deps, p) };
}

// ---- floors and items --------------------------------------------------------------------------------------------------------------------

export async function getFloor(deps: ApiDeps, id: string, floorId: string | undefined, url: URL): Promise<FloorView> {
  if (!isFloorId(floorId)) throw new ApiError(404, "Floor not found");
  const p = await projectOf(deps.store, id);
  const b = await build(deps, p);
  const files = deps.modules ? await deps.modules.files(p.id) : [];
  const company = companyOf(b, url.searchParams.get("company"));
  const items = b.picture.items.filter((i) => i.floor === floorId && i.company === (company ?? i.company));
  const refused = (item: string): number => (b.input.load?.refusals ?? []).filter((r) => `${r.module}:${r.step}` === item && r.company === company).reduce((n, r) => n + r.records.length, 0);
  const answeredHere = b.stored.filter((d) => d.value !== null && d.detail?.floor === floorId && !/@\d+$/.test(d.key));
  const cards = [
    // A card over several floors (the company check) has no floor of its own; it is listed on every floor it holds, or a card on another floor hides it.
    ...b.picture.cards.filter((c) => c.floor === floorId || (c.floor === null && c.blocks && holdsFloors(c, [floorId]))).map((c) => ({ id: c.id, title: c.title, answered: null as string | null, may_change: false })),
    ...answeredHere.map((d) => ({ id: d.key.startsWith("c:") ? d.key.slice(2) : `decide:${d.module}:${d.key}`, title: d.detail?.title ?? d.key, answered: d.detail?.label ?? d.value, may_change: !b.run && !inD365(b, d) })),
  ];
  return {
    floor: floorCard(b, floorId, company), company, cards,
    items: items.filter((i) => i.state !== "off" && i.state !== "na").map((i) => {
      const def = b.defs.find((d) => d.id === i.module)?.steps.find((s) => s.id === i.step);
      return {
        id: i.id, module: i.module, step: i.step, label: i.label, state: i.unread ? "unread" as const : i.state, how: i.how, source: i.source, records: i.records,
        new: i.counts.new, same: i.counts.same, differs: i.counts.differs, left_alone: i.counts.left_alone, refused: refused(i.id), note: i.note, ...(i.left_out ? { left_out: i.left_out } : {}), ...(i.kept_balance ? { kept_balance: i.kept_balance } : {}),
        object: def?.kind === "object" ? def.object : null,
      };
    }),
    hand: b.hand.filter((h) => h.floor === floorId).map((h) => ({ id: h.id, module: h.module, step: h.step, item: h.item, label: h.label, path: h.path, link: h.link, done: h.done, by: h.by, at: h.at, ...(h.reason ? { reason: h.reason } : {}), ...(h.assist ? { assist: h.assist } : {}), ...fileOf(files, h.module, h.step, h.item) })),
    not_used: b.picture.items.filter((i) => i.floor === floorId && i.company === (company ?? i.company) && i.state === "off").map((i) => ({ id: i.id, label: i.label, why: i.note ?? "" })),
  };
}

/** The newest file given for a by-hand item. */
function fileOf(files: readonly FileRow[], module: string, step: string, item: string): Pick<FloorView["hand"][number], "file"> {
  const f = files.filter((x) => x.module === module && x.step === step && x.summary.item === item).pop();
  return f ? { file: { id: f.id, name: f.name, rows: f.row_count, host: f.summary.host ?? null, sample: f.summary.sample ?? [] } } : {};
}

const finishedLine = (i: { left_out?: number; kept_balance?: number }): string | null =>
  [i.left_out ? `${i.left_out} left out, you chose this` : "", i.kept_balance ? `${i.kept_balance} finished, kept: still has a balance` : ""].filter(Boolean).join(" · ") || null;

const STATES: readonly RecordState[] = ["new", "same", "differs", "left_alone", "refused"];

export async function getItem(deps: ApiDeps, id: string, module: string | undefined, step: string | undefined, url: URL): Promise<ItemDetail> {
  const p = await projectOf(deps.store, id);
  const b = await build(deps, p);
  const company = companyOf(b, url.searchParams.get("company"));
  const item = b.picture.items.find((i) => i.id === `${module}:${step}` && i.company === (company ?? i.company));
  if (!item) throw new ApiError(404, "Item not found");
  const want = url.searchParams.get("state");
  if (want && !(STATES as readonly string[]).includes(want)) throw new ApiError(422, "State is not valid");
  const def = b.defs.find((d) => d.id === item.module)?.steps.find((s) => s.id === item.step);
  const out: ItemDetail["rows"] = [];
  let columns: ItemDetail["columns"] = [];
  const counts: ItemDetail["counts"] = { new: 0, same: 0, differs: 0, left_alone: 0, refused: 0 };
  if (def?.kind === "entity" && item.plan) {
    const ev = b.input.evidence[item.id];
    const fields = fieldsOf(def, ev?.model ?? null);
    const keys = keysOfStep(def, fields);
    const filled = fields.filter((f) => !keys.includes(f.name) && item.plan?.rows.some((r) => r[f.name] !== null && r[f.name] !== undefined && String(r[f.name]).trim() !== "")).slice(0, 5);
    columns = [...keys, ...filled.map((f) => f.name)].map((n) => ({ name: n, label: fields.find((f) => f.name === n)?.label ?? n }));
    // A masked value leaves the server only as its last characters; whether it differs was decided on the real values.
    const show = (row: Record<string, unknown>): Record<string, string> => maskRow(def, Object.fromEntries(columns.map((c) => [c.name, row[c.name] === null || row[c.name] === undefined ? "" : String(row[c.name])])));
    const refusedRows = new Map((b.input.load?.refusals ?? []).filter((r) => `${r.module}:${r.step}` === item.id && r.company === company).flatMap((r) => r.records.map((x) => [x.key.toLowerCase(), x.message] as const)));
    if (def.entity.shape === "one" && item.one && item.plan.rows[0]) {
      // A one-record list (parameters) is shown field by field: what the plan brings beside what the target holds now.
      const plan = item.plan.rows[0];
      const now = ev?.there[company ?? ""]?.[0] ?? null;
      const fill = new Set(item.one.fill);
      const differs = new Set(item.one.differs);
      columns = [{ name: "Value", label: "Value" }, { name: "Now", label: "In D365 now" }];
      const seen = new Set<string>();
      for (const f of fields) {
        if (keys.includes(f.name) || f.name === "dataAreaId") continue;
        const want = plan[f.name];
        if (want === null || want === undefined || String(want).trim() === "") continue;
        const state: RecordState = item.one.state === "new" || fill.has(f.name) ? "new" : differs.has(f.name) ? "differs" : "same";
        counts[state] += 1;
        const key = seen.has(f.label) ? `${f.label} (${f.name})` : f.label;
        seen.add(key);
        const shown = (v: string): string => (isMasked(def, f.name) ? maskValue(v) : v);
        out.push({ key, state, values: { Value: shown(String(want)), Now: shown(now && now[f.name] !== null && now[f.name] !== undefined ? String(now[f.name]) : "") }, message: null });
      }
    }
    for (const r of item.compared?.rows ?? []) {
      const refusedAs = refusedRows.get(r.key.toLowerCase());
      const state: RecordState = refusedAs !== undefined ? "refused" : r.state;
      counts[state] += 1;
      out.push({ key: r.key, state, values: show(r.row), message: refusedAs ?? null });
    }
    const there = ev?.there[company ?? ""] ?? [];
    for (const key of item.compared?.extra ?? []) {
      counts.left_alone += 1;
      const row = there.find((t) => keys.map((k) => String(t[k] ?? "").trim()).join(" · ") === key);
      out.push({ key, state: "left_alone", values: row ? show(row) : {}, message: null });
    }
  }
  const filtered = want ? out.filter((r) => r.state === want) : out;
  let input: ItemDetail["input"];
  if (def?.kind === "entity") {
    const row = b.steps.get(item.id);
    const given = row?.row_count ? (await modulesOf(deps).files(p.id)).filter((f) => f.module === item.module && f.step === item.step && !f.summary.item).pop() : undefined;
    const system = b.evidence[item.id]?.source != null;
    input = {
      use: row?.extra.input ?? (row?.row_count ? "file" : system ? "system" : "file"), system,
      file: row?.row_count ? { name: given?.name ?? row.file_name ?? "File", rows: row.row_count, host: given?.summary.host ?? null } : null,
    };
  }
  return {
    ...(input ? { input } : {}),
    id: item.id, module: item.module, step: item.step, label: item.label, company, state: item.unread ? "unread" : item.state, how: item.how, source: item.source, counts, columns,
    rows: filtered.slice(0, MAX_ROWS), more: Math.max(0, filtered.length - MAX_ROWS), note: item.note ?? finishedLine(item), object: def?.kind === "object" ? def.object : null, tip: def?.tip ?? null,
  };
}

// ---- by hand and load --------------------------------------------------------------------------------------------------------------------

export async function hand(deps: ApiDeps, id: string, request: Request): Promise<FloorView> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  const body = await readJson(request);
  const module = str(body.module, "Module", { max: 30, required: true });
  const step = str(body.step, "Step", { max: 60, required: true });
  const item = str(body.item, "Item", { max: 60, required: true });
  const done = bool(body.done, "Done");
  const b = await build(deps, p);
  const line = b.hand.find((h) => h.module === module && h.step === step && h.item === item);
  if (!line) throw new ApiError(404, "This is not an item to do by hand");
  const modules = modulesOf(deps);
  const row = await modules.step(p.id, module, step);
  const ticks = { ...(row?.extra.ticks ?? {}) };
  // A failed check is not ticked away: it can only be accepted, with the reason written down.
  const failed = done && line.assist?.ok === false;
  const reason = failed ? str(body.reason, "Reason", { max: 300 }) : "";
  if (failed && reason.length < MIN_REASON) throw new ApiError(422, "The check failed. Fix it in D365, or say why it is accepted");
  if (done) ticks[item] = { by: deps.userId, at: deps.now().toISOString(), ...(failed ? { reason } : {}) };
  else delete ticks[item];
  await modules.saveStep(p.id, module, step, { extra: { ...(row?.extra ?? {}), ticks } });
  await backToTesting(deps, p);
  await deps.audit({ id: p.id, label: label(p), action: "update", note: `${failed ? "Accepted with a reason" : done ? "Done by hand" : "Taken back"}: ${line.label.slice(0, 80)}${failed ? ` (${reason.slice(0, 120)})` : ""}` });
  return getFloor(deps, id, line.floor, new URL("http://x/"));
}

function floorsOf(v: unknown): FloorId[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length === 0 || v.length > FLOORS.length || !v.every(isFloorId)) throw new ApiError(422, "A floor is not valid");
  return [...new Set(v)];
}

export async function load(deps: ApiDeps, id: string, request: Request): Promise<BuildingView> {
  const p = await projectOf(deps.store, id);
  const body = await readJson(request);
  const company = str(body.company, "Company", { max: 30, required: true });
  const system = body.system === "live" ? "live" : body.system === "test" ? "test" : null;
  if (!system) throw new ApiError(422, "Choose the test or the live system");
  const floors = floorsOf(body.floors);
  await startLoad(deps, p, { company, system, ...(floors ? { floors } : {}) });
  return viewOf(deps, p, { company });
}
