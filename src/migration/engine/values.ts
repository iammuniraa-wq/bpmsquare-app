import type { ListId } from "../contract";

export type DecideInput = {
  /** The user's choices for this list, by old value exactly as the old system spells it. */
  user?: ReadonlyMap<string, string>;
  /** Codes that already exist in the new system. Empty or missing: the list could not be read. */
  existing?: ReadonlySet<string>;
  /** The object that provides this list is part of the project, so the old code arrives with it. */
  provided: boolean;
};

/** The code among `existing` that equals `value` when capitals are ignored. Sorted first, so the answer never depends on the order the new system listed them in. */
export function sameIgnoringCase(existing: ReadonlySet<string> | undefined, value: string): string | null {
  if (!existing || existing.size === 0) return null;
  if (existing.has(value)) return value;
  const wanted = value.toUpperCase();
  let found: string | null = null;
  for (const code of existing) if (code.toUpperCase() === wanted && (found === null || code < found)) found = code;
  return found;
}

/**
 * The new value of one old code, or null when nobody has decided yet.
 * Order: the user's choice; the same code in the new system; that code spelled with other capitals; the same code when it is copied along;
 * the same code when the new system's list could not be read.
 */
export function decide(_list: ListId, old: string, { user, existing, provided }: DecideInput): string | null {
  const chosen = user?.get(old);
  if (chosen !== undefined && chosen !== null) return chosen;
  const match = sameIgnoringCase(existing, old);
  if (match !== null) return match;
  if (provided) return old;
  if (!existing || existing.size === 0) return old;
  return null;
}
