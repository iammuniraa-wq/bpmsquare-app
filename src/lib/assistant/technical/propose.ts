import "server-only";
import { randomUUID } from "node:crypto";
import { hashOf, signToken } from "@/lib/actions/token";
import { loadWorkspace } from "@/lib/tender/technical/server";
import { PENDING_TECHNICAL } from "@/lib/tender/technical/gate";
import { parseRequirement, parseRequirementPatch } from "@/lib/tender/technical/parse";
import { hasTechnical } from "@/lib/tender/technical/rules";
import { REQUIREMENT_STATUS_LABEL, REQUIREMENT_STATUSES, type BidAction, type BidPerson, type Requirement, type TechnicalWorkspace } from "@/lib/tender/technical/types";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import type { CardFact, CardField, ConfirmCard } from "../cards";
import { cleanArg, findByTitle, findPerson, openDeal, type BidEnv } from "./open";
import { BID_PRESS_ROUTE } from "./shared";
import { BID_CARD_TIPS } from "./tips";

// The three confirm cards. Nothing here writes: each card carries a signed token naming the tender and, for a change, the rows it was drawn
// from; the press (press.ts) opens the tender again and runs the technical-bid server function. A card's title and summary are written here
// from the tender's reference only. Text from the documents appears in field values and facts, which the dock draws as plain text.

export const ACT_ADD = "bid_requirement_add";
export const ACT_ASSIGN = "bid_assign";
export const ACT_CHANGE = "bid_requirement_change";

export const ADD_KEYS = ["title", "points", "mandatory", "department", "owner_user_id", "due_date"] as const;
export const ASSIGN_KEYS = ["owner_user_id"] as const;
export const CHANGE_KEYS = ["status", "owner_user_id", "due_date"] as const;
export type ChangeKey = (typeof CHANGE_KEYS)[number];

export const structureOf = (act: string, keys: readonly string[]): string => hashOf([act, keys]);
export const hash8 = (v: string): string => hashOf(v).slice(0, 8);

/** `data`: the message quotes bid text, so the caller hands it to the model as data. */
export type ProposeOutcome = { kind: "card"; card: ConfirmCard; out: string } | { kind: "error"; message: string; data?: boolean };

const fail = (message: string, data = false): ProposeOutcome => ({ kind: "error", message, ...(data ? { data } : {}) });
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fold = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

const shownOut = (what: string) =>
  `A card is on screen to ${what}. NOTHING has changed: it happens only if the person presses the button. Reply with one short line asking them to check the card; never say it was done.`;

type Draft = {
  act: string;
  keys: readonly string[];
  tg: Record<string, string | string[]>;
  bf?: string;
  action: ConfirmCard["action"];
  object: string;
  noun: string;
  title: string;
  summary: string;
  fields: CardField[];
  facts?: CardFact[];
  checks?: string[];
  info: string;
  primaryLabel: string;
};

function cardOf(env: BidEnv, dealId: string, now: number, d: Draft): ConfirmCard {
  const id = randomUUID();
  const token = signToken({
    cid: id, tid: env.tenantId, uid: env.userId, act: `${d.act}:${dealId}`, h: structureOf(d.act, d.keys), dup: hashOf([]), sm: d.summary,
    pv: Object.fromEntries(d.fields.filter((f) => f.value !== "").map((f) => [f.key, hash8(f.value)])), tg: d.tg, ...(d.bf ? { bf: d.bf } : {}),
  }, now);
  return {
    id, token, action: d.action, object: d.object, noun: d.noun, title: d.title, summary: d.summary, fields: d.fields, duplicates: [], notices: [],
    ...(d.facts ? { facts: d.facts } : {}), ...(d.checks?.length ? { checks: d.checks } : {}), info: d.info, primaryLabel: d.primaryLabel, risk: "write", press: BID_PRESS_ROUTE,
  };
}

const ownerField = (people: BidPerson[], value: string, required: boolean): CardField => ({
  key: "owner_user_id", label: "Owner", value, required, widget: "ref",
  options: people.map((p) => ({ value: p.user_id, label: p.department ? `${p.name} · ${p.department}` : p.name })),
});

type Ready = { ok: true; req: TenderDealRequest; ref: string; w: TechnicalWorkspace } | { ok: false; outcome: ProposeOutcome };

async function prepare(env: BidEnv, deal: unknown, needs: "technical" | "setup"): Promise<Ready> {
  const opened = await openDeal(env, cleanArg(deal, 40), true);
  if (!opened.ok) return { ok: false, outcome: fail(opened.message) };
  const w = await loadWorkspace(opened.req);
  if (w.pending) return { ok: false, outcome: fail(PENDING_TECHNICAL) };
  if (!w.setup) return { ok: false, outcome: fail(`Nobody has chosen what kind of bid ${opened.ref} is yet. That is done on the tender's Overview tab.`) };
  if (needs === "technical" && !hasTechnical(w.setup)) return { ok: false, outcome: fail(`${opened.ref} is a commercial-only bid: it has no technical requirements.`) };
  return { ok: true, req: opened.req, ref: opened.ref, w };
}

