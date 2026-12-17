import { OnlineError, type LoadPoll, type ObjectId, type OnlineClient } from "../../contract";
import { lineNo, type Built, type BuiltFile } from "./entities";
import { cell, packageFiles, parseErrorFile } from "./files";
import { buildZip, crc32 } from "./zip";

// The Data management package API (Microsoft Learn: Data management package REST API). Request and answer shapes are as documented there.
// OData record by record ran at 2.4 records a second on a real system; a package is imported by the new system itself.

const ACTION = "/data/DataManagementDefinitionGroups/Microsoft.Dynamics.DataEntities.";
const call = async <T>(client: OnlineClient, name: string, body: Record<string, unknown>): Promise<T> => (await client.post<{ value: T }>(ACTION + name, body)).value;

const cut = (s: string, max = 300): string => (s.length > max ? s.slice(0, max - 1) + "…" : s);

/** How the rows of one entity lead back to records. same: the entity key is the record key. line: LINENUMBER is made from the record key. all: any row hits every record. */
type TicketEntity = { e: string; k: string[]; m: "same" | "line" | "all" | "map"; map?: Record<string, number[]> };
export type Ticket = {
  v: 1; o: ObjectId; c: string;
  /** Import project (definition group). */
  p: string;
  /** Job id (execution id); null when nothing had to be sent. */
  x: string | null;
  /** When it started, milliseconds. */
  t: number;
  /** Record keys, in the order of the load. */
  keys: string[];
  n: TicketEntity[];
  /** Records left out before sending: [index, message]. */
  s: [number, string][];
  /** Polls spent waiting for an error file. */
  g?: number;
};

export const encodeTicket = (t: Ticket): string => JSON.stringify(t);
export function decodeTicket(s: string): Ticket {
  try {
    const t = JSON.parse(s) as Ticket;
    if (t && t.v === 1 && Array.isArray(t.keys)) return t;
  } catch { /* falls through */ }
  throw new OnlineError("This load cannot be followed any more: its ticket is not readable", 400);
}

