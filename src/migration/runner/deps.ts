import type { BridgePack, OnlineClient, OnlinePack, SourceType, Store, SystemRow, TargetAdapter, TargetType } from "../contract";

/** Everything the runner needs from outside. Tests pass the memory store, fake packs and a fake new system. */
export type RunnerDeps = {
  store: Store;
  bridgePacks: Partial<Record<SourceType, BridgePack>>;
  onlinePacks: Partial<Record<SourceType, OnlinePack>>;
  targets: Record<TargetType, TargetAdapter>;
  /** A signed-in client of one connected system. */
  client(system: SystemRow): Promise<OnlineClient>;
  now(): Date;
};
