import { describe, it, expect } from "vitest";
import { alignmentPositions, blockLayout, encodeQr, formatBits, versionBits, type EccLevel, type QrMatrix } from "./encode";
import { qrSvg } from "./svg";

// ---- An independent, minimal decoder (deliberately not reusing encoder internals) ----

const EXP: number[] = [];
const LOG: number[] = new Array(256).fill(0);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** Remainder of a GF(2) polynomial division; zero means `value` is a valid BCH codeword. */
function gf2Mod(value: number, gen: number): number {
  const genDeg = 31 - Math.clz32(gen);
  for (let d = 31 - Math.clz32(value); d >= genDeg; d--) if ((value >>> d) & 1) value ^= gen << (d - genDeg);
  return value;
}

const FORMAT_ECC: Record<number, EccLevel> = { 1: "L", 0: "M", 3: "Q", 2: "H" };

function readFormat(m: boolean[][], copy: 1 | 2): number {
  const s = m.length;
  const cells: [number, number][] = []; // [row, col] for bit 0..14
  if (copy === 1) {
    for (let i = 0; i <= 5; i++) cells.push([i, 8]);
    cells.push([7, 8], [8, 8], [8, 7]);
    for (let i = 9; i < 15; i++) cells.push([8, 14 - i]);
  } else {
    for (let i = 0; i < 8; i++) cells.push([8, s - 1 - i]);
    for (let i = 8; i < 15; i++) cells.push([s - 15 + i, 8]);
  }
  return cells.reduce((acc, [r, c], i) => acc | ((m[r][c] ? 1 : 0) << i), 0);
}

function readVersion(m: boolean[][], copy: 1 | 2): number {
  const s = m.length;
  let v = 0;
  for (let i = 0; i < 18; i++) {
    const a = s - 11 + (i % 3);
    const b = Math.floor(i / 3);
    const dark = copy === 1 ? m[b][a] : m[a][b];
    v |= (dark ? 1 : 0) << i;
  }
  return v;
}

function functionMap(version: number): boolean[][] {
  const s = version * 4 + 17;
  const pos = alignmentPositions(version);
  const fn = Array.from({ length: s }, () => new Array<boolean>(s).fill(false));
  for (let r = 0; r < s; r++) {
    for (let c = 0; c < s; c++) {
      let f = (r < 9 && c < 9) || (r < 9 && c >= s - 8) || (r >= s - 8 && c < 9) || r === 6 || c === 6;
      if (version >= 7) f ||= (r < 6 && c >= s - 11 && c < s - 8) || (c < 6 && r >= s - 11 && r < s - 8);
      for (const pr of pos)
        for (const pc of pos) {
          const corner = (pr === 6 && pc === 6) || (pr === 6 && pc === s - 7) || (pr === s - 7 && pc === 6);
          if (!corner && Math.abs(r - pr) <= 2 && Math.abs(c - pc) <= 2) f = true;
        }
      fn[r][c] = f;
    }
  }
  return fn;
}

const MASKS: ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

