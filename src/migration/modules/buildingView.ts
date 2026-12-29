import type { ObjectId, ProjectStage } from "../contract";
import type { Card } from "./cardTypes";
import type { FloorId } from "./floors";
import type { How } from "./how";
import type { ItemState } from "./state";
import type { ModuleId, SourceKind } from "./types";

// What the building screen receives (section 9 of docs/design/migration-2050.md). The server and the screen are both written against this file.

export type FloorCard = {
  id: FloorId; label: string; short: string; level: number; lane: number; available: boolean;
  total: number; ready: number; loaded: number; open: number; hand: number;
  state: "na" | "empty" | "filling" | "ready" | "loading" | "loaded" | "refused";
  /** This floor alone may be loaded now for the company shown. */
  may_load: boolean;
};

export type BuildingView = {
  project: { id: string; name: string; start: "copy" | "fresh" | "move"; stage: ProjectStage };
  source: { code: string; name: string } | null;
  companies: { code: string; name: string; loaded: boolean }[];
  company: string | null;
  system: "test" | "live";
  floors: FloorCard[];
  total: number; ready: number; loaded: number;
  card: (Card & { recommended: boolean }) | null;
  dots: { answered: number; open: number };
  undo: { label: string } | null;
  reading: { state: "none" | "reading" | "waiting" | "done" | "old" | "failed"; done: number; lists: number; at: string | null; wait_s: number | null; message: string | null; failed?: number; not_given?: string[] };
  run: { id: string; state: "running" | "waiting" | "stopped"; floor: FloorId | null; item: string | null; wait_s: number | null } | null;
  may_load: boolean;
  /** One line, said under the disabled button. */
  why_not: string | null;
  hand_open: number;
  ai: boolean;
  /** The number of the migration that has to be run first ("0287"), or null. */
  needs_update: string | null;
};

export type FloorView = {
  floor: FloorCard; company: string | null;
  cards: { id: string; title: string; answered: string | null; may_change: boolean }[];
  items: {
    id: string; module: ModuleId; step: string; label: string; state: ItemState; how: How; source: SourceKind | null;
    records: number; new: number; same: number; differs: number; left_alone: number; refused: number; /** Left out as finished, by a person's choice; finished but kept for the money on them. */ left_out?: number; kept_balance?: number;
    note: string | null; object: ObjectId | null;
  }[];
  hand: { id: string; module: ModuleId; step: string; item: string; label: string; path: string; link: string | null; done: boolean; by: string | null; at: string | null; reason?: string; assist?: import("./buildInput").HandAssist;
    /** The values somebody gave for it: a file or a link, kept as the record. */
    file?: { id: string; name: string; rows: number; host: string | null; sample: string[] } }[];
  not_used: { id: string; label: string; why: string }[];
};

export type RecordState = "new" | "same" | "differs" | "left_alone" | "refused";
export type ItemDetail = {
  id: string; module: ModuleId; step: string; label: string; company: string | null; state: ItemState; how: How; source: SourceKind | null;
  counts: Record<RecordState, number>;
  columns: { name: string; label: string }[];
  /** At most 200, after the filter. `message` is what D365 answered to a refused record. */
  rows: { key: string; state: RecordState; values: Record<string, string>; message: string | null }[];
  more: number;
  note: string | null; object: ObjectId | null;
  /** Which rows the item uses, and what can be switched to. Entity items only. */
  input?: { use: "system" | "file" | "link"; system: boolean; file: { name: string; rows: number; host: string | null } | null };
  /** The id of the item's own explanation; null = the general one. */
  tip: string | null;
};

export type SayResult = {
  did: "answered" | "undone" | "later" | "show" | "confirm" | "said" | "none";
  view?: BuildingView; floor?: FloorId;
  confirm?: { option: string; value: string | null; text: string };
  say?: string;
};

export type AnswerBody = { card: string; option: string; value?: string; detail?: { except?: string[]; notThese?: string[]; map?: Record<string, string[]> } };
