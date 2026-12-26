import type { AskAi } from "../modules/buildingAi";
import type { ModuleStore } from "../modules/store";
import type { BridgePack, OnlineClient, OnlinePack, SourceType, Store, SystemRow, TargetAdapter, TargetType } from "../contract";

/** Everything the runner needs from outside. Tests pass the memory store, fake packs and a fake new system. */
export type RunnerDeps = {
  store: Store;
  bridgePacks: Partial<Record<SourceType, BridgePack>>;
  onlinePacks: Partial<Record<SourceType, OnlinePack>>;
  targets: Record<TargetType, TargetAdapter>;
  /** A signed-in client of one connected system. */
  /** `retryOn429: false` hands a 429 to the caller (the pacer) with its Retry-After instead of waiting inside the client. */
  client(system: SystemRow, o?: { retryOn429?: boolean }): Promise<OnlineClient>;
  now(): Date;
  /** The module answers, steps and what was read from D365. Only the jobs of the building (evidence, item) need it. */
  modules?: ModuleStore;
  /** The workspace's AI, metered by whoever builds the deps. Without it nothing is explained and nothing else changes. */
  ai?: AskAi;
  /** The change log. Absent when a job runs with no person behind it. */
  audit?(p: { id: string; label: string; action: "create" | "update" | "delete"; note?: string }): Promise<void>;
};
