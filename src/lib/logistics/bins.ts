const PART = /\d+|[A-Z]+/g;
const MAX = 1000;

/** "A-01-01" .. "A-03-10" -> every code in between, part by part (numbers keep their width, single letters run). */
export function expandBinRange(from: string, to: string): { ok: true; codes: string[] } | { ok: false; error: string } {
  const a = from.trim().toUpperCase();
  const b = (to.trim() || from.trim()).toUpperCase();
  if (!a) return { ok: false, error: "Enter a bin code" };
  const shape = (s: string) => s.replace(PART, "#");
  const pa = a.match(PART) ?? [];
  const pb = b.match(PART) ?? [];
  if (shape(a) !== shape(b) || pa.length !== pb.length) return { ok: false, error: "Both codes must have the same shape" };
  const ranges: string[][] = [];
  let total = 1;
  for (let i = 0; i < pa.length; i++) {
    const x = pa[i], y = pb[i];
    let values: string[] = [];
    if (x === y) values = [x];
    else if (/^\d+$/.test(x) && /^\d+$/.test(y) && Number(y) > Number(x)) {
      if (Number(y) - Number(x) >= MAX) return { ok: false, error: `At most ${MAX} bins at once` };
      for (let n = Number(x); n <= Number(y); n++) values.push(String(n).padStart(x.length, "0"));
    } else if (x.length === 1 && y.length === 1 && x >= "A" && y > x) {
      for (let n = x.charCodeAt(0); n <= y.charCodeAt(0); n++) values.push(String.fromCharCode(n));
    } else return { ok: false, error: "The last code must come after the first" };
    total *= values.length;
    if (total > MAX) return { ok: false, error: `At most ${MAX} bins at once` };
    ranges.push(values);
  }
  const literals = a.split(PART);
  let codes = [literals[0]];
  ranges.forEach((values, i) => { codes = codes.flatMap((c) => values.map((v) => c + v + literals[i + 1])); });
  return { ok: true, codes };
}