/** A line number as an error file prints it: with or without thousands separators and a decimal tail. */
export function wholeNumber(v: unknown): number {
  const s = String(v ?? "").trim().replace(/([.,])(0{1,2}|0{4,})$/, "").replace(/[.,'\s\u00a0\u202f]/g, "");
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

export const entityKey = (file: BuiltFile, row: number): string => file.key.map((k) => cell(file.rows[row][file.columns.indexOf(k)] ?? null)).join("|");

export function ticketEntity(file: BuiltFile, keys: string[]): TicketEntity {
  const base = { e: file.entity, k: file.key };
  if (file.owner.every((o) => o === "all")) return { ...base, m: "all" };
  const lineAt = file.columns.indexOf("LINENUMBER");
  if (file.key[file.key.length - 1] === "LINENUMBER" && file.owner.every((o, i) => typeof o === "number" && file.rows[i][lineAt] === lineNo(keys[o]))) return { ...base, m: "line" };
  if (file.owner.every((o, i) => typeof o === "number" && entityKey(file, i) === keys[o])) return { ...base, m: "same" };
  const map: Record<string, number[]> = {};
  file.owner.forEach((o, i) => { map[entityKey(file, i)] = o === "all" ? [-1] : typeof o === "number" ? [o] : o; });
  return { ...base, m: "map", map };
}

export const projectName = (object: ObjectId): string => `DM-${object}`;

export function projectHelp(project: string, entities: string[]): string {
  return `The new system did not take the import. If it does not make the import project itself, create one in Data management named "${project}" with ${entities.length > 1 ? "the entities" : "the entity"} ${entities.join(", ")}, then run again`;
}

function randomId(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
}
/** Journal numbers of one run: 10 characters, the length of a journal number in Finance & Operations. Made from run, company and label, never at random,
 *  so loading again reaches the journal that is already there. */
export function journalNumbers(tag: string, company: string): (label: string) => string {
  const enc = new TextEncoder();
  return (label) => {
    const text = `${tag}|${company.toUpperCase()}|${label}`;
    const n = (crc32(enc.encode(text + "\u0001")) & 0x1fff) * 4294967296 + crc32(enc.encode(text));
    return "M" + n.toString(32).toUpperCase().padStart(9, "0");
  };
}

export async function send(client: OnlineClient, p: { object: ObjectId; company: string; tag: string; keys: string[]; built: Built }): Promise<Ticket> {
  const project = projectName(p.object);
  const ticket: Ticket = { v: 1, o: p.object, c: p.company, p: project, x: null, t: Date.now(), keys: p.keys, n: p.built.files.map((f) => ticketEntity(f, p.keys)), s: p.built.skipped.map((s) => [s.index, s.message]) };
  if (!p.built.files.length) return ticket;

  const zip = buildZip(packageFiles(project, p.built.files));
  const executionId = `${p.tag}-${p.object}-${randomId(6)}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(-60);
  const write = JSON.parse(await call<string>(client, "GetAzureWriteUrl", { uniqueFileName: `${executionId}.zip` })) as { BlobId?: string; BlobUrl?: string };
  if (!write.BlobUrl) throw new OnlineError("The new system gave no address to upload the package to", 502, true);
  await client.putBytes(write.BlobUrl, zip, { contentType: "application/zip", signed: true, method: "PUT", headers: { "x-ms-blob-type": "BlockBlob" } });
  try {
    // overwrite true: none of the entities is a composite one. execute true: run on into the target, not only staging.
    const started = await call<string>(client, "ImportFromPackageAsync", { packageUrl: write.BlobUrl, definitionGroupId: project, executionId, execute: true, overwrite: true, legalEntityId: p.company });
    ticket.x = started || executionId;
  } catch (e) {
    // UNVERIFIED: whether the import project is made from the manifest. If it must exist, the refusal names it; the message says what to create.
    if (e instanceof OnlineError && !e.retryable && /definition ?group|data project|does ?n.t exist|not (be )?found|cannot find/i.test(e.message)) {
      throw new OnlineError(cut(`${projectHelp(project, p.built.files.map((f) => f.entity))}. (${e.message})`, 600), e.status);
    }
    throw e;
  }
  return ticket;
}

// ---- following a load --------------------------------------------------------------------------------------------------------------------

/** GetExecutionErrors answers a JSON list whose exact shape Microsoft Learn does not show: every text in it is taken as a message. */
export function messagesOf(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      const s = v.trim();
      if (/^[[{]/.test(s)) { try { walk(JSON.parse(s)); return; } catch { /* plain text */ } }
      if (s.length > 3) out.push(s);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return [...new Set(out)];
}

/** Record indexes hit by the rows of an error file. Null: the file has rows but none could be led back to a record. */
export function hits(entity: TicketEntity, rows: Record<string, string>[], keys: string[]): number[] | null {
  if (!rows.length) return [];
  const all = keys.map((_, i) => i);
  if (entity.m === "all") return all;
  const out = new Set<number>();
  const lines = new Map(entity.m === "line" ? keys.map((k, i) => [lineNo(k), i] as const) : []);
  const index = entity.m === "same" ? new Map(keys.map((k, i) => [k, [i]] as const)) : new Map(Object.entries(entity.map ?? {}));
  for (const row of rows) {
    if (entity.m === "line") {
      const i = lines.get(wholeNumber(row.LINENUMBER));
      if (i !== undefined) out.add(i);
      continue;
    }
    const full = entity.k.every((k) => k in row) ? entity.k.map((k) => row[k]).join("|") : null;
    // A file without our column names: any cell that is a key we sent.
    const found = (full !== null ? index.get(full) : undefined) ?? Object.values(row).map((v) => index.get(v)).find(Boolean);
    for (const i of found ?? []) { if (i === -1) return all; out.add(i); }
  }
  return out.size ? [...out] : null;
}

const WAIT_FOR_PROJECT_MS = 20 * 60 * 1000;
const MAX_FILE_WAITS = 30;

export async function follow(client: OnlineClient, raw: string): Promise<LoadPoll> {
  const t = decodeTicket(raw);
  const skipped = t.s.map(([i, message]) => ({ key: t.keys[i], message }));
  if (!t.x) return { status: "done", errors: skipped };
  const entities = t.n.map((e) => e.e);

  const status = await call<string>(client, "GetExecutionSummaryStatus", { executionId: t.x });
  if (status === "Executing") return { status: "running", ticket: raw };
  if (status === "Unknown" || status === "NotRun") {
    // A job the new system never starts: most likely it has no such import project.
    if (Date.now() - t.t > WAIT_FOR_PROJECT_MS) return { status: "failed", message: cut(`Job ${t.x} did not start. ${projectHelp(t.p, entities)}`, 600) };
    return { status: "running", ticket: raw };
  }
  if (status === "Succeeded") return { status: "done", errors: skipped };
  if (status === "Canceled") return { status: "failed", message: `Job ${t.x} was cancelled in the new system` };
  if (status !== "PartiallySucceeded" && status !== "Failed") return { status: "failed", message: cut(`Job ${t.x}: the new system answered the unknown status "${status}"`) };

  const failed = new Set<number>();
  let unclear = false;
  let waiting = false;
  for (const e of t.n) {
    const body = { executionId: t.x, entityName: e.e };
    const urls: string[] = [];
    // Records that never reached staging (a text too long, a date it cannot read).
    const staging = await call<string>(client, "GetImportStagingErrorFileUrl", body);
    if (staging) urls.push(staging);
    // Records the target refused: the file holds their keys. It is made on request and may need a moment.
    if (await call<boolean>(client, "GenerateImportTargetErrorKeysFile", body)) {
      const url = await call<string>(client, "GetImportTargetErrorKeysFileUrl", body);
      if (url) urls.push(url);
      else if ((t.g ?? 0) < MAX_FILE_WAITS) waiting = true;
      else unclear = true;
    }
    for (const url of urls) {
      const found = hits(e, parseErrorFile(await client.getBytes(url, { signed: true })), t.keys);
      if (found === null) unclear = true;
      else found.forEach((i) => failed.add(i));
    }
  }
  if (waiting) return { status: "running", ticket: encodeTicket({ ...t, g: (t.g ?? 0) + 1 }) };

  const messages = messagesOf(await call<unknown>(client, "GetExecutionErrors", { executionId: t.x }).catch(() => null));
  const general = messages.slice(0, 2).join(" ") || `The new system refused this record. See job ${t.x} in Data management`;
  // Never call a record loaded that may not be: a failed job, or one whose failures cannot be led back, counts every record as failed.
  if (status === "Failed" || unclear || !failed.size) t.keys.forEach((_, i) => failed.add(i));
  const left = new Set(t.s.map(([i]) => i));
  const errors = [...failed].filter((i) => !left.has(i)).sort((a, b) => a - b).map((i) => {
    const own = messages.filter((m) => t.keys[i].length > 1 && m.includes(t.keys[i])).slice(0, 2).join(" ");
    return { key: t.keys[i], message: cut(own || general) };
  });
  return { status: "done", errors: [...skipped, ...errors] };
}
