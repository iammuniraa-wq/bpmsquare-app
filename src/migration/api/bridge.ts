import { gunzipSync } from "node:zlib";
import type { BridgeRows, Scalar } from "../contract";
import type { ApiDeps } from "./deps";
import { ApiError, cut, isScalar, json, readJson, str } from "./http";
import { assertOpen, projectOf } from "./guard";
import { acceptRows, nextBridgeJob } from "../runner/bridgeRows";
import { BRIDGE_FILE_NAME, bridgeProgram } from "../bridge/program";
import { hashToken, newToken } from "../bridge/token";

const MAX_BODY = 8 * 1024 * 1024;
const MAX_UNPACKED = 64 * 1024 * 1024;
const MAX_ROWS = 50_000;
const MAX_COLS = 500;

export async function createBridge(deps: ApiDeps, id: string): Promise<{ token: string }> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (p.access !== "bridge") throw new ApiError(422, "This migration does not use the bridge program");
  const token = newToken();
  await deps.store.createBridge(p.id, hashToken(token));
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "update", note: "Bridge connected" });
  return { token };
}

/** Switches the token off: the program on the client's server is refused from its next call on. */
export async function revokeBridge(deps: ApiDeps, id: string): Promise<void> {
  const p = await projectOf(deps.store, id);
  const row = await deps.store.bridge(p.id);
  if (!row || row.revoked_at) return;
  await deps.store.updateBridge(row.id, { revoked_at: deps.now().toISOString() });
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "update", note: "Bridge switched off" });
}

export async function program(deps: ApiDeps, id: string, request: Request): Promise<Response> {
  const p = await projectOf(deps.store, id);
  if (p.access !== "bridge") throw new ApiError(422, "This migration does not use the bridge program");
  const url = `${new URL(request.url).origin}`;
  return new Response(bridgeProgram({ url }), {
    headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${BRIDGE_FILE_NAME}"`, "cache-control": "no-store" },
  });
}

export const bearer = (request: Request): string => /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";

async function body(request: Request): Promise<Record<string, unknown>> {
  if ((request.headers.get("content-encoding") ?? "").toLowerCase() !== "gzip") return readJson(request, MAX_UNPACKED);
  const packed = new Uint8Array(await request.arrayBuffer());
  if (packed.length > MAX_BODY) throw new ApiError(413, "The request is too large");
  let text: string;
  try {
    text = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString("utf8");
  } catch {
    throw new ApiError(400, "The request could not be unpacked");
  }
  return readJson(new Request("http://local/", { method: "POST", body: text }), MAX_UNPACKED);
}

async function seen(deps: ApiDeps, projectId: string, patch: { version?: string; machine?: string }): Promise<void> {
  const row = await deps.store.bridge(projectId);
  if (row && !row.revoked_at) await deps.store.updateBridge(row.id, { last_seen_at: deps.now().toISOString(), ...patch });
}

export async function hello(deps: ApiDeps, projectId: string, request: Request): Promise<Response> {
  const b = await body(request);
  await seen(deps, projectId, { version: str(b.version, "version", { max: 40 }) || undefined, machine: str(b.machine, "machine", { max: 100 }) || undefined });
  return json({ ok: true });
}

export async function next(deps: ApiDeps, projectId: string): Promise<Response> {
  const p = await projectOf(deps.store, projectId);
  await seen(deps, p.id, {});
  return json(await nextBridgeJob(deps.runner, p));
}

function rowsBody(b: Record<string, unknown>): BridgeRows {
  const job = str(b.job, "job", { max: 64, required: true });
  const seq = b.seq;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) throw new ApiError(422, "seq must be a whole number from 1");
  if (!Array.isArray(b.columns) || b.columns.length > MAX_COLS || !b.columns.every((c) => typeof c === "string" && c.length <= 200)) throw new ApiError(422, "columns must be a list of names");
  if (!Array.isArray(b.rows) || b.rows.length > MAX_ROWS) throw new ApiError(422, `rows must be a list of at most ${MAX_ROWS} rows`);
  const width = b.columns.length;
  const rows = b.rows as unknown[];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length !== width || !r.every(isScalar)) throw new ApiError(422, "every row must have one value per column");
  }
  if (typeof b.done !== "boolean") throw new ApiError(422, "done must be true or false");
  const error = b.error === undefined || b.error === null ? undefined : cut(str(b.error, "error", { max: 5000 }), 1000);
  return { job, seq, columns: b.columns as string[], rows: rows as Scalar[][], done: b.done, ...(error ? { error } : {}) };
}

export async function rows(deps: ApiDeps, projectId: string, request: Request): Promise<Response> {
  const p = await projectOf(deps.store, projectId);
  const parsed = rowsBody(await body(request));
  await seen(deps, p.id, {});
  try {
    await acceptRows(deps.runner, p, parsed);
  } catch (e) {
    const x = e as { code?: string; message?: string };
    if (x.code === "42P01" || x.code === "PGRST205") throw e;
    throw new ApiError(400, cut(x.message ?? "The rows were not accepted", 300));
  }
  return json({ ok: true });
}
