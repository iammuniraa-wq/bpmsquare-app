// A minimal DER writer and reader: just enough ASN.1 for a ZATCA CSR, a test certificate, and the few things read back
// out of a certificate (its signature for QR tag 9). No package in the project builds a CSR, so this replaces one.

export class DerError extends Error {}

const CLASS_CONTEXT = 0x80;
const CONSTRUCTED = 0x20;

export const TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  PRINTABLE_STRING: 0x13,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  SEQUENCE: 0x30,
  SET: 0x31,
} as const;

function encodeLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(value.length), value]);
}

export function seq(...items: Buffer[]): Buffer {
  return tlv(TAG.SEQUENCE, Buffer.concat(items));
}

/** DER SET OF: the members are sorted by their encoding (X.690 11.6), so the output is the same whatever the input order. */
export function set(...items: Buffer[]): Buffer {
  return tlv(TAG.SET, Buffer.concat([...items].sort(Buffer.compare)));
}

export function oid(dotted: string): Buffer {
  const parts = dotted.split(".").map((p) => {
    if (!/^\d+$/.test(p)) throw new DerError(`Bad OID ${dotted}`);
    return Number(p);
  });
  if (parts.length < 2 || parts[0] > 2) throw new DerError(`Bad OID ${dotted}`);
  const bytes: number[] = [parts[0] * 40 + parts[1]];
  for (const arc of parts.slice(2)) {
    const chunk: number[] = [arc & 0x7f];
    let v = Math.floor(arc / 128);
    while (v > 0) {
      chunk.unshift((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    bytes.push(...chunk);
  }
  return tlv(TAG.OID, Buffer.from(bytes));
}

export function decodeOid(value: Buffer): string {
  if (value.length === 0) throw new DerError("Empty OID");
  const first = value[0];
  const arcs = [first < 80 ? Math.floor(first / 40) : 2, first < 80 ? first % 40 : first - 80];
  let v = 0;
  for (let i = 1; i < value.length; i++) {
    v = v * 128 + (value[i] & 0x7f);
    if ((value[i] & 0x80) === 0) {
      arcs.push(v);
      v = 0;
    }
  }
  return arcs.join(".");
}

export function utf8(s: string): Buffer {
  return tlv(TAG.UTF8_STRING, Buffer.from(s, "utf8"));
}

const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/;

export function printable(s: string): Buffer {
  if (!PRINTABLE.test(s)) throw new DerError(`Not a PrintableString: ${s}`);
  return tlv(TAG.PRINTABLE_STRING, Buffer.from(s, "ascii"));
}

export function ia5(s: string): Buffer {
  if (!/^[\x00-\x7f]*$/.test(s)) throw new DerError(`Not an IA5String: ${s}`);
  return tlv(TAG.IA5_STRING, Buffer.from(s, "ascii"));
}

export function bitString(bytes: Buffer, unusedBits = 0): Buffer {
  return tlv(TAG.BIT_STRING, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

export function octetString(bytes: Buffer): Buffer {
  return tlv(TAG.OCTET_STRING, bytes);
}

export function nullValue(): Buffer {
  return Buffer.from([TAG.NULL, 0x00]);
}

export function boolean(v: boolean): Buffer {
  return tlv(TAG.BOOLEAN, Buffer.from([v ? 0xff : 0x00]));
}

/** A non-negative INTEGER from a number, a bigint, or the big-endian bytes of the magnitude. */
export function integer(v: number | bigint | Buffer): Buffer {
  let bytes: Buffer;
  if (Buffer.isBuffer(v)) bytes = v;
  else {
    const big = BigInt(v);
    if (big < BigInt(0)) throw new DerError("Negative INTEGER is not supported");
    let hex = big.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    bytes = Buffer.from(hex, "hex");
  }
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  bytes = bytes.subarray(start);
  if (bytes.length === 0) bytes = Buffer.from([0]);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return tlv(TAG.INTEGER, bytes);
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** UTCTime for years 1950-2049, GeneralizedTime after (RFC 5280 4.1.2.5). */
export function time(d: Date): Buffer {
  const y = d.getUTCFullYear();
  const rest = `${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
  if (y >= 1950 && y < 2050) return tlv(TAG.UTC_TIME, Buffer.from(`${pad2(y % 100)}${rest}`, "ascii"));
  return tlv(TAG.GENERALIZED_TIME, Buffer.from(`${y}${rest}`, "ascii"));
}

/** [n] EXPLICIT: a constructed context tag wrapping complete encodings. */
export function explicit(tagNumber: number, ...content: Buffer[]): Buffer {
  return tlv(CLASS_CONTEXT | CONSTRUCTED | tagNumber, Buffer.concat(content));
}

/** [n] IMPLICIT over a constructed type (SET OF / SEQUENCE OF): the members are given, the universal tag is replaced. */
export function implicitConstructed(tagNumber: number, members: Buffer[], sort = false): Buffer {
  const list = sort ? [...members].sort(Buffer.compare) : members;
  return tlv(CLASS_CONTEXT | CONSTRUCTED | tagNumber, Buffer.concat(list));
}

// ---- reader ----

export type Tlv = {
  tag: number;
  /** Offset of the first header byte in the buffer it was read from. */
  start: number;
  /** Offset of the first value byte. */
  valueStart: number;
  /** Offset just after the value. */
  end: number;
  value: Buffer;
  /** Header plus value: the complete encoding. */
  raw: Buffer;
};

export function readTlv(buf: Buffer, offset = 0): Tlv {
  if (offset + 2 > buf.length) throw new DerError("Truncated DER");
  const tag = buf[offset];
  if ((tag & 0x1f) === 0x1f) throw new DerError("High tag numbers are not supported");
  let len = buf[offset + 1];
  let p = offset + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new DerError("Unsupported DER length");
    if (p + n > buf.length) throw new DerError("Truncated DER");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p + i];
    p += n;
  }
  const end = p + len;
  if (end > buf.length) throw new DerError("Truncated DER");
  return { tag, start: offset, valueStart: p, end, value: buf.subarray(p, end), raw: buf.subarray(offset, end) };
}

/** The members of a constructed value, in order. */
export function children(value: Buffer): Tlv[] {
  const out: Tlv[] = [];
  let p = 0;
  while (p < value.length) {
    const t = readTlv(value, p);
    out.push(t);
    p = t.end;
  }
  return out;
}

/** Strips the leading "unused bits" byte of a BIT STRING value. */
export function bitStringBytes(t: Tlv): Buffer {
  if (t.tag !== TAG.BIT_STRING) throw new DerError("Not a BIT STRING");
  return t.value.subarray(1);
}

export function pemToDer(pem: string): Buffer {
  const body = pem.replace(/-----(BEGIN|END) [A-Z0-9 ]+-----/g, "").replace(/\s+/g, "");
  return Buffer.from(body, "base64");
}

export function derToPem(der: Buffer, label: string): string {
  const b64 = der.toString("base64");
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}
