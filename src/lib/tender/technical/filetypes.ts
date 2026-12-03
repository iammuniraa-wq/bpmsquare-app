import { ATTACHMENT_MIME, extOfName, sniffAttachment } from "@/lib/inbox/rules";

// Which files a bid takes, and what a file really is. PURE. The extension decides what is claimed, the bytes decide whether it is true:
// a file whose content does not match its name is refused. No archives, no web pages, no SVG.

/** Office formats nothing here reads: kept and listed, and only ever served as a download. */
const LISTED_OFFICE = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  doc: "application/msword",
} as const;

const MIME: Record<string, string> = { ...ATTACHMENT_MIME, ...LISTED_OFFICE };
export const BID_FILE_EXTS = Object.keys(MIME);

const INLINE = new Set(["pdf", "png", "jpg"]);
export const servedInline = (ext: string) => INLINE.has(ext);

/** The allowed extension of a name ("jpeg" reads as "jpg"), or null. */
export function bidExtOf(name: string): string | null {
  const raw = extOfName(name);
  const ext = raw === "jpeg" ? "jpg" : raw;
  return Object.prototype.hasOwnProperty.call(MIME, ext) ? ext : null;
}

/** Why a file is kept without being read, or null when the AI reader may try it. */
export function listedNote(ext: string): string | null {
  if (ext === "dwg" || ext === "dxf") return "Drawing: listed, not read";
  if (ext === "png" || ext === "jpg") return "Picture: listed, not read";
  if (Object.prototype.hasOwnProperty.call(LISTED_OFFICE, ext)) return "This format is listed, not read";
  return null;
}

const contains = (buf: Uint8Array, needle: string) => Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).includes(needle, 0, "latin1");
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** The MIME type to store when the bytes are what `ext` says, else null. */
export function checkedMime(buf: Uint8Array, ext: string): string | null {
  if (buf.length === 0) return null;
  if (ext === "xls" || ext === "doc") return OLE.every((b, i) => buf[i] === b) ? MIME[ext] : null;
  if (ext === "pptx") return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && contains(buf, "ppt/presentation.xml") ? MIME.pptx : null;
  const sniffed = sniffAttachment(buf, `file.${ext}`);
  return sniffed.ok && sniffed.ext === ext ? sniffed.mime : null;
}
