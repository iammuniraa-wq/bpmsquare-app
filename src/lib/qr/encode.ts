// Dependency-free QR Code (ISO/IEC 18004) encoder, byte mode only.
// Coordinates: modules[row][col]; internally x = col, y = row.

export type EccLevel = "L" | "M" | "Q" | "H";

export interface QrOptions {
  ecc?: EccLevel;
  minVersion?: number;
  /** Force a mask (0–7); by default the lowest-penalty mask is chosen. */
  mask?: number;
}

export interface QrMatrix {
  size: number;
  version: number;
  ecc: EccLevel;
  mask: number;
  modules: boolean[][];
}

const ECC_INDEX: Record<EccLevel, number> = { L: 0, M: 1, Q: 2, H: 3 };
// The 2-bit format-info code is not the ordinal: L=01, M=00, Q=11, H=10.
const ECC_FORMAT_BITS: Record<EccLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

// ISO/IEC 18004 Table 9, indexed [ecc][version] (index 0 unused).
const ECC_CODEWORDS_PER_BLOCK: number[][] = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_ERROR_CORRECTION_BLOCKS: number[][] = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

/** Bits available for data + ECC after all function patterns (incl. format/version info). */
function numRawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

export interface BlockLayout {
  totalCodewords: number;
  dataCodewords: number;
  eccPerBlock: number;
  numBlocks: number;
  /** Blocks carrying `shortDataLen` data codewords; the rest carry one more. */
  shortBlocks: number;
  shortDataLen: number;
}

export function blockLayout(version: number, ecc: EccLevel): BlockLayout {
  const e = ECC_INDEX[ecc];
  const totalCodewords = Math.floor(numRawDataModules(version) / 8);
  const eccPerBlock = ECC_CODEWORDS_PER_BLOCK[e][version];
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[e][version];
  return {
    totalCodewords,
    dataCodewords: totalCodewords - eccPerBlock * numBlocks,
    eccPerBlock,
    numBlocks,
    shortBlocks: numBlocks - (totalCodewords % numBlocks),
    shortDataLen: Math.floor(totalCodewords / numBlocks) - eccPerBlock,
  };
}

export function alignmentPositions(ver: number): number[] {
  if (ver === 1) return [];
  const numAlign = Math.floor(ver / 7) + 2;
  const size = ver * 4 + 17;
  const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
  const result: number[] = [];
  for (let i = 0, pos = size - 7; i < numAlign - 1; i++, pos -= step) result.unshift(pos);
  result.unshift(6);
  return result;
}

// ---- GF(256), primitive polynomial x^8+x^4+x^3+x^2+1 (0x11D) ----

export function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number): number[] {
  const result: number[] = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result: number[] = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ (result.shift() as number);
    result.push(0);
    divisor.forEach((coef, i) => (result[i] ^= gfMul(coef, factor)));
  }
  return result;
}

// ---- BCH codes for format and version info ----

export function formatBits(ecc: EccLevel, mask: number): number {
  const data = (ECC_FORMAT_BITS[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

export function versionBits(ver: number): number {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}

// ---- Data encoding ----

function toBytes(text: string | Uint8Array): Uint8Array {
  return typeof text === "string" ? new TextEncoder().encode(text) : text;
}

function charCountBits(ver: number): number {
  return ver <= 9 ? 8 : 16;
}

function buildDataCodewords(bytes: Uint8Array, ver: number, capacity: number): number[] {
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, charCountBits(ver));
  for (const b of bytes) push(b, 8);
  const capBits = capacity * 8;
  push(0, Math.min(4, capBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function addEccAndInterleave(data: number[], ver: number, ecc: EccLevel): number[] {
  const L = blockLayout(ver, ecc);
  const divisor = rsDivisor(L.eccPerBlock);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < L.numBlocks; i++) {
    const dat = data.slice(k, k + L.shortDataLen + (i < L.shortBlocks ? 0 : 1));
    k += dat.length;
    const eccBytes = rsRemainder(dat, divisor);
    // Pad short blocks so every block has the same length for column-wise interleaving.
    if (i < L.shortBlocks) dat.push(0);
    blocks.push(dat.concat(eccBytes));
  }
  const result: number[] = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => {
      if (i !== L.shortDataLen || j >= L.shortBlocks) result.push(block[i]);
    });
  }
  return result;
}

// ---- Matrix construction ----

class Builder {
  readonly size: number;
  readonly modules: boolean[][];
  readonly isFunction: boolean[][];

  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.isFunction = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }

  private set(x: number, y: number, dark: boolean) {
    this.modules[y][x] = dark;
    this.isFunction[y][x] = true;
  }

  drawFunctionPatterns() {
    const s = this.size;
    for (let i = 0; i < s; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    this.drawFinder(3, 3);
    this.drawFinder(s - 4, 3);
    this.drawFinder(3, s - 4);
    const pos = alignmentPositions(this.version);
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            this.set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    // Reserve format areas now; real bits are written once the mask is known.
    this.drawFormat(0);
    this.drawVersion();
  }

  private drawFinder(cx: number, cy: number) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= this.size || y < 0 || y >= this.size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        this.set(x, y, dist !== 2 && dist !== 4);
      }
    }
  }

  drawFormat(bits: number) {
    const s = this.size;
    const bit = (i: number) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.set(s - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, s - 15 + i, bit(i));
    this.set(8, s - 8, true);
  }

  private drawVersion() {
    if (this.version < 7) return;
    const bits = versionBits(this.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.set(a, b, dark);
      this.set(b, a, dark);
    }
  }

  drawCodewords(data: number[]) {
    const s = this.size;
    let i = 0;
    for (let right = s - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < s; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? s - 1 - vert : vert;
          if (!this.isFunction[y][x] && i < data.length * 8) {
            this.modules[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  applyMask(mask: number) {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (!this.isFunction[y][x] && maskBit(mask, x, y)) this.modules[y][x] = !this.modules[y][x];
      }
    }
  }
}

export function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: throw new Error(`Invalid QR mask ${mask}`);
  }
}

