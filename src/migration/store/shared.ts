import type { JobRow, RecordState, RunKind } from "../contract";

// Pieces both stores share, so the memory store and the Supabase store cannot drift apart.

/** PostgREST answers at most this many rows. */
export const PAGE = 1000;
/** Ids in one `.in(...)`: the address stays short. */
export const IN_CHUNK = 200;
/** Business keys are longer than ids. */
export const KEY_CHUNK = 100;
export const WRITE_CHUNK = 500;
export const RECORD_CHUNK = 250;

export const RECORD_STATES: RecordState[] = ["read", "ready", "waiting", "loaded", "failed", "skipped"];

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const emptyCounts = (): Record<RecordState, number> => ({ read: 0, ready: 0, waiting: 0, loaded: 0, failed: 0, skipped: 0 });

export const formatRef = (n: number): string => `MIG-${String(n).padStart(4, "0")}`;
export function refNumber(ref: string): number {
  const m = /^MIG-(\d+)$/.exec(ref);
  return m ? Number(m[1]) : 0;
}
export const nextRef = (refs: readonly string[]): string => formatRef(refs.reduce((m, r) => Math.max(m, refNumber(r)), 0) + 1);
export const runTag = (projectRef: string, kind: RunKind, no: number): string => `${projectRef}-${kind === "test" ? "T" : "F"}${no}`;

export function runningError(): Error {
  return Object.assign(new Error("Another run of this project is still going"), { code: "running" });
}
export function notYourProject(): Error {
  return Object.assign(new Error("Project not found"), { code: "project" });
}

/** Keeps the last of several rows with the same key; one write statement may not touch a row twice. */
export function lastByKey<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const m = new Map<string, T>();
  for (const r of rows) m.set(key(r), r);
  return [...m.values()];
}

/** Text typed into a search box, made safe for an ilike pattern inside PostgREST's `or` list. */
export function cleanSearch(s: string | undefined): string {
  return (s ?? "").replace(/[*%,()"\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export const dueAt = (job: Pick<JobRow, "not_before">, nowMs: number): boolean => Date.parse(job.not_before) <= nowMs;

/** The one rule of claimJob: only the first unfinished job of the project may run, and only when it is due and belongs to the asking worker. */
export function mayClaim(first: JobRow | undefined, worker: "server" | "bridge", nowMs: number): first is JobRow {
  return !!first && first.worker === worker && dueAt(first, nowMs);
}

/** Value a referenced record gives its referrers; null = the record does not count as existing. */
export function refValue(r: { state: RecordState; old_key: string; new_key: string | null }): string | null {
  if (r.state === "skipped") return null;
  if (r.state === "read") return r.old_key;
  return r.new_key;
}
