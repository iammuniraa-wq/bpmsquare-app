import { formulaIdentifiers, parseFormula } from "@/lib/estimator/formula";
import { canonUnit, isOverheadOnCost, round4, type EstLine, type QtyInputDef } from "./rules";

// "Build up this rate" with a template that prices SEVERAL parts (a whole civil package). PURE. One BOQ line belongs to one part of
// such a template, so the line's quantity goes into that part's driving input, never into the whole estimate:
//
//   1. the part      the template's group whose name, cost lines and input labels read like the BOQ line. It must win clearly.
//   2. the driver    inside the part, the cost lines measured in the BOQ unit that read most like the line; the number input they are
//                    worked from takes the line's quantity. One input in the BOQ unit takes it as it is; a volume worked from one
//                    area and one depth sets the area (the depth is kept).
//   3. other work    cost lines of the same part in the same unit that the line does NOT read like are separately measured work (a
//                    backfill volume beside a soil replacement volume): their own quantity input is set to 0. Only an input that is a
//                    quantity in the BOQ unit and may be 0 is touched: never a rate, a depth, a percentage or a per-unit value.
//   4. a choice      an option whose label the line states with a number ("2.0 mm") is picked.
//
// Everything is read from the template as it is stored (groups, formulas, units, labels). Nothing is matched on a template's name, and
// when the part or the driver is not clear the answer is null: nothing is filled and the person is asked, as before.

export type PartRule = {
  code: string; group: string; description: string; uom: string; qty: string; waste_pct?: number | string;
  component?: string | null; cost?: { kind?: string; match?: { from?: readonly string[] } | null } | null;
};
export type PartTemplate = { inputs: readonly QtyInputDef[]; rules: readonly PartRule[] };
export type PartFill = {
  /** The group (work package) the BOQ line belongs to, as the template names it. */
  part: string;
  params: Record<string, number | string>;
  /** Cost lines in the BOQ unit whose quantity must come out as the line's quantity: what the caller checks before trusting the fill. */
  verify: string[];
  /** One short line for the estimator: what was filled, so it can be checked. */
  summary: string;
};

