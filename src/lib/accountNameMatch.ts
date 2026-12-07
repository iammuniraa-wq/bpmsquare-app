import { nameSimilarity, normaliseName } from "@/lib/analysis/companyKey";

// "Is this company already an account?" by name, for screens that would otherwise offer to create a new one. A name read
// from an email rarely matches the stored name letter for letter ("Al-Osais Contracting" against "Al-Osais Contracting Co."),
// so legal-form words, case and punctuation are ignored, and a clear whole-word match counts as a likely match. Pure: works
// on the list the caller already has, so it runs on the server and in the browser alike.

export type AccountNameMatch<T> = { item: T; exact: boolean };

const LIKELY = 0.75;

/** The shorter name's words appear, in order and whole, in the longer one, and are distinctive enough to mean something. */
function wholeWordsWithin(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const words = short.split(" ");
  if (words.length < 2 && short.length < 5) return false;
  return ` ${long} `.includes(` ${short} `);
}

/**
 * The account `wanted` most likely names, or null. `exact` when the names are the same after normalising; otherwise the
 * single best close match. Two equally close candidates are a tie and give null: guessing between them could attach the
 * record to the wrong customer.
 */
export function matchAccountByName<T extends { name: string | null }>(wanted: string | null | undefined, list: readonly T[]): AccountNameMatch<T> | null {
  const key = normaliseName(wanted);
  if (!key) return null;

  const exact = list.filter((r) => normaliseName(r.name) === key);
  if (exact.length > 0) {
    const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return { item: exact.find((r) => plain(r.name) === plain(wanted)) ?? exact[0], exact: true };
  }

  let best: T | null = null;
  let bestScore = 0;
  let tie = false;
  for (const r of list) {
    const other = normaliseName(r.name);
    if (!other) continue;
    const score = wholeWordsWithin(key, other) ? 0.9 : nameSimilarity(key, other);
    if (score < LIKELY) continue;
    if (score > bestScore) { best = r; bestScore = score; tie = false; }
    else if (score === bestScore) tie = true;
  }
  return best && !tie ? { item: best, exact: false } : null;
}

const GENERIC = new Set([
  "contracting", "contractors", "contractor", "construction", "trading", "industries", "industrial", "enterprises", "engineering",
  "services", "solutions", "projects", "development", "developers", "establishment", "international", "general", "factory",
  "company", "precast", "concrete", "building", "real", "estate", "national", "saudi", "arabia", "arabian", "gulf",
]);

/**
 * The words worth searching the database with, most distinctive first: no legal-form or trade words, at least three letters.
 * Only letters and digits survive normalising, so the words are safe inside an ilike pattern.
 */
export function searchWords(wanted: string | null | undefined, max = 2): string[] {
  const words = normaliseName(wanted).split(" ").filter((w) => w.length >= 3);
  const distinctive = words.filter((w) => !GENERIC.has(w)).sort((a, b) => b.length - a.length);
  return (distinctive.length > 0 ? distinctive : words.sort((a, b) => b.length - a.length)).slice(0, max);
}
