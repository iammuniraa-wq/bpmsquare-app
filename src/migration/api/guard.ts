import type { ApiDeps } from "./deps";
import type { ObjectDef, ObjectId, ProjectRow, RunRow, Store } from "../contract";
import { OBJECT_IDS } from "../contract";
import { OBJECTS, OBJECT_BY_ID, usesList } from "../model/objects";
import { planCheck, unansweredBatches } from "../runner/plan";
import { ApiError, idParam } from "./http";

/** The project of this workspace, looked up by id before anything else. Another workspace's id is simply not found. */
export async function projectOf(store: Store, id: string | undefined): Promise<ProjectRow> {
  const p = await store.project(idParam(id));
  if (!p) throw new ApiError(404, "Migration not found");
  return p;
}

export async function runningRun(store: Store, projectId: string): Promise<RunRow | null> {
  return (await store.runs(projectId)).find((r) => r.status === "running") ?? null;
}

export function assertOpen(p: ProjectRow): void {
  if (p.stage === "cleared") throw new ApiError(409, "The data of this migration has been cleared");
  if (p.stage === "live") throw new ApiError(409, "This migration is live and can no longer be changed");
}

/** Edits are refused while a run loads, so a run never mixes two states of the settings. */
export async function assertEditable(store: Store, p: ProjectRow): Promise<void> {
  assertOpen(p);
  if (await runningRun(store, p.id)) throw new ApiError(409, "A run is going. Stop it before changing this");
}

/** An edit of what is moved: as assertEditable, and no batch of a final load may be open. */
export async function assertChangeable(store: Store, p: ProjectRow): Promise<void> {
  await assertEditable(store, p);
  await assertAnswered(store, p.id);
}

/**
 * A final load that stopped with a batch unanswered must finish it before anything changes its records: a new reading or check would
 * forget the batch, and it could reach the live system twice. The way out is to start the final load again.
 */
export async function assertAnswered(store: Store, projectId: string): Promise<void> {
  if ((await unansweredBatches(store, projectId)).length) {
    throw new ApiError(409, "The last final load still waits for an answer on one batch. Start the final load again to finish it");
  }
}

/** A signed-off migration goes back to testing when anything it was signed on changes; the included objects are checked again. */
export async function changed(store: Store, p: ProjectRow, objects?: ObjectId[]): Promise<void> {
  if (p.stage === "signed_off") await store.updateProject(p.id, { stage: "testing", signed_off_by: null, signed_off_at: null, signed_off_run: null });
  await planCheck(store, p, objects);
}

/** The objects whose check can depend on `object`: what lists it as a need, or looks values up in the set-up data it brings. */
export function dependents(object: ObjectId): ObjectId[] {
  const out = new Set<ObjectId>();
  const walk = (id: ObjectId) => {
    const list = OBJECT_BY_ID[id].provides;
    for (const o of OBJECTS) if (o.id !== object && !out.has(o.id) && (o.needs.includes(id) || (list && usesList(o, list)))) {
      out.add(o.id);
      walk(o.id);
    }
  };
  walk(object);
  return [...out];
}

export function objectParam(v: string | undefined): ObjectDef {
  if (!v || !(OBJECT_IDS as readonly string[]).includes(v)) throw new ApiError(404, "Object not found");
  return OBJECT_BY_ID[v as ObjectId];
}

/** The stored requirements documents of a project go with its data. */
export async function removeStoredFiles(deps: ApiDeps, projectId: string): Promise<void> {
  if (!deps.modules || !deps.staging) return;
  for (const f of await deps.modules.files(projectId)) if (f.summary.path) await deps.staging.remove(projectId, f.summary.path).catch(() => undefined);
}
