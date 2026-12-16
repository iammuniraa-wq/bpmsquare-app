import { inflateRawSync } from "node:zlib";
import { OnlineError } from "../contract";
import type { OnlineClient, SourceRow } from "../contract";
import { encodeState } from "./odata";
import type { StateCursor } from "./odata";

// F&O data management package API (Microsoft Learn: data-management-api): ExportToPackage with a named export data project, poll
// GetExecutionSummaryStatus, GetExportedPackageUrl, download the zip from its signed address (no bearer token), read the CSV files.

const DMF = "/data/DataManagementDefinitionGroups/Microsoft.Dynamics.DataEntities";

/** The value of an OData string answer: plain text, or { value } nested, or a JSON text with BlobUrl (the documented answers differ). */
export function answerText(x: unknown): string {
  let v: unknown = x;
  for (let i = 0; i < 3 && v && typeof v === "object" && "value" in (v as object); i += 1) v = (v as { value: unknown }).value;
  if (typeof v !== "string") return "";
  if (v.startsWith("{")) {
    try { const j = JSON.parse(v) as { BlobUrl?: string }; return j.BlobUrl ?? v; } catch { return v; }
  }
  return v;
}

export type ExportProject = { name: string; what: string; entities: string };

const projectHelp = (p: ExportProject, company: string): string =>
  `Create the export data project ${p.name} in Finance & Operations (Data management, Export): ${p.entities}. ` +
  `Use the CSV format with column headers, then run it again.${company ? ` Legal entity ${company}.` : ""}`;

export async function startExport(client: OnlineClient, project: ExportProject, company: string): Promise<string> {
  try {
    const r = await client.post<unknown>(`${DMF}.ExportToPackage`, { definitionGroupId: project.name, packageName: `bpmsquare-${project.name}`, executionId: "", reExecute: false, legalEntityId: company });
    const id = answerText(r);
    if (!id) throw new OnlineError("The system did not return a job id for the export.", 502);
    return id;
  } catch (e) {
    if (e instanceof OnlineError && !e.retryable && (e.status === 400 || e.status === 404 || e.status === 500)) throw new OnlineError(`${projectHelp(project, company)} (${e.message})`, e.status);
    throw e;
  }
}

export type ExportState = "waiting" | "done" | "failed";
export async function exportStatus(client: OnlineClient, executionId: string): Promise<{ state: ExportState; text: string }> {
  const text = answerText(await client.post<unknown>(`${DMF}.GetExecutionSummaryStatus`, { executionId }));
  if (text === "Succeeded" || text === "PartiallySucceeded") return { state: "done", text };
  if (text === "Failed" || text === "Canceled") return { state: "failed", text };
  return { state: "waiting", text };
}

export async function exportedFiles(client: OnlineClient, executionId: string): Promise<Map<string, Uint8Array>> {
  const url = answerText(await client.post<unknown>(`${DMF}.GetExportedPackageUrl`, { executionId }));
  if (!url) throw new OnlineError("The export finished but the package has no address yet.", 502, true);
  return readZip(await client.getBytes(url, { signed: true }));
}

// ---- zip -----------------------------------------------------------------------------------------------------------------------------

/** Reads a zip file held in memory: stored and deflated entries, no encryption. */
export function readZip(buf: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new OnlineError("The package is not a zip file.", 502);
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new OnlineError("The package is damaged.", 502);
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const dataStart = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = buf.subarray(dataStart, dataStart + csize);
    if (!name.endsWith("/")) out.set(name, method === 0 ? raw : method === 8 ? new Uint8Array(inflateRawSync(raw)) : (() => { throw new OnlineError("The package uses a zip method that is not supported.", 502); })());
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---- csv -----------------------------------------------------------------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** The records of the first CSV file in a package, keyed by the header text. */
export function csvRecords(files: Map<string, Uint8Array>): Record<string, string>[] {
  const name = [...files.keys()].find((n) => /\.csv$/i.test(n));
  if (!name) throw new OnlineError("The package has no CSV file. Set the data project to the CSV format.", 502);
  const [head, ...body] = parseCsv(new TextDecoder().decode(files.get(name)));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

/** First header that matches one of the names, ignoring case, spaces and underscores. */
export function pickColumn(rec: Record<string, string>, names: readonly string[]): string | null {
  const norm = (s: string): string => s.toLowerCase().replace(/[\s_]/g, "");
  const keys = Object.keys(rec).map((k) => [norm(k), k] as const);
  for (const n of names) { const hit = keys.find(([k]) => k === norm(n)); if (hit) return rec[hit[1]]; }
  return null;
}

// ---- one read step of a source that goes through a package ---------------------------------------------------------------------------

/** First call starts the export and returns a waiting cursor; later calls wait until the system has finished, then give the records once. */
export async function packageStep(client: OnlineClient, project: ExportProject, company: string, cursor: StateCursor | null, convert: (r: Record<string, string>[]) => SourceRow[]):
  Promise<{ rows: SourceRow[]; next: string | null }> {
  if (!cursor?.exec) {
    const exec = await startExport(client, project, company);
    return { rows: [], next: encodeState({ wait: true, exec, step: "export" }) };
  }
  const st = await exportStatus(client, cursor.exec);
  if (st.state === "waiting") return { rows: [], next: encodeState({ wait: true, exec: cursor.exec, step: "export" }) };
  if (st.state === "failed") throw new OnlineError(`The export ${project.name} ended with status ${st.text}. Open the job in Data management and fix it, then read again.`, 502);
  return { rows: convert(csvRecords(await exportedFiles(client, cursor.exec))), next: null };
}
