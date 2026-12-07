// A DXF is a sequence of (group code, value) line pairs. The tokenizer reads them into two parallel arrays in one linear pass (no split of
// the whole text, no per-pair object), so a multi-MB file costs one scan. The reader then walks RECORDS: a record starts at a code-0 pair.

export type Tokens = {
  codes: Int32Array;
  vals: string[];
  n: number;
  /** 1-based line number of a group-code line that is not a number: the file is not a DXF from there on. */
  badLine: number | null;
  /** The text ended after a code line, in the middle of a pair. */
  truncatedPair: boolean;
  /** `0 / EOF` was seen. */
  sawEof: boolean;
  /** `999` comment records seen before the first section (dropped). */
  comments: string[];
};

export function tokenize(input: string): Tokens {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  let newlines = 0;
  for (let p = text.indexOf("\n"); p >= 0; p = text.indexOf("\n", p + 1)) newlines++;
  const cap = Math.floor((newlines + 2) / 2) + 1;
  const codes = new Int32Array(cap);
  const vals: string[] = new Array(cap);
  let n = 0;
  let pos = 0;
  let line = 0;
  let badLine: number | null = null;
  let truncatedPair = false;
  let sawEof = false;
  const comments: string[] = [];
  const len = text.length;

  const nextLine = (): string | null => {
    if (pos > len) return null;
    if (pos === len) { pos = len + 1; return null; }
    let nl = text.indexOf("\n", pos);
    if (nl < 0) nl = len;
    let end = nl;
    if (end > pos && text.charCodeAt(end - 1) === 13) end--;
    const s = text.slice(pos, end);
    pos = nl + 1;
    line++;
    return s;
  };

  while (n < cap) {
    const codeLine = nextLine();
    if (codeLine === null) break;
    const trimmed = codeLine.trim();
    if (trimmed === "" ) { if (pos >= len) break; badLine = line; break; }
    const code = Number(trimmed);
    if (!Number.isInteger(code)) { badLine = line; break; }
    const value = nextLine();
    if (value === null) { truncatedPair = true; break; }
    if (code === 999 && n === 0) { comments.push(value); continue; }
    codes[n] = code;
    vals[n] = value;
    n++;
    if (code === 0 && value.trim() === "EOF") { sawEof = true; break; }
  }
  return { codes, vals, n, badLine, truncatedPair, sawEof, comments };
}

/** The indexes of every code-0 pair: record k spans starts[k] up to starts[k + 1] (or n). */
export function recordStarts(t: Tokens): number[] {
  const out: number[] = [];
  for (let i = 0; i < t.n; i++) if (t.codes[i] === 0) out.push(i);
  return out;
}

/** One record: its type and its group pairs, read by code without copying them. */
export class Rec {
  constructor(private t: Tokens, readonly start: number, readonly end: number) {}
  get type(): string { return this.t.vals[this.start].trim().toUpperCase(); }
  /** The first value of a group code, after the type pair. */
  get(code: number): string | undefined {
    const { codes, vals } = this.t;
    for (let i = this.start + 1; i < this.end; i++) if (codes[i] === code) return vals[i];
    return undefined;
  }
  num(code: number): number | undefined {
    const v = this.get(code);
    if (v === undefined) return undefined;
    const x = Number(v);
    return Number.isFinite(x) ? x : undefined;
  }
  all(code: number): string[] {
    const { codes, vals } = this.t;
    const out: string[] = [];
    for (let i = this.start + 1; i < this.end; i++) if (codes[i] === code) out.push(vals[i]);
    return out;
  }
  get handle(): string | undefined { return this.get(5)?.trim() || undefined; }
  get layer(): string { return (this.get(8) ?? "0").trim() || "0"; }
  get length(): number { return this.end - this.start; }
  code(i: number): number { return this.t.codes[this.start + i]; }
  val(i: number): string { return this.t.vals[this.start + i]; }
}
