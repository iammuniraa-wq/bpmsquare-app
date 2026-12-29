import { OnlineError, type OnlineClient, type Scalar } from "../../contract";
import type { Scope } from "../../modules/types";
import { list } from "./read";

// Writing one record at a time through OData (section 4.3 of docs/design/migration-2050.md). Request shapes are built by pure functions;
// the three calls (insert, update, readKeys) never throw for a refusal of D365 (400-422): they return it, so the load can stop at the item.
// A 429, a lost connection and the like are thrown unchanged: the pacer and the job decide what to do.
// UNVERIFIED until the proof (P2) has run on a test system: that POST with dataAreaId in the body inserts into that company (U1), that PATCH
// on a key address takes dataAreaId and every key field (U2), and that values read from a list are accepted unchanged on write (U4).

export type Row = Record<string, Scalar>;
export type Target = { set: string; keys: readonly string[]; scope: Scope };

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v));
const KEY_NUMBER = /^-?\d+(\.\d+)?$/;
/** A key value in an address: text is quoted, a number of a numeric key is not. D365 keys of the lists in the facts file are all text. */
const lit = (v: Scalar | undefined): string => (typeof v === "number" || typeof v === "boolean" ? String(v) : KEY_NUMBER.test(text(v)) && typeof v === "number" ? text(v) : q(text(v)));
/** A key value inside the quotes of the path: the quotes are already doubled, then everything a path cannot carry (/ # ? % & space) percent-encoded. */
const pathLit = (v: Scalar | undefined): string => {
  const x = lit(v);
  return x.startsWith("'") ? `'${encodeURIComponent(x.slice(1, -1))}'` : x;
};

/** The field that carries the company in the key or body. `dataAreaId` for a record of one company, the named field for a list that is per company through a field. */
export const companyKey = (scope: Scope): string | null => (scope === "co" ? "dataAreaId" : typeof scope === "object" ? scope.companyField : null);

/** The record as it is sent: the company set, system fields and empty values left out. A value read from a list is sent unchanged (U4). */
export function bodyOf(rec: Row, target: Target, company: string): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k.startsWith("@") || v === undefined || v === null || v === "") continue;
    out[k] = v;
  }
  const c = companyKey(target.scope);
  if (c) out[c] = company;
  return out;
}

/** `/data/<set>(dataAreaId='NEW1',Key='x')`: the company first when it is part of the key, then the keys in the order of the definition. */
export function keyAddress(target: Target, rec: Row, company: string): string {
  const c = companyKey(target.scope);
  const names = [...(c && !target.keys.includes(c) && target.scope === "co" ? [c] : []), ...target.keys];
  const parts = names.map((k) => `${k}=${pathLit(k === c ? company : rec[k])}`);
  return `/data/${target.set}(${parts.join(",")})`;
}

/** The address of an insert. */
export const insertAddress = (target: Target): string => `/data/${target.set}${target.scope === "co" ? "?cross-company=true" : ""}`;

/** The address of an update: the key address, across companies when the record is of one company. */
export const updateAddress = (target: Target, rec: Row, company: string): string => `${keyAddress(target, rec, company)}${target.scope === "co" ? "?cross-company=true" : ""}`;

/** Keys in a filter, a few at a time so an address stays short. */
export const KEY_CHUNK = 12;
export function readAddresses(target: Target, keys: readonly Row[], company: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < keys.length; i += KEY_CHUNK) {
    const group = keys.slice(i, i + KEY_CHUNK);
    const c = companyKey(target.scope);
    const own = target.keys.filter((k) => k !== c);
    const any = group.map((r) => `(${own.map((k) => `${k} eq ${lit(r[k])}`).join(" and ")})`).join(" or ");
    const filter = [c ? `${c} eq ${q(company)}` : null, group.length === 1 ? any : `(${any})`].filter(Boolean).join(" and ");
    const select = [...new Set([...target.keys, ...(c ? [c] : [])])];
    out.push(`/data/${target.set}?${target.scope === "co" ? "cross-company=true&" : ""}$filter=${encodeURIComponent(filter)}&$select=${select.join(",")}`);
  }
  return out;
}

