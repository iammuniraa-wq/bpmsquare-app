"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getServerSnapshot, getSnapshot, startEngine, subscribe, type EngineSnapshot } from "./engine";

/** The shared 3D engine and its state. `version` changes when the engine becomes ready or comes back after a lost context, so a draw effect lists it as a dependency. */
export function useEngine(): EngineSnapshot {
  const s = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => { void startEngine(); }, []);
  return s;
}
