import type { ProjectRow, RunRow, Store } from "../contract";

/**
 * Did anything change after this run? Told from the data itself, because a change always leaves a trace there: a new reading leaves records
 * "read", every change of fields, values, companies or objects is followed by a check that sets records back to "ready", and until that check
 * has run its job is still open. Records the run left waiting or failed are its own gaps, not a change.
 */
export async function changedSinceRun(store: Store, project: Pick<ProjectRow, "id">, run: Pick<RunRow, "id" | "status" | "started_at" | "finished_at">): Promise<boolean> {
  if (run.status === "running") return false;
  const open = await store.jobs(project.id, { run_id: null, status: ["queued", "leased"] });
  if (open.some((j) => j.kind !== "target_values")) return true;
  const since = Date.parse(run.finished_at ?? run.started_at);
  for (const o of await store.objects(project.id)) {
    if (!o.included) continue;
    if (o.read_at && Date.parse(o.read_at) > since) return true;
    const c = await store.countRecords(project.id, o.object);
    if (c.read > 0 || c.ready > 0) return true;
  }
  return false;
}
