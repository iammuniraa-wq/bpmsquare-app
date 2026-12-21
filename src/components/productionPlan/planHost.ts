import type { Dispatch, SetStateAction } from "react";
import type { PlanBoard, PlanEntry, PlanItem, PlanMould, Suggestion } from "@/lib/productionPlan/types";
import type { OpenPiece, PlanUi, SayAction } from "./planStore";

// What the actions of the Production plan screen need from the hook that owns the state. The actions never hold a copy of the state: they read it
// through `live` when they run, and change it with updater functions, so two quick changes never overwrite each other.

export type Maps = {
  itemById: ReadonlyMap<string, PlanItem>;
  mouldById: ReadonlyMap<string, PlanMould>;
  entryById: ReadonlyMap<string, PlanEntry>;
  suggestionsAt: ReadonlyMap<string, Suggestion[]>;
};
export type Live = { data: PlanBoard; ui: PlanUi; suggestions: Suggestion[]; projectProp: string | null; maps: Maps };

/** The latest committed state, for actions that run after a render. A plain holder rather than a ref: nothing reads it while drawing. */
export class LiveBox {
  private v: Live;
  constructor(v: Live) { this.v = v; }
  get = (): Live => this.v;
  set(v: Live): void { this.v = v; }
}

export type Host = {
  live: () => Live;
  setData: Dispatch<SetStateAction<PlanBoard>>;
  setSuggestions: Dispatch<SetStateAction<Suggestion[]>>;
  setUi: (patch: Partial<PlanUi>) => void;
  setOpened: (o: OpenPiece | null) => void;
  /** +1 when a write starts, -1 when it ends. */
  busy: (delta: 1 | -1) => void;
  say: (text: string, actions?: SayAction[]) => void;
  /** A question: it stays until it is answered. */
  ask: (text: string, actions: SayAction[]) => void;
  fail: (text: string) => void;
  /** Keeps a way back for Ctrl+Z and returns the Undo button for the message. */
  undoable: (back: () => Promise<void> | void) => SayAction;
};