/** Which of these keys the company holds now (the read-back that decides "loaded"). Keys compare without case. */
export async function readKeys(client: OnlineClient, target: Target, keys: readonly Row[], company: string): Promise<Set<string>> {
  const found = new Set<string>();
  for (const url of readAddresses(target, keys, company)) {
    for (const r of await list(client, url)) found.add(target.keys.map((k) => text(r[k] as Scalar).toLowerCase()).join("|"));
  }
  return found;
}
export const keyOf = (target: Target, rec: Row): string => target.keys.map((k) => text(rec[k]).toLowerCase()).join("|");

export type Written =
  | { ok: true; key: string; dropped: string[] }
  | { ok: false; key: string; status: number; message: string; dropped: string[] };

// Only a message that says the field itself cannot be written lets it be left out. A bad value or a missing reference is a refusal to show.
const CANNOT_WRITE = /read[- ]?only|not editable|cannot be (edited|written|set|modified|updated|changed)|can not be (edited|written|set|modified|updated|changed)|not allowed (on|during|when|for) (a )?(create|creation|insert|new)|property .{0,60}(does not exist|not found|is not defined)|(does not exist|not found) on (the )?(entity )?type|could not find a property/;

/** The first field of the record that D365's refusal says cannot be written at all, so it can be sent again without it (U10). Never a key or the company. */
export function refusedField(message: string, rec: Row, keep: readonly string[]): string | null {
  for (const part of message.toLowerCase().split(/[.;\n]+/)) {
    if (!CANNOT_WRITE.test(part)) continue;
    const hit = Object.keys(rec).find((f) => !keep.includes(f) && f.length > 2 && new RegExp(`(^|[^a-z0-9_])${f.toLowerCase()}([^a-z0-9_]|$)`).test(part));
    if (hit) return hit;
  }
  return null;
}

// Every value read from a list is kept as text (facts.records), and D365 takes a 64-bit or decimal number as text only when the body says
// IEEE754Compatible=true; without it OperationalSite.Establishment "0" was refused on the first PCBS to PCBC load (2026-12-29).
export const WRITE_HEADERS: Readonly<Record<string, string>> = { "content-type": "application/json;IEEE754Compatible=true" };

const REFUSAL = (e: unknown): e is OnlineError => e instanceof OnlineError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 && e.status !== 401;
const MAX_DROPS = 2;

async function send(go: (body: Row) => Promise<unknown>, body: Row, key: string, keep: readonly string[]): Promise<Written> {
  let current = body;
  const dropped: string[] = [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      await go(current);
      return { ok: true, key, dropped };
    } catch (e) {
      if (!REFUSAL(e)) throw e;
      const field = attempt < MAX_DROPS ? refusedField(e.message, current, keep) : null;
      if (!field) return { ok: false, key, status: e.status, message: e.message, dropped };
      dropped.push(field);
      const { [field]: _gone, ...rest } = current;
      void _gone;
      current = rest;
    }
  }
}

/** Insert one record. A refusal comes back as a result; at most two fields D365 names as the cause are left out and the record is sent again. */
export function insert(client: OnlineClient, target: Target, rec: Row, company: string): Promise<Written> {
  const keep = [...target.keys, ...(companyKey(target.scope) ? [companyKey(target.scope) as string] : [])];
  return send((b) => client.post(insertAddress(target), b, { ...WRITE_HEADERS }), bodyOf(rec, target, company), keyOf(target, rec), keep);
}

/** Update one record by its key. `fields` is only what changes; the keys and the company are never in the body. */
export function update(client: OnlineClient, target: Target, rec: Row, fields: readonly string[], company: string): Promise<Written> {
  const keep = [...target.keys, ...(companyKey(target.scope) ? [companyKey(target.scope) as string] : [])];
  const body: Row = {};
  for (const f of fields) if (!keep.includes(f) && rec[f] !== undefined && rec[f] !== null && rec[f] !== "") body[f] = rec[f];
  return send((b) => client.patch(updateAddress(target, rec, company), b, { ...WRITE_HEADERS }), body, keyOf(target, rec), keep);
}