const NOISE = new Set(["and", "the", "for", "with", "from", "all", "per", "incl", "including", "work", "works", "type", "item", "complete", "supply", "supplied", "illustrative"]);
const stem = (w: string): string => (w.length > 5 && w.endsWith("ing") ? w.slice(0, -3) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** The words that carry meaning: no numbers (a MasterFormat code, a size), no filler, singular. */
export const partWords = (s: string | null | undefined): Set<string> =>
  new Set((s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !NOISE.has(w)).map(stem));

const COUNT_UNITS = new Set(["ea", "each", "nr", "no", "nos", "number", "pc", "pcs", "piece", "unit", "set"]);
/** The same measure: the same unit in any spelling, or two ways of saying "a number of things". */
export function sameMeasure(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = canonUnit(a);
  const y = canonUnit(b);
  if (!x || !y) return false;
  return x === y || (COUNT_UNITS.has(x) && COUNT_UNITS.has(y));
}

export type PartCandidate = { name: string; texts: readonly string[] };

/**
 * The one part a BOQ line reads like: a word of the part's NAME counts three, a word of its cost lines or inputs one. The best part
 * must have a word of its name in the line and lead the next by two; otherwise null (no part is suggested).
 */
export function matchPart(parts: readonly PartCandidate[], text: string | null | undefined): string | null {
  const hay = partWords(text);
  if (hay.size === 0 || parts.length === 0) return null;
  const scored = parts.map((p) => {
    const name = partWords(p.name);
    const rest = partWords(p.texts.join(" "));
    let score = 0;
    let named = false;
    for (const w of hay) { if (name.has(w)) { score += 3; named = true; } else if (rest.has(w)) score += 1; }
    return { name: p.name, score, named };
  }).sort((a, b) => b.score - a.score);
  const [top, next] = scored;
  if (!top.named || top.score - (next?.score ?? 0) < 2) return null;
  return top.name;
}

/** The parts of a stored estimate, from its lines: for suggesting the part in the picker. The overhead is not a part. */
export function partsOfLines(lines: readonly EstLine[]): (PartCandidate & { code: string })[] {
  const out = new Map<string, PartCandidate & { code: string; texts: string[] }>();
  for (const l of lines) {
    const code = l.wbs_code ? l.wbs_code.split(".")[0] : "";
    const g = l.custom_data?.group;
    if (!code || typeof g !== "string" || !g.trim() || isOverheadOnCost(l)) continue;
    const have = out.get(code) ?? { code, name: g.trim(), texts: [] };
    have.texts.push(l.description);
    out.set(code, have);
  }
  return [...out.values()];
}

/** The WBS output key ("wbs:2") of the part of a stored estimate a BOQ line reads like, or null. */
export function suggestOutput(lines: readonly EstLine[], text: string | null | undefined): string | null {
  const parts = partsOfLines(lines);
  if (parts.length < 2) return null;
  const name = matchPart(parts, text);
  const hit = name ? parts.filter((p) => p.name === name) : [];
  return hit.length === 1 ? `wbs:${hit[0].code}` : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const inRange = (i: QtyInputDef, v: number) => (i.min == null || v >= i.min) && (i.max == null || v <= i.max);
const text = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const labelOf = (i: QtyInputDef) => (i.label ?? i.key).trim();
const isOverheadRule = (r: PartRule) => r.component === "overhead" && r.uom.trim().toLowerCase() === "cost";

export function partFill(template: PartTemplate | null | undefined, line: { text: string | null | undefined; unit: string | null | undefined; qty: number }): PartFill | null {
  if (!template || !Array.isArray(template.inputs) || !Array.isArray(template.rules) || !(line.qty > 0)) return null;
  const inputs = new Map(template.inputs.map((i) => [i.key, i]));
  const rules = template.rules.filter((r) => r && typeof r.group === "string" && typeof r.qty === "string" && !isOverheadRule(r));
  const byCode = new Map(rules.map((r) => [r.code, r]));

  // The inputs a cost line is worked from: named in its quantity or waste formula, directly or through another line's quantity.
  const memo = new Map<string, Set<string>>();
  const refs = (r: PartRule, seen: ReadonlySet<string> = new Set()): Set<string> => {
    const have = memo.get(r.code);
    if (have) return have;
    const out = new Set<string>();
    for (const src of [r.qty, typeof r.waste_pct === "string" ? r.waste_pct : null]) {
      if (!src) continue;
      const parsed = parseFormula(src);
      if (!parsed.ok) continue;
      for (const id of formulaIdentifiers(parsed.ast)) {
        if (inputs.has(id.name)) out.add(id.name);
        else if (id.name.startsWith("qty_")) {
          const other = byCode.get(id.name.slice(4));
          if (other && other.code !== r.code && !seen.has(other.code)) for (const k of refs(other, new Set([...seen, r.code]))) out.add(k);
        }
      }
    }
    if (seen.size === 0) memo.set(r.code, out);
    return out;
  };
  const wordsOfRule = (r: PartRule) => partWords([r.description, ...[...refs(r)].map((k) => labelOf(inputs.get(k)!))].join(" "));

  // 1. The part.
  const groups = [...new Set(rules.map((r) => r.group))];
  if (groups.length < 2) return null;
  const part = matchPart(groups.map((g) => ({ name: g, texts: rules.filter((r) => r.group === g).flatMap((r) => [r.description, ...[...refs(r)].map((k) => labelOf(inputs.get(k)!))]) })), line.text);
  if (!part) return null;
  const mine = rules.filter((r) => r.group === part);

  // 2. The cost lines the BOQ line reads like, among those in its unit (all of the part when none is in that unit).
  const hay = partWords(line.text);
  const inUnit = mine.filter((r) => sameMeasure(r.uom, line.unit));
  const pool = inUnit.length > 0 ? inUnit : mine;
  const score = (r: PartRule) => { const w = wordsOfRule(r); let n = 0; for (const h of hay) if (w.has(h)) n++; return n; };
  const best = Math.max(...pool.map(score));
  const top = pool.filter((r) => score(r) === best);
  const driverKeys = new Set(top.flatMap((r) => [...refs(r)]));
  const drivers = [...driverKeys].map((k) => inputs.get(k)!).filter((i) => i.type === "number");

  const params: Record<string, number | string> = {};
  const said: string[] = [];
  const same = drivers.filter((i) => sameMeasure(i.unit, line.unit));
  if (same.length === 1) {
    if (!inRange(same[0], line.qty)) return null;
    params[same[0].key] = line.qty;
    said.push(`${labelOf(same[0])} ${text(line.qty)}${same[0].unit ? ` ${same[0].unit}` : ""}`);
  } else if (same.length === 0 && canonUnit(line.unit) === "m3") {
    // A volume worked from one plan area and one depth: the depth stays, the area is the volume divided by it.
    const areas = drivers.filter((i) => canonUnit(i.unit) === "m2");
    const depths = drivers.filter((i) => canonUnit(i.unit) === "m");
    if (areas.length !== 1 || depths.length !== 1) return null;
    if (!top.some((r) => refs(r).has(areas[0].key) && refs(r).has(depths[0].key))) return null;
    const depth = num(depths[0].default);
    if (depth == null || !(depth > 0)) return null;
    const area = round4(line.qty / depth);
    if (!(area > 0) || !inRange(areas[0], area)) return null;
    params[areas[0].key] = area;
    said.push(`${labelOf(areas[0])} ${text(area)} ${areas[0].unit ?? "m2"} (${text(line.qty)} ${line.unit ?? "m3"} at ${text(depth)} ${depths[0].unit ?? "m"} ${labelOf(depths[0]).toLowerCase()})`);
  } else return null;

  // 3. Separately measured work of the same part, in the same unit: its own quantity is not this line's.
  if (inUnit.length > 0) {
    const zeroed = new Set<string>();
    for (const r of inUnit) {
      if (top.includes(r)) continue;
      for (const k of refs(r)) {
        const i = inputs.get(k)!;
        if (driverKeys.has(k) || zeroed.has(k) || i.type !== "number" || !sameMeasure(i.unit, line.unit)) continue;
        if ((i.min ?? 0) > 0 || (num(i.default) ?? 0) === 0) continue;
        zeroed.add(k);
        params[k] = 0;
        said.push(`${labelOf(i)} 0`);
      }
    }
  }

  // 4. A choice the line states with a number.
  const flat = (line.text ?? "").toLowerCase().replace(/\s+/g, "");
  const choiceKeys = new Set(mine.flatMap((r) => [...(r.cost?.match?.from ?? []), ...refs(r)]));
  for (const k of choiceKeys) {
    const i = inputs.get(k);
    if (!i || i.type !== "select") continue;
    const hits = (i.options ?? []).filter((o: { key: string; label: string }) => /\d/.test(o.label) && flat.includes(o.label.toLowerCase().replace(/\s+/g, "")));
    if (hits.length === 1) { params[k] = hits[0].key; said.push(`${labelOf(i)} ${hits[0].label}`); }
  }

  return { part, params, verify: top.filter((r) => inUnit.includes(r)).map((r) => r.code), summary: `Filled from the BOQ line for ${part}: ${said.join("; ")}.` };
}

/** True while the estimate still holds every value the fill gave it (so the line saying what was filled is still true). */
export function fillStillHolds(fill: PartFill, params: Record<string, unknown> | null | undefined): boolean {
  if (!params) return false;
  return Object.entries(fill.params).every(([k, v]) => (typeof v === "number" ? Math.abs((num(params[k]) ?? Number.NaN) - v) < 0.00005 : params[k] === v));
}
