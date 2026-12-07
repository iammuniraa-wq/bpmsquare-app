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