function decode(qr: QrMatrix): Uint8Array {
  const { modules: m, size: s, version } = qr;
  expect(s).toBe(17 + 4 * version);

  const f1 = readFormat(m, 1);
  expect(readFormat(m, 2)).toBe(f1);
  const fmt = f1 ^ 0x5412;
  expect(gf2Mod(fmt, 0x537)).toBe(0);
  expect(FORMAT_ECC[fmt >>> 13]).toBe(qr.ecc);
  const mask = (fmt >>> 10) & 7;
  expect(mask).toBe(qr.mask);

  if (version >= 7) {
    const v1 = readVersion(m, 1);
    expect(readVersion(m, 2)).toBe(v1);
    expect(gf2Mod(v1, 0x1f25)).toBe(0);
    expect(v1 >>> 12).toBe(version);
  }

  const fn = functionMap(version);
  const bits: number[] = [];
  let upward = true;
  for (let right = s - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < s; k++) {
      const r = upward ? s - 1 - k : k;
      for (const c of [right, right - 1]) if (!fn[r][c]) bits.push((m[r][c] !== MASKS[mask](r, c)) ? 1 : 0);
    }
    upward = !upward;
  }

  const L = blockLayout(version, qr.ecc);
  expect(Math.floor(bits.length / 8)).toBe(L.totalCodewords);
  // ISO remainder bits per version.
  expect(bits.length % 8).toBe([-1, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 3, 0, 0, 0, 0, 0, 0][version]);
  const cw: number[] = [];
  for (let i = 0; i < L.totalCodewords * 8; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  const dataLen = (j: number) => L.shortDataLen + (j < L.shortBlocks ? 0 : 1);
  const blocks: number[][] = Array.from({ length: L.numBlocks }, () => []);
  let k = 0;
  for (let i = 0; i <= L.shortDataLen; i++)
    for (let j = 0; j < L.numBlocks; j++) if (i < dataLen(j)) blocks[j].push(cw[k++]);
  for (let i = 0; i < L.eccPerBlock; i++) for (let j = 0; j < L.numBlocks; j++) blocks[j].push(cw[k++]);
  expect(k).toBe(L.totalCodewords);

  const data: number[] = [];
  blocks.forEach((block, j) => {
    for (let e = 0; e < L.eccPerBlock; e++) {
      let syn = 0;
      for (const c of block) syn = mul(syn, EXP[e]) ^ c;
      expect(syn).toBe(0);
    }
    data.push(...block.slice(0, dataLen(j)));
  });

  const stream = data.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >>> i) & 1));
  let p = 0;
  const take = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | stream[p++];
    return v;
  };
  expect(take(4)).toBe(0b0100);
  const count = take(version <= 9 ? 8 : 16);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = take(8);
  const term = Math.min(4, stream.length - p);
  expect(take(term)).toBe(0);
  while (p % 8) expect(take(1)).toBe(0);
  for (let pad = 0xec; p < stream.length; pad ^= 0xec ^ 0x11) expect(take(8)).toBe(pad);
  return out;
}

const roundTrip = (text: string, opts?: Parameters<typeof encodeQr>[1]) => {
  const qr = encodeQr(text, opts);
  expect(new TextDecoder().decode(decode(qr))).toBe(text);
  return qr;
};

const base64Of = (n: number) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let s = "";
  for (let i = 0; i < n - 2; i++) s += A[(i * 37 + 11) % 64];
  return s + "==";
};

// ---- Tests ----

describe("QR tables against ISO/IEC 18004", () => {
  it("data codeword capacity matches known values", () => {
    expect((["L", "M", "Q", "H"] as const).map((e) => blockLayout(1, e).dataCodewords)).toEqual([19, 16, 13, 9]);
    expect((["L", "M", "Q", "H"] as const).map((e) => blockLayout(40, e).dataCodewords)).toEqual([2956, 2334, 1666, 1276]);
    expect(blockLayout(10, "M").dataCodewords).toBe(216);
    expect(blockLayout(21, "M").dataCodewords).toBe(714);
  });

  it("block structure matches known rows", () => {
    const shape = (v: number, e: EccLevel) => {
      const L = blockLayout(v, e);
      return [L.shortBlocks, L.shortDataLen, L.numBlocks - L.shortBlocks, L.eccPerBlock];
    };
    expect(shape(5, "Q")).toEqual([2, 15, 2, 18]);
    expect(shape(22, "M")).toEqual([17, 46, 0, 28]);
    expect(shape(40, "L")).toEqual([19, 118, 6, 30]);
    expect(shape(40, "H")).toEqual([20, 15, 61, 30]);
  });

  it("alignment pattern centres match known rows", () => {
    expect(alignmentPositions(1)).toEqual([]);
    expect(alignmentPositions(2)).toEqual([6, 18]);
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(14)).toEqual([6, 26, 46, 66]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
  });

  it("format and version BCH match known constants", () => {
    expect(formatBits("M", 0)).toBe(0x5412);
    expect(formatBits("L", 0)).toBe(0x77c4);
    expect(versionBits(7)).toBe(0x07c94);
  });
});

