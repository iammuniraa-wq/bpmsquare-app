// Opening a .zip of tender documents, in the browser or on the server, with no package: the central directory is read by hand and each
// deflated entry goes through the platform's own DecompressionStream("deflate-raw"). Tender packages often arrive as one zip with Arabic
// file names, so a name is decoded as UTF-8 (flagged or not) before falling back to Latin-1.
//
// A zip is a third party's file: every size is capped while it is inflated (not trusted from the header), folders, Mac resource forks,
// hidden files, encrypted entries and ZIP64 archives are skipped with a reason, and nothing here ever throws for a bad entry.

export type ZipEntry = { name: string; bytes: Uint8Array };
export type ZipSkip = { name: string; reason: string };
export type ZipResult = { ok: true; files: ZipEntry[]; skipped: ZipSkip[] } | { ok: false; error: string };

export const ZIP_LIMITS = { maxEntries: 60, maxEntryBytes: 30 * 1024 * 1024, maxTotalBytes: 60 * 1024 * 1024 } as const;

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function decodeName(raw: Uint8Array, utf8Flag: boolean): string {
  if (!utf8Flag) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch { return new TextDecoder("latin1").decode(raw); }
  }
  return new TextDecoder("utf-8").decode(raw);
}

/** The last path segment, without control characters. */
export function baseName(path: string): string {
  const last = path.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
  return last.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

async function inflateRaw(data: Uint8Array, cap: number): Promise<Uint8Array | null> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

export async function readZip(bytes: Uint8Array): Promise<ZipResult> {
  if (!isZip(bytes)) return { ok: false, error: "This is not a zip file." };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) return { ok: false, error: "The zip file is damaged (its index is missing)." };
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) return { ok: false, error: "This zip is too large to open here (ZIP64). Send the files themselves." };

  const files: ZipEntry[] = [];
  const skipped: ZipSkip[] = [];
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CENTRAL) return { ok: false, error: "The zip file is damaged (its index cannot be read)." };
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localAt = view.getUint32(p + 42, true);
    const path = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    p += 46 + nameLen + extraLen + commentLen;

    const name = baseName(path);
    if (path.endsWith("/") || !name) continue;
    if (/(^|\/)__MACOSX\//.test(path) || name.startsWith(".")) continue;
    if (files.length >= ZIP_LIMITS.maxEntries) { skipped.push({ name, reason: `Only the first ${ZIP_LIMITS.maxEntries} files of a zip are opened.` }); continue; }
    if (flags & 0x1) { skipped.push({ name, reason: "The file is password protected." }); continue; }
    if (method !== 0 && method !== 8) { skipped.push({ name, reason: "The file is packed in a way that cannot be opened here." }); continue; }
    if (size > ZIP_LIMITS.maxEntryBytes) { skipped.push({ name, reason: "The file is too large." }); continue; }
    if (localAt + 30 > bytes.length || view.getUint32(localAt, true) !== LOCAL) { skipped.push({ name, reason: "The file is damaged inside the zip." }); continue; }
    const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    const data = bytes.subarray(start, start + compSize);
    const room = Math.min(ZIP_LIMITS.maxEntryBytes, ZIP_LIMITS.maxTotalBytes - total);
    let out: Uint8Array | null;
    try { out = method === 0 ? (data.byteLength <= room ? data.slice() : null) : await inflateRaw(data, room); } catch { skipped.push({ name, reason: "The file is damaged inside the zip." }); continue; }
    if (!out) { skipped.push({ name, reason: total >= ZIP_LIMITS.maxTotalBytes ? "The zip holds more than can be opened at once." : "The file is too large." }); continue; }
    total += out.byteLength;
    files.push({ name, bytes: out });
  }
  return { ok: true, files, skipped };
}
