import type { Card, Option } from "./cardTypes";
import type { FloorId } from "./floors";
import { OnlineError } from "../contract";
import type { EntityDef, ModuleId, RefusedRecord } from "./types";
import { refusalText } from "./cardText";

// A refusal becomes one card (section 8.6 of docs/design/migration-2050.md). Pure.
// UNVERIFIED: the wording of D365's messages. Every pattern below is a guess to be confirmed or corrected against real refusals in phase 4; a message that matches
// none is `unknown`, which is safe (the user can try again or leave the records out).

export type RefusalKind = "missing_ref" | "sequence" | "rights" | "not_writable" | "closed" | "unknown";
export type Refusal = { key: string; status: number; message: string };

const PATTERNS: { kind: RefusalKind; test: (r: Refusal) => boolean }[] = [
  { kind: "not_writable", test: (r) => r.status === 405 || r.status === 501 || /read-?only|cannot be created|cannot be edited/i.test(r.message) },
  { kind: "rights", test: (r) => r.status === 401 || r.status === 403 || /not authori[sz]ed|privilege/i.test(r.message) },
  { kind: "sequence", test: (r) => /number sequence/i.test(r.message) },
  { kind: "closed", test: (r) => /period|closed|on hold/i.test(r.message) },
  { kind: "missing_ref", test: (r) => /does not exist|not found|is not valid/i.test(r.message) },
];

const KINDS: readonly string[] = ["missing_ref", "sequence", "rights", "not_writable", "closed", "unknown"];

export const classify = (r: Refusal): RefusalKind => PATTERNS.find((p) => p.test(r))?.kind ?? "unknown";

type Personal = { entity: Pick<EntityDef, "personal"> };

/** What is kept of a refused record. For a personal item D365's words can carry a person's details, so only the key and the kind are kept. */
export function keptRefusal(step: Personal, r: Refusal): RefusedRecord {
  const kind = classify(r);
  return step.entity.personal ? { key: r.key, status: r.status, message: `D365 refused the record (${kind})`, kind } : { key: r.key, status: r.status, message: r.message.slice(0, 300), kind };
}

/** A personal item's error loses D365's words: they would reach the job's message and the logs. */
export function plainError(step: Personal, e: unknown): unknown {
  if (!step.entity.personal || !(e instanceof OnlineError)) return e;
  return new OnlineError(`D365 answered ${e.status}`, e.status, e.retryable, e.retryAfter);
}

/** Whether a refusal may be put to the AI for a plain sentence. Never for a personal item. */
export const mayExplain = (step: Personal | undefined): boolean => !step?.entity.personal;

/**
 * A load writes a refused record's key as the writer does ("fa-0001|book1", lower case, joined by "|"); every other place (the compared rows, a
 * skip) uses the key as the item shows it ("FA-0001 · BOOK1"). The card and the item panel take it in that form, compared without case.
 */
export const shownKey = (key: string): string => key.split("|").join(" · ");

export type RefusalGroup = { kind: RefusalKind; records: Refusal[] };
export function groupRefusals(refused: readonly RefusedRecord[]): RefusalGroup[] {
  const by = new Map<RefusalKind, Refusal[]>();
  for (const r of refused) {
    // A kind stored with the record wins: a read-back problem has no D365 wording to classify.
    const k = KINDS.includes(r.kind as RefusalKind) ? (r.kind as RefusalKind) : classify(r);
    by.set(k, [...(by.get(k) ?? []), { key: shownKey(r.key), status: r.status, message: r.message }]);
  }
  return [...by].map(([kind, records]) => ({ kind, records }));
}

/** `not_writable` never stops a load: the item becomes "checked" (set by hand, verified by reading). */
export const stopsLoad = (kind: RefusalKind): boolean => kind !== "not_writable";

export type RefusalInput = {
  module: ModuleId; step: string; item: string; label: string; floor: FloorId | null; company: string;
  /** The reference item and its keys the source company has, when the message names a missing reference. */
  refItem: { label: string; item: string; keys: string[] } | null;
  records: Refusal[]; kind: RefusalKind; sourceName: string | null; explained?: string | null;
  /** A personal item: D365's words were not kept, so the card names the records only. */
  personal?: boolean;
};
const LOOK_RECORDS = 20;

const opt = (id: string, label: string, effects: Option["effects"], words: string[], sub?: string): Option => ({ id, label, sub, effects, words });

/** The card of one group of refused records of the item the load stopped at. Not "later"; it blocks. */
export function refusalCard(i: RefusalInput): Card | null {
  if (!stopsLoad(i.kind)) return null;
  const n = i.records.length;
  const t = refusalText(i.kind, { label: i.label, n, company: i.company, source: i.sourceName, ref: i.refItem?.label ?? null, line: i.personal ? "" : i.records[0]?.message ?? "" });
  const retry = opt("retry", "I fixed it in D365. Try again", [{ do: "retry" }], ["retry", "again", "fixed", "try"]);
  const skip = opt("skip", `Leave these ${n} out`, [{ do: "skip", item: i.item, keys: i.records.map((r) => r.key) }, { do: "retry" }], ["skip", "leave", "out"]);
  let options: Option[];
  if (i.kind === "missing_ref") {
    const create = i.refItem && i.refItem.keys.length
      ? [opt("create", i.sourceName ? `Create it, like in ${i.sourceName}` : "Create it", [{ do: "add", item: i.refItem.item, keys: i.refItem.keys, from: "d365" }, { do: "retry" }], ["create", "add", "bring"])]
      : [];
    options = [...create, skip, retry];
  } else if (i.kind === "sequence") options = [retry, opt("hand", "I set it up in D365", [{ do: "hand", item: i.item }, { do: "retry" }], ["hand", "myself"])];
  else if (i.kind === "rights") options = [retry, opt("connection", "Open the connection", [{ do: "open", panel: "connection" }], ["connection", "open"])];
  else if (i.kind === "closed") options = [retry, opt("day", "Open name and day", [{ do: "open", panel: "day" }], ["day", "date", "open"])];
  else options = [retry, skip];
  return {
    id: `refusal:${i.module}:${i.step}:${i.company}`, rule: "refusal", module: i.module, floor: i.floor, company: i.company,
    title: t.title, why: i.kind === "unknown" && i.explained ? i.explained : t.why, options: options.slice(0, 3),
    // The evidence: the item (it opens), then each refused record with what D365 said about it.
    look: [
      { label: i.label, value: `${n} refused`, item: i.item },
      ...i.records.slice(0, LOOK_RECORDS).map((r) => ({ label: r.key, value: "", ...(i.personal || !r.message ? {} : { note: r.message }), item: i.item })),
    ],
    counts: i.floor ? { [i.floor]: 1 } : {}, records: n, blocks: true, later: false, info: "refusal",
  };
}