describe("encodeQr", () => {
  it("picks the smallest version for byte-mode capacity", () => {
    expect(encodeQr("HELLO WORLD").version).toBe(1);
    expect(encodeQr("x".repeat(14)).version).toBe(1);
    expect(encodeQr("x".repeat(15)).version).toBe(2);
    expect(encodeQr("x".repeat(17), { ecc: "L" }).version).toBe(1);
    expect(encodeQr("x".repeat(7), { ecc: "H" }).version).toBe(1);
    expect(encodeQr("x".repeat(8), { ecc: "H" }).version).toBe(2);
    expect(encodeQr("HELLO WORLD").ecc).toBe("M");
    expect(encodeQr("hi", { minVersion: 5 }).version).toBe(5);
  });

  it("encodes a 700-char base64 ZATCA payload at version 21 (ECC M)", () => {
    const qr = roundTrip(base64Of(700));
    expect(qr.version).toBe(21);
    expect(qr.size).toBe(101);
  });

  it("throws a clear error past version 40", () => {
    expect(encodeQr("a".repeat(2953), { ecc: "L" }).version).toBe(40);
    expect(() => encodeQr("a".repeat(2954), { ecc: "L" })).toThrow(/do not fit version 40/);
  });

  it("draws finders, separators, timing and the dark module", () => {
    for (const v of [1, 7, 21]) {
      const qr = encodeQr("x".repeat(blockLayout(v, "M").dataCodewords - 3), { ecc: "M" });
      expect(qr.version).toBe(v);
      const { modules: m, size: s } = qr;
      for (const [r0, c0] of [[0, 0], [0, s - 7], [s - 7, 0]]) {
        for (let r = 0; r < 7; r++)
          for (let c = 0; c < 7; c++) {
            const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
            expect(m[r0 + r][c0 + c]).toBe(d !== 2);
          }
      }
      for (let i = 0; i < 8; i++) {
        expect(m[7][i]).toBe(false);
        expect(m[i][7]).toBe(false);
        expect(m[7][s - 1 - i]).toBe(false);
        expect(m[s - 1 - i][7]).toBe(false);
      }
      for (let i = 8; i < s - 8; i++) {
        expect(m[6][i]).toBe(i % 2 === 0);
        expect(m[i][6]).toBe(i % 2 === 0);
      }
      expect(m[4 * v + 9][8]).toBe(true);
    }
  });

  it("data area size equals the raw module count", () => {
    for (let v = 1; v <= 40; v++) {
      const fn = functionMap(v);
      const free = fn.flat().filter((f) => !f).length;
      expect(Math.floor(free / 8)).toBe(blockLayout(v, "L").totalCodewords);
    }
  });

  it("round-trips through an independent decoder across versions and ECC levels", () => {
    for (const ecc of ["L", "M", "Q", "H"] as const) {
      for (const n of [1, 10, 40, 100, 160, 300, 500, 700, 1000]) {
        roundTrip(base64Of(n), { ecc });
      }
    }
    roundTrip("a".repeat(1273), { ecc: "H" });
    roundTrip("a".repeat(2953), { ecc: "L" });
  });

  it("round-trips every forced mask, and UTF-8 text", () => {
    for (let mask = 0; mask < 8; mask++) expect(roundTrip("ZATCA mask test", { mask }).mask).toBe(mask);
    roundTrip("شركة الاختبار — VAT 300000000000003");
  });

  it("accepts raw bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 254, 255]);
    expect(Array.from(decode(encodeQr(bytes)))).toEqual([0, 1, 2, 254, 255]);
  });
});

describe("qrSvg", () => {
  it("renders a compact accessible SVG", () => {
    const svg = qrSvg("HELLO WORLD", { label: `Invoice <1> & "x"`, size: 120 });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 29 29"/);
    expect(svg).toContain('width="120" height="120"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Invoice &#60;1&#62; &#38; &#34;x&#34;"');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toMatch(/<path d="M\d/);
  });

  it("honours margin", () => {
    expect(qrSvg("a", { margin: 0 })).toContain('viewBox="0 0 21 21"');
  });
});
