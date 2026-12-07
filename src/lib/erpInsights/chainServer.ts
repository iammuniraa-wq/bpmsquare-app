import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { finishRun, lastWatermark, runPull, startRun } from "@/lib/connectors/d365/server";
import type { D365ReadbackKey } from "@/lib/connectors/d365/types";
import { decideNext } from "./chain";

/** Starts the next chunk in a fresh invocation (so it has its own time limit and survives the page being closed). A failure to start is left to the hourly cron. */
export async function triggerNextChunk(origin: string, tenantId: string, entity: D365ReadbackKey, n: number): Promise<void> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return;
  try {
    await fetch(`${origin}/api/middleware/cron/continue-load`, {
      method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ tenant_id: tenantId, entity, n }), signal: AbortSignal.timeout(15_000),
    });
  } catch { /* the hourly run continues an unfinished load */ }
}

/** One chunk of an unfinished first load. Returns whether another should follow. A chunk that moved nothing is recorded as a failed run so the screen shows why. */
export async function runChunk(admin: SupabaseClient, tenantId: string, entity: D365ReadbackKey, n: number): Promise<boolean> {
  const before = await lastWatermark(admin, tenantId, entity);
  const res = await runPull(admin, tenantId, entity, { trigger: "schedule", userId: null, deadline: Date.now() + 200_000 });
  const after = await lastWatermark(admin, tenantId, entity);
  const d = decideNext({ error: res.error, before, after, n });
  if (d.go) return true;
  if (d.stalled) {
    const started = await startRun(admin, tenantId, entity, "pull", "schedule", null);
    if (started.runId) await finishRun(admin, tenantId, started.runId, { read: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 }, [], d.stalled, null);
  }
  return false;
}

