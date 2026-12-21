import type { Card } from "./cardTypes";
import { FLOORS, type FloorId } from "./floors";

// The type-it bar, the part that needs no AI (section 6.7 of docs/design/migration-2050.md). Pure: the typed words and the current card in, one action out.
// A match acts at once; anything else is `none` and the caller may ask the AI (which only ever proposes, never stores).

export type Said =
  | { do: "undo" }
  | { do: "later" }
  | { do: "show"; floor: FloorId }
  | { do: "choose"; option: string }
  | { do: "none" };

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string): string[] => norm(s).split(" ").filter(Boolean);

export function floorFrom(text: string): FloorId | null {
  const t = norm(text).replace(/^(show|open|go to|goto)\s+/, "").replace(/^(the\s+)?/, "").replace(/\s+floor$/, "").trim();
  if (!t) return null;
  const exact = FLOORS.find((f) => [f.id, norm(f.label), norm(f.short)].includes(t));
  return exact?.id ?? null;
}

export function say(text: string, card: Card | null): Said {
  const t = norm(text);
  if (!t) return { do: "none" };
  if (/^(undo|go back|back)$/.test(t)) return { do: "undo" };
  if (/^(later|ask me later|skip|not now)$/.test(t) && card?.later) return { do: "later" };
  if (/^(show|open|go to|goto)\s/.test(t)) {
    const floor = floorFrom(t);
    if (floor) return { do: "show", floor };
  }
  if (!card) return { do: "none" };

  const digit = /^(?:option\s+)?([1-3])$/.exec(t);
  if (digit) {
    const o = card.options[Number(digit[1]) - 1];
    return o ? { do: "choose", option: o.id } : { do: "none" };
  }
  if (t === "yes" && card.options.length === 1) return { do: "choose", option: card.options[0].id };
  const exact = card.options.filter((o) => norm(o.label) === t || norm(o.id) === t);
  if (exact.length === 1) return { do: "choose", option: exact[0].id };

  const have = new Set(tokens(text));
  const scored = card.options.map((o) => ({ id: o.id, score: o.words.filter((w) => have.has(norm(w))).length })).filter((s) => s.score > 0);
  const best = Math.max(0, ...scored.map((s) => s.score));
  const top = scored.filter((s) => s.score === best);
  return best > 0 && top.length === 1 ? { do: "choose", option: top[0].id } : { do: "none" };
}
