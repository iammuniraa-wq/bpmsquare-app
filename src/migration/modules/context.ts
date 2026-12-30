import type { ConnectionContext } from "../contract";
import type { ModuleDef, StepDef } from "./types";

// The company the connection works in, shown before the first numbered record goes to a company. D365 draws a record's number from the number sequence
// of the company the session works in (the integration user's default company), not from the company named in the record: an insert into the new
// company from a session in the old one was refused for a sequence the old one lacked, or takes a number from the old one's sequence. Read only.

export type ContextFacts = ConnectionContext & {
  at: string;
  /** The system the facts were read on. */
  system: "test" | "live";
};

/** What the adapter gives back: the facts without the time and the system. */
export type ContextRead = ConnectionContext;

export type Numbered = { id: string; label: string; sequence: string; sequenceLabel: string; set: string | null };

/** The items whose records D365 numbers. */
export function numberedItems(defs: readonly ModuleDef[]): Numbered[] {
  return defs.filter((d) => d.available).flatMap((d) => d.steps.flatMap((s: StepDef): Numbered[] =>
    s.kind === "entity" && s.entity.numbered ? [{ id: `${d.id}:${s.id}`, label: s.label, sequence: s.entity.numbered.sequence, sequenceLabel: s.entity.numbered.label, set: s.entity.set ?? null }] : []));
}

export type ContextState = "unread" | "unknown" | "same" | "differs";
export function contextState(f: ContextFacts | null, company: string): ContextState {
  if (!f) return "unread";
  if (!f.company) return "unknown";
  return f.company.toUpperCase() === company.toUpperCase() ? "same" : "differs";
}

/** A short mark of what the card showed: a new reading that says something else makes a new card, so an answer never outlives what it was given on. */
export function contextMark(f: ContextFacts | null, company: string, sequences: readonly string[]): string {
  const seq = sequences.map((s) => { const x = f?.sequences[company.toUpperCase()]?.[s]; return `${s}=${x?.code ?? ""}/${x?.manual ?? ""}`; }).sort().join(",");
  const text = f ? `${f.system}|${(f.user ?? "").toLowerCase()}|${(f.company ?? "").toUpperCase()}|${company.toUpperCase()}|${seq}` : `none|${company.toUpperCase()}`;
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
