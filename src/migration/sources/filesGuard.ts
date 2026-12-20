// What a file may be before anything opens it. The numbers live here and nowhere else.
import { inflateRawSync } from "node:zlib";

export const FILE_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxRows: 200_000,
  // A full D365 export is wide: CustomersV3 has about 313 columns and released products more, so 300 refused real files.
  maxColumns: 1_000,
  /** Excel: entries in the zip, everything it expands to, and a single part of it. */
  maxZipEntries: 2_000,
  maxExpandedBytes: 120 * 1024 * 1024,
  maxPartBytes: 80 * 1024 * 1024,
} as const;

/** Meant to be shown to the person who uploaded the file. */
export class FileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileError";
  }
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

export function checkSize(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new FileError("The file is empty.");
  if (bytes.length > FILE_LIMITS.maxBytes) throw new FileError(`The file is ${(bytes.length / 1048576).toFixed(1)} MB. The most is ${mb(FILE_LIMITS.maxBytes)}. Split it and upload the parts.`);
}

const damaged = () => new FileError("The Excel file could not be opened. It may be damaged or protected with a password.");
const tooBig = () => new FileError("The Excel file expands to far more than its size and was not opened. Save it again as .xlsx, or upload a CSV file.");

/**
 * Walks the zip inside an .xlsx and really inflates every part under a cap (the sizes a file declares are not trusted), so a zip bomb is refused here
 * and not inside the spreadsheet reader. Nothing is kept: the reader gets the original bytes.
 */
export function guardXlsx(bytes: Uint8Array): void {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65_536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw damaged();
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new FileError("The Excel file is too large inside to open safely. Upload a CSV file instead.");
  if (count > FILE_LIMITS.maxZipEntries) throw new FileError("The Excel file has too many parts inside to open safely.");
  let at = cdOffset;
  let expanded = 0;
  let packed = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw damaged();
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const compSize = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (flags & 1) throw damaged();
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw damaged();
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (from + compSize > buf.length) throw damaged();
    packed += compSize;
    if (packed > buf.length) throw damaged();
    const raw = buf.subarray(from, from + compSize);
    const room = Math.min(FILE_LIMITS.maxPartBytes, FILE_LIMITS.maxExpandedBytes - expanded);
    let size: number;
    if (method === 0) size = raw.length;
    else if (method === 8) {
      try {
        size = inflateRawSync(raw, { maxOutputLength: room + 1 }).length;
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
        throw damaged();
      }
    } else throw damaged();
    expanded += size;
    if (size > FILE_LIMITS.maxPartBytes || expanded > FILE_LIMITS.maxExpandedBytes) throw tooBig();
  }
}
