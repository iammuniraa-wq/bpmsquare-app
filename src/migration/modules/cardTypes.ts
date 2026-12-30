import type { FloorId } from "./floors";
import type { ModuleId, SourceKind } from "./types";

// The shapes of a question card (section 6.1 of docs/design/migration-2050.md). Pure types; nothing here runs.

export type Start = "copy" | "fresh" | "move";

export type CardRule =
  | "setup" | "same" | "confirm" | "disagree" | "decide" | "gap" | "split" | "fix" | "differs" | "shared" | "refusal" | "hand" | "signoff" | "next" | "done" | "reread" | "finished"
  | "context";

export type Effect =
  | { do: "answer"; module: ModuleId; key: string; value: string }
  | { do: "adopt"; items: string[]; source: SourceKind }
  | { do: "except"; items: string[] }
  /** Records whose `values` say they are finished are left out, except those in `keep`. */
  | { do: "leaveOut"; item: string; values: string[]; keep?: string[] }
  | { do: "off"; item: string }
  | { do: "hand"; item: string }
  | { do: "set"; item: string; keys: string[] | "all"; field: string; value: string | { cut: number } }
  /** `later`: of rows that share a key, only the later ones are left out (keep the first of each). */
  | { do: "skip"; item: string; keys: string[]; later?: true }
  | { do: "add"; item: string; keys: string[]; from: "d365" }
  | { do: "assign"; item: string; by: "all" | { field: string; map: Record<string, string[]> } }
  | { do: "keep"; item: string; company: string; side: "d365" | "plan" }
  | { do: "retry" }
  /** The stored requirements document is read again. */
  | { do: "reread"; file: string }
  | { do: "open"; panel: "connection" | "companies" | "files" | "day" | "hand" }
  /** The panel of one item ("module:step"), where its own File button places a file on it without guessing. */
  | { do: "open"; panel: "item"; item: string }
  /** "I do these later": the card is answered, nothing else changes. */
  | { do: "later" }
  | { do: "read" } | { do: "sign" } | { do: "company"; code: string }
  /** A person saw what the card showed and goes on. Changes no record. */
  | { do: "ack" }
  /** Reads again who the connection writes as and in which company. Read only; stores no answer. */
  | { do: "recheck" };

export type Option = {
  /** Stable inside the card: "yes", "doc", "d365", "o1". For a `decide` card it is the answer itself. */
  id: string;
  /** At most 40 characters. */
  label: string;
  /** At most 60 characters. */
  sub?: string;
  source?: SourceKind;
  effects: Effect[];
  /** Words the type-it bar matches without AI. */
  words: string[];
};

export type Card = {
  /** rule + ":" + module + ":" + subject [+ ":" + company]; stable while the cause exists. */
  id: string;
  rule: CardRule;
  module: ModuleId | "build";
  floor: FloorId | null;
  /** null = every target company. */
  company: string | null;
  /** At most 90 characters; ends with "?" when it is a question. */
  title: string;
  /** At most 160 characters, two sentences at most. */
  why: string;
  /** 1 to 3; options[0] is the recommendation. */
  options: Option[];
  /** One value typed in place (a shortened name). The first option is disabled while it breaks the limit. */
  edit?: { item: string; key: string; field: string; label: string; value: string; max: number };
  /** "Look inside": rows shown on request. */
  look?: { label: string; value: string; note?: string; item?: string }[];
  /** How many items this card settles, per floor. Feeds the pins on the building. */
  counts: Partial<Record<FloorId, number>>;
  /** Records it settles; 0 when it is about items. */
  records: number;
  /** The load cannot start while it is open. */
  blocks: boolean;
  /** "Ask me later" is offered. */
  later: boolean;
  /** Key of the InfoTip text in ui/tips.ts. */
  info?: string;
  /** false when nothing recommends options[0] (the view then draws every option outlined). Absent = true. */
  recommended?: boolean;
};

/** What the store keeps of an answered card: the option id, and what the option needs beyond it. Effects are saved with it so a replay never depends on the card being generated again. */
export type DecisionDetail = {
  effects?: Effect[];
  /** A typed value (a shortened name). */
  value?: string;
  /** Items taken out of a bulk card. */
  except?: string[];
  /** Keys taken out of a "confirm" card. */
  notThese?: string[];
  /** What the screen says about an answered card later: the card's title, the option's label and the floor, saved because the card may not be made again. */
  title?: string;
  label?: string;
  floor?: FloorId | null;
  /** The mapping of a split, as the user gave it. */
  map?: Record<string, string[]>;
};
export type Decision = { card: string; option: string | null; detail: DecisionDetail | null; at: string; later_at?: string | null };
