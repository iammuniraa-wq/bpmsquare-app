import { isOwnStoragePath } from "@/lib/storagePath";

// The selfie purge deletes, so both of its inputs are checked before anything is removed.

export const MAX_RETENTION_DAYS = 36_500;

/** The instant before which selfies are purged. Throws on a period that is not a sensible number of days. */
export function retentionCutoff(days: number, now: number): string {
  if (!Number.isFinite(days) || days <= 0 || days > MAX_RETENTION_DAYS) {
    throw new Error(`selfie retention period is not usable: ${days} days`);
  }
  return new Date(now - days * 86_400_000).toISOString();
}

/** A selfie is only ever removed from inside its own workspace's folder. */
export function isOwnSelfiePath(path: string, tenantId: string): boolean {
  return isOwnStoragePath(path, tenantId);
}