const obj = (raw: unknown) => (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

// ── Add a requirement ───────────────────────────────────────────────────────────────────────────────────────────────

export async function proposeRequirement(raw: unknown, env: BidEnv, now: number): Promise<ProposeOutcome> {
  const input = obj(raw);
  const ready = await prepare(env, input.deal, "technical");
  if (!ready.ok) return ready.outcome;
  const { req, ref, w } = ready;

  const parsed = parseRequirement({
    title: input.title, points: input.points, mandatory: input.mandatory === true, department: cleanArg(input.department, 200), due_date: cleanArg(input.due_date, 20),
  });
  if (!parsed.ok) return fail(parsed.error);
  const value = parsed.value;
  let owner = "";
  const named = cleanArg(input.owner, 80);
  if (named) {
    const found = findPerson(named, w.people, env.userId);
    if (!found.ok) return fail(found.message);
    owner = found.person.user_id;
  }
  const same = w.requirements.some((r) => fold(r.title) === fold(value.title));
  const card = cardOf(env, req.opp.id, now, {
    act: ACT_ADD, keys: ADD_KEYS, tg: { deal: req.opp.id }, action: "create", object: "tender_requirement", noun: "requirement",
    title: `New requirement on ${ref}`, summary: `Add a requirement to the technical bid of ${ref}.`,
    fields: [
      { key: "title", label: "Requirement", value: value.title, required: true, widget: "text" },
      { key: "points", label: "Points", value: value.points ? String(value.points) : "", required: false, widget: "number" },
      { key: "mandatory", label: "Mandatory", value: value.mandatory ? "true" : "false", required: false, widget: "checkbox" },
      { key: "department", label: "Department", value: value.department ?? "", required: false, widget: "text" },
      ownerField(w.people, owner, false),
      { key: "due_date", label: "Due date", value: value.due_date ?? "", required: false, widget: "date" },
    ],
    checks: same ? ["A requirement with the same title is already listed."] : undefined,
    info: BID_CARD_TIPS.add, primaryLabel: "Add requirement",
  });
  return { kind: "card", card, out: shownOut("add the requirement") };
}

// ── Give suggestions or actions to a person ─────────────────────────────────────────────────────────────────────────

export type Selection = { mode: "ids" | "all"; ids: string[]; dept: string };

export function selectLines(actions: readonly BidAction[], s: Selection): BidAction[] {
  if (s.mode === "all") return actions.filter((a) => a.status === "suggested" && (!s.dept || fold(a.department) === s.dept));
  const wanted = new Set(s.ids);
  return actions.filter((a) => wanted.has(a.id) && (a.status === "suggested" || a.status === "open"));
}

export const linesHash = (rows: readonly BidAction[]): string =>
  hashOf(rows.map((a) => [a.id, a.status, a.owner_user_id ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

const MAX_NAMED = 40;
const MAX_SHOWN = 8;

export async function proposeAssignment(raw: unknown, env: BidEnv, now: number): Promise<ProposeOutcome> {
  const input = obj(raw);
  const named = cleanArg(input.person, 80);
  if (!named) return fail("Ask who should get them.");
  const ready = await prepare(env, input.deal, "setup");
  if (!ready.ok) return ready.outcome;
  const { req, ref, w } = ready;
  const found = findPerson(named, w.people, env.userId);
  if (!found.ok) return fail(found.message);

  const wanted = Array.isArray(input.items) ? input.items.map((x) => cleanArg(x, 300)).filter((x): x is string => !!x) : [];
  let selection: Selection;
  if (wanted.length) {
    if (wanted.length > MAX_NAMED) return fail(`Name up to ${MAX_NAMED} lines at a time, or use all_suggestions.`);
    const open = w.actions.filter((a) => a.status === "suggested" || a.status === "open");
    const ids: string[] = [];
    for (const line of wanted) {
      const hit = findByTitle(line, open);
      if (!hit.ok) {
        return fail(hit.several.length ? `Several lines match one of the names: ${hit.several.join("; ")}. Ask which one.` : "One of the lines is not a waiting suggestion or open action on this tender. Read the list again.", true);
      }
      if (!ids.includes(hit.row.id)) ids.push(hit.row.id);
    }
    selection = { mode: "ids", ids, dept: "" };
  } else if (input.all_suggestions === true) {
    selection = { mode: "all", ids: [], dept: fold(cleanArg(input.department, 80)) };
  } else return fail("Say which lines: their titles, or all the suggestions.");

  const rows = selectLines(w.actions, selection);
  if (!rows.length) return fail(`No suggestion is waiting on ${ref}${selection.dept ? " for that department" : ""}.`);
  const waiting = rows.filter((a) => a.status === "suggested");
  const becoming = waiting.filter((a) => a.kind === "requirement" && !a.requirement_id).length;
  const facts: CardFact[] = [
    { label: "Lines", value: [waiting.length ? plural(waiting.length, "suggestion") : "", rows.length - waiting.length ? plural(rows.length - waiting.length, "open action") : ""].filter(Boolean).join(", ") },
    ...rows.slice(0, MAX_SHOWN).map((a, i) => ({ label: `${i + 1}`, value: clip(a.title, 140) })),
    ...(rows.length > MAX_SHOWN ? [{ label: "And", value: `${rows.length - MAX_SHOWN} more` }] : []),
    ...(becoming ? [{ label: "Becomes", value: plural(becoming, "requirement") }] : []),
    {
      label: "Message",
      value: found.person.user_id === env.userId ? "None: it is you" : waiting.length ? "Sends them an inbox note and an e-mail about the suggestions" : "None: these were already assigned",
    },
  ];
  const card = cardOf(env, req.opp.id, now, {
    act: ACT_ASSIGN, keys: ASSIGN_KEYS,
    tg: { deal: req.opp.id, mode: selection.mode, ids: selection.ids, dept: selection.dept }, bf: linesHash(rows),
    action: "verb", object: "tender_bid_action", noun: "assignment",
    title: `Assign ${plural(rows.length, "line")} on ${ref}`, summary: `Give ${plural(rows.length, "line")} of the bid breakdown of ${ref} to one person.`,
    fields: [ownerField(w.people, found.person.user_id, true)], facts, info: BID_CARD_TIPS.assign, primaryLabel: "Assign",
  });
  return { kind: "card", card, out: shownOut(`assign ${plural(rows.length, "line")}`) };
}

// ── Change one requirement ──────────────────────────────────────────────────────────────────────────────────────────

export const beforeHash = (r: Requirement, keys: readonly string[]): string => hashOf(keys.map((k) => [k, (r as unknown as Record<string, unknown>)[k] ?? null]));

export async function proposeRequirementChange(raw: unknown, env: BidEnv, now: number): Promise<ProposeOutcome> {
  const input = obj(raw);
  const wanted = cleanArg(input.requirement, 300);
  if (!wanted) return fail("Ask which requirement.");
  const ready = await prepare(env, input.deal, "technical");
  if (!ready.ok) return ready.outcome;
  const { req, ref, w } = ready;
  const hit = findByTitle(wanted, w.requirements);
  if (!hit.ok) return fail(hit.several.length ? `Several requirements match: ${hit.several.join("; ")}. Ask which one.` : `No requirement of ${ref} matches that. Read the list again.`, hit.several.length > 0);
  const current = hit.row;

  const next: Partial<Record<ChangeKey, string>> = {};
  const status = cleanArg(input.status, 20);
  if (status) next.status = status;
  const named = cleanArg(input.owner, 80);
  if (named) {
    const found = findPerson(named, w.people, env.userId);
    if (!found.ok) return fail(found.message);
    next.owner_user_id = found.person.user_id;
  }
  const due = cleanArg(input.due_date, 20);
  if (due) next.due_date = due;
  const keys = CHANGE_KEYS.filter((k) => next[k] !== undefined && next[k] !== (current[k] ?? ""));
  if (!keys.length) return fail(Object.keys(next).length ? "That requirement already holds those values." : "Say what to change: its status, owner or due date.");
  const parsed = parseRequirementPatch(Object.fromEntries(keys.map((k) => [k, next[k]])));
  if (!parsed.ok) return fail(parsed.error);

  const ownerName = (id: string | null) => (id ? w.people.find((p) => p.user_id === id)?.name ?? "Former member" : "");
  const fields: CardField[] = keys.map((k): CardField =>
    k === "status"
      ? { key: k, label: "Status", value: next.status!, required: true, widget: "enum", before: REQUIREMENT_STATUS_LABEL[current.status], options: REQUIREMENT_STATUSES.map((s) => ({ value: s, label: REQUIREMENT_STATUS_LABEL[s] })) }
      : k === "owner_user_id"
        ? { ...ownerField(w.people, next.owner_user_id!, false), before: ownerName(current.owner_user_id) }
        : { key: k, label: "Due date", value: next.due_date!, required: false, widget: "date", before: current.due_date ?? "" },
  );
  const ready_ = keys.length === 1 && keys[0] === "status" && next.status === "ready";
  const card = cardOf(env, req.opp.id, now, {
    act: ACT_CHANGE, keys, tg: { deal: req.opp.id, rid: current.id, keys: [...keys] }, bf: beforeHash(current, keys),
    action: "update", object: "tender_requirement", noun: "requirement",
    title: `${ready_ ? "Mark a requirement ready" : "Change a requirement"} on ${ref}`, summary: `${ready_ ? "Mark one requirement ready" : "Change one requirement"} of ${ref}.`,
    fields, facts: [{ label: "Requirement", value: clip(current.title, 200) }], info: BID_CARD_TIPS.change, primaryLabel: ready_ ? "Mark ready" : "Save change",
  });
  return { kind: "card", card, out: shownOut("change the requirement") };
}
