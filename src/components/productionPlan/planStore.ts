"use client";

import { createContext, useContext } from "react";
import type { BoardKind, Opening, PlanBoard, PlanEntry, PlanItem, PlanMould, PlanSettings, PlanView, SiteNeed, Suggestion } from "@/lib/productionPlan/types";

// The one state of the Production plan screen. PlanScreen owns it and provides it; every view, drawer and panel reads it with usePlan() and acts through
// `act`, so a rule, a message or an undo is written once. Views never call the API themselves (the drawers for Ask and Excel return proposals, not writes).

export type DrawerId = "need" | "todo" | "suggested" | "plant" | "filters" | "ask" | "colours";

/** What a person holds to place: a piece of an item, or a piece already on the board. */
export type Pick = { kind: "item"; itemId: string } | { kind: "entry"; entryId: string };

/** What the panel at the right shows: an item, one of its pieces, and the place it has. */
export type OpenPiece = { itemId: string; pieceNo?: number | null; entryId?: string | null; suggestionKey?: string | null };

export type PlanUi = {
  view: PlanView;
  board: BoardKind;
  /** Which of the loaded weeks is shown: 0, 1 or 2. */
  week: number;
  /** The day the dashboard and the hollow-core lines show. */
  day: string;
  projectId: string | null;
  thickness: number | null;
  /** Only on the hollow-core board: the strand pattern shown. */
  strands: number | null;
  /** The building and side in the 3D view and in Need / Group. */
  building: string | null;
  side: string | null;
  castingDays: number;
  names: boolean;
  full: boolean;
  folded: boolean;
  drawer: DrawerId | null;
  pick: Pick | null;
  find: string;
};

export type SayAction = { label: string; run: () => void };

export type ItemPatch = {
  width_mm?: number | null; height_mm?: number | null; thickness_mm?: number | null; strands?: number | null; openings?: Opening[] | null;
  side?: string | null; board?: BoardKind | null; group_key?: string | null;
};

export type PlanActions = {
  /** The short message at the bottom, with up to two answers. */
  say: (text: string, actions?: SayAction[]) => void;
  /** Something went wrong: the message stays longer and is marked. */
  fail: (text: string) => void;
  /** Loads the board again; `week` jumps to the week that holds that day. */
  refresh: (week?: string) => Promise<void>;
  open: (p: OpenPiece | null) => void;
  /** Puts what is held on a mould and day. The rules are checked here first, so a refusal is instant, then the server decides. */
  place: (pick: Pick, mouldId: string, day: string) => Promise<void>;
  takeOff: (entryIds: string[]) => Promise<void>;
  markCast: (entryId: string, cast: boolean) => Promise<void>;
  /** Shows places as suggested. Nothing is stored. */
  suggest: (s: Suggestion[], message: string) => void;
  /** Stores the suggestions of these keys (all when left out). */
  accept: (keys?: string[]) => Promise<void>;
  drop: (keys: string[]) => void;
  /** Groups what is still to plan in this scope and suggests moulds for it, then goes to the Plan view. */
  propose: (scope: { projectId?: string | null; building?: string | null; side?: string | null; thickness?: number | null }) => void;
  fillLines: (day: string) => void;
  mouldDown: (mouldId: string, from: string, to: string | null) => Promise<void>;
  mouldUp: (mouldId: string) => Promise<void>;
  saveItem: (itemId: string, patch: ItemPatch) => Promise<boolean>;
  /** Reads size, openings and strands from the item's drawing with the AI. */
  readDrawing: (itemId: string) => Promise<boolean>;
  saveNeed: (need: { project_id: string; building: string; side: string; need_by: string | null }) => Promise<void>;
  saveSettings: (s: Partial<PlanSettings>) => Promise<boolean>;
  release: () => Promise<void>;
  /** Released pieces back to planned, while D365 has made no order for them. */
  takeBack: (entryIds: string[]) => Promise<void>;
};

export type PlanStore = {
  data: PlanBoard;
  ui: PlanUi;
  setUi: (patch: Partial<PlanUi>) => void;
  suggestions: Suggestion[];
  itemById: ReadonlyMap<string, PlanItem>;
  mouldById: ReadonlyMap<string, PlanMould>;
  entryById: ReadonlyMap<string, PlanEntry>;
  /** `${mould_id}|${plan_date}` -> what is there. */
  entriesAt: ReadonlyMap<string, PlanEntry[]>;
  suggestionsAt: ReadonlyMap<string, Suggestion[]>;
  /** Items the project, thickness and strand filters let through. */
  visible: (i: PlanItem | undefined) => boolean;
  opened: OpenPiece | null;
  busy: boolean;
  act: PlanActions;
};

export const PlanContext = createContext<PlanStore | null>(null);
export function usePlan(): PlanStore {
  const s = useContext(PlanContext);
  if (!s) throw new Error("usePlan() needs PlanScreen around it");
  return s;
}

export const at = (mouldId: string, day: string): string => `${mouldId}|${day}`;
export const needFor = (needs: readonly SiteNeed[], i: Pick2): string | null =>
  needs.find((n) => n.project_id === i.project_id && n.building === (i.building ?? "") && n.side === (i.side ?? ""))?.need_by ?? null;
type Pick2 = { project_id: string; building: string | null; side: string | null };

/** A building is named once per project: two projects may both have a "Block B". */
export type BuildingKey = { projectId: string; building: string };

/** What the lens, the drawings and the panel draw. */
export type PieceLook = { key: string; board: BoardKind; width_mm: number | null; height_mm: number | null; thickness_mm: number | null; openings: Opening[] | null; strands: number | null };
export const lookOf = (i: PlanItem): PieceLook => ({ key: `${i.id}|${JSON.stringify(i.shape)}`, board: i.board, ...i.shape });

/** CSS variables of the four states, defined once in PlanScreen.module.css (.root), light and dark. */
export const STATE_COLOR = { cast: "var(--pp-cast)", released: "var(--pp-sent)", planned: "var(--pp-plan)", suggested: "var(--pp-sug)", repair: "var(--pp-bad)", none: "var(--pp-none)" } as const;
export const STATE_LABEL = { cast: "Cast", released: "Released", planned: "Planned", suggested: "Suggested", repair: "Repair", none: "Not planned" } as const;
