import { parseWatermark } from "./pure";

type Schedule = "off" | "hourly" | "daily" | undefined;

/**
 * When the read-back entities run from the cron. An entity's own schedule wins; otherwise they are nightly (the figures are a daily view), unless the
 * connector as a whole is off. A first load that has not finished (its watermark is a progress mark) keeps going every hour until it is done.
 */
export function readbackSchedule(own: Schedule, connector: Schedule, watermark: string | null): "off" | "hourly" | "daily" {
  if (own) return own;
  if (connector === "off") return "off";
  return parseWatermark(watermark).kind === "progress" ? "hourly" : "daily";
}

/** The hour (UTC) the nightly reads become due. */
export const DAILY_HOUR_UTC = 2;

/** The last time the nightly reads became due, ISO. */
export function dailyDueSince(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DAILY_HOUR_UTC));
  if (d.getTime() > now.getTime()) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString();
}

/** Did a read stop part way? Its watermark then holds a position: the read-back's progress mark, or a cursor with something in it. */
export function isUnfinished(watermark: string | null | undefined): boolean {
  if (!watermark) return false;
  if (watermark.startsWith("k|") || watermark.startsWith("n|")) return !watermark.endsWith("|");
  return parseWatermark(watermark).kind === "progress";
}

export type RunLite = { entity: string; status: string; started_at: string; watermark: string | null };

/**
 * What one turn of the hourly cron runs, in order. One turn is a few minutes for the whole workspace, so a long read must not keep the ones
 * behind it from ever starting: hourly entities first, then the nightly ones not started since they became due, then the nightly ones that
 * stopped part way (longest waiting first). What this turn does not reach is still due in the next one. A run that failed waits for the next night.
 * `runs`: the runs since dailyDueSince().
 */
export function turnOrder<K extends string>(entities: readonly { key: K; schedule: "off" | "hourly" | "daily" }[], runs: readonly RunLite[]): K[] {
  const last = new Map<string, RunLite>();
  for (const r of runs) if (!last.has(r.entity) || last.get(r.entity)!.started_at < r.started_at) last.set(r.entity, r);
  const daily = entities.filter((e) => e.schedule === "daily");
  const stopped = daily.filter((e) => {
    const r = last.get(e.key);
    return !!r && (r.status === "succeeded" || r.status === "partial") && isUnfinished(r.watermark);
  }).sort((a, b) => last.get(a.key)!.started_at.localeCompare(last.get(b.key)!.started_at));
  return [...entities.filter((e) => e.schedule === "hourly"), ...daily.filter((e) => !last.has(e.key)), ...stopped].map((e) => e.key);
}