// ---- Penalty (ISO/IEC 18004 §7.8.3) ----

const FINDER_A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
const FINDER_B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];

function linePenalty(line: boolean[]): number {
  let p = 0;
  let run = 1;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[i - 1]) run++;
    else {
      if (run >= 5) p += 3 + (run - 5);
      run = 1;
    }
  }
  // Light quiet zone outside the symbol counts as part of the 4-light margin.
  const padded = [0, 0, 0, 0, ...line.map((d) => (d ? 1 : 0)), 0, 0, 0, 0];
  for (let i = 0; i + 11 <= padded.length; i++) {
    let a = true;
    let b = true;
    for (let k = 0; k < 11 && (a || b); k++) {
      if (padded[i + k] !== FINDER_A[k]) a = false;
      if (padded[i + k] !== FINDER_B[k]) b = false;
    }
    if (a) p += 40;
    if (b) p += 40;
  }
  return p;
}

export function penaltyScore(m: boolean[][]): number {
  const s = m.length;
  let p = 0;
  let dark = 0;
  for (let y = 0; y < s; y++) {
    p += linePenalty(m[y]);
    p += linePenalty(m.map((row) => row[y]));
    for (let x = 0; x < s; x++) {
      if (m[y][x]) dark++;
      if (x < s - 1 && y < s - 1) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
      }
    }
  }
  const total = s * s;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  return p + k * 10;
}

// ---- Public API ----

export function encodeQr(text: string | Uint8Array, opts: QrOptions = {}): QrMatrix {
  const ecc: EccLevel = opts.ecc ?? "M";
  if (!(ecc in ECC_INDEX)) throw new Error(`Invalid QR error-correction level ${String(ecc)}`);
  const minVersion = Math.max(1, Math.min(40, Math.floor(opts.minVersion ?? 1)));
  const bytes = toBytes(text);

  let version = 0;
  let capacity = 0;
  for (let v = minVersion; v <= 40; v++) {
    capacity = blockLayout(v, ecc).dataCodewords;
    const needBits = 4 + charCountBits(v) + bytes.length * 8;
    if (bytes.length < 1 << charCountBits(v) && needBits <= capacity * 8) {
      version = v;
      break;
    }
  }
  if (!version) {
    throw new Error(
      `QR data too long: ${bytes.length} bytes do not fit version 40 at ECC ${ecc} ` +
        `(max ${Math.floor((blockLayout(40, ecc).dataCodewords * 8 - 20) / 8)} bytes)`,
    );
  }

  const codewords = addEccAndInterleave(buildDataCodewords(bytes, version, capacity), version, ecc);
  const qr = new Builder(version);
  qr.drawFunctionPatterns();
  qr.drawCodewords(codewords);

  let mask = opts.mask ?? -1;
  if (mask !== -1 && (!Number.isInteger(mask) || mask < 0 || mask > 7)) {
    throw new Error(`Invalid QR mask ${mask}`);
  }
  if (mask === -1) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) {
      qr.applyMask(m);
      qr.drawFormat(formatBits(ecc, m));
      const score = penaltyScore(qr.modules);
      if (score < best) {
        best = score;
        mask = m;
      }
      qr.applyMask(m);
    }
  }
  qr.applyMask(mask);
  qr.drawFormat(formatBits(ecc, mask));

  return { size: qr.size, version, ecc, mask, modules: qr.modules };
}
