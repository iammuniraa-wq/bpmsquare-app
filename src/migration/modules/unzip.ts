import { inflateRawSync } from "node:zlib";

// A zip of exports, opened with limits: a small file must not become a gigabyte in the server's memory.

export const ZIP_LIMITS = { entries: 60, entryBytes: 25 * 1024 * 1024, totalBytes: 120 * 1024 * 1024 } as const;
export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}
export type ZipEntry = { name: string; data: Uint8Array };

export function unzip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 0xffff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ZipError("That is not a zip file.");
  const count = view.getUint16(end + 10, true);
  if (count > ZIP_LIMITS.entries) throw new ZipError(`The zip holds more than ${ZIP_LIMITS.entries} files.`);
  let at = view.getUint32(end + 16, true);
  const text = new TextDecoder();
  const out: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new ZipError("The zip is damaged.");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || name.startsWith("__MACOSX/") || /(^|\/)(\.|~\$)/.test(name)) continue;
    if (flags & 1) throw new ZipError(`${name}: the zip is password protected.`);
    if (size > ZIP_LIMITS.entryBytes) throw new ZipError(`${name} is larger than 25 MB.`);
    total += size;
    if (total > ZIP_LIMITS.totalBytes) throw new ZipError("The zip holds more than 120 MB.");
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw new ZipError(`${name}: the zip entry is damaged.`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = bytes.subarray(start, start + packedSize);
    if (method !== 0 && method !== 8) throw new ZipError(`${name}: this kind of zip is not supported.`);
    let data: Uint8Array;
    try {
      data = method === 0 ? packed.slice() : new Uint8Array(inflateRawSync(packed, { maxOutputLength: size + 1 }));
    } catch {
      throw new ZipError(`${name}: the zip entry could not be opened.`);
    }
    if (data.length !== size) throw new ZipError(`${name}: the zip entry is damaged.`);
    out.push({ name, data });
  }
  return out;
}
