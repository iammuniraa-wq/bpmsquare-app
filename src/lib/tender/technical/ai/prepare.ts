// One file's bytes -> what the model is shown, or why it is only listed / cannot be read. Never throws.
// PDFs go as document blocks (the model sees the pages). Word, Excel, CSV and text are turned into text here, so a quote can be checked
// against it, and sent as plain-text document blocks: a document block cannot be closed by anything written inside the file.

import type Anthropic from "@anthropic-ai/sdk";
import { cleanName, docxToText } from "@/lib/estimator/intakeFiles/convert";
import { countPdfPages, isEncryptedPdf, looksLikePdf } from "@/lib/estimator/intakeFiles/pdf";
import { safeXlsx } from "@/lib/files/officeGuard";
import { NOTE, READ_LIMITS } from "./limits";

export type DocKind = "pdf" | "docx" | "xlsx" | "text" | "drawing" | "legacy" | "archive" | "slides" | "unknown";

/** `text` is what a quote is checked against; null for a PDF. */
export type Part = { blocks: Anthropic.ContentBlockParam[]; text: string | null };

export type Prepared =
  | { outcome: "send"; parts: Part[]; pages: number | null; note: string | null }
  | { outcome: "listed" | "failed"; note: string; pages: number | null };

const EXTENSIONS: Record<DocKind, string[]> = {
  pdf: ["pdf"],
  docx: ["docx", "docm", "dotx"],
  xlsx: ["xlsx", "xlsm"],
  text: ["txt", "csv", "tsv", "md"],
  // Drawings and pictures are not measured or read as documents.
  drawing: ["dwg", "dxf", "dgn", "rvt", "rfa", "ifc", "nwd", "nwc", "skp", "stp", "step", "igs", "iges", "sldprt", "sldasm", "3dm", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "heic", "svg"],
  legacy: ["doc", "dot", "xls", "xlsb", "ppt", "msg", "rtf", "odt", "ods", "mpp"],
  archive: ["zip", "rar", "7z", "gz", "tar"],
  slides: ["pptx", "odp"],
  unknown: [],
};

export function docKind(name: string, mime: string | null | undefined): DocKind {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
  if (ext) {
    for (const kind of Object.keys(EXTENSIONS) as DocKind[]) if (EXTENSIONS[kind].includes(ext)) return kind;
    return "unknown";
  }
  const m = (mime ?? "").toLowerCase();
  if (m === "application/pdf") return "pdf";
  if (m === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (m === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (m.startsWith("image/")) return "drawing";
  if (m.startsWith("text/")) return "text";
  return "unknown";
}

/** What the row alone says, before anything is downloaded: a file that will only be listed, or null. */
export function listedWithoutReading(kind: DocKind, sizeBytes: number): string | null {
  if (kind === "drawing") return NOTE.drawing;
  if (kind === "legacy") return NOTE.legacy;
  if (kind === "archive") return NOTE.archive;
  if (kind === "slides") return NOTE.slides;
  if (kind === "unknown") return NOTE.unknown;
  if (kind === "pdf" && sizeBytes > READ_LIMITS.pdfBytes) return NOTE.tooBig;
  if ((kind === "docx" || kind === "xlsx") && sizeBytes > READ_LIMITS.officeBytes) return NOTE.tooBig;
  return null;
}

/** Cut long text into parts at a paragraph, line or word boundary. `readShare` is the share of the characters kept (1 = all). */
export function chunkText(text: string, size: number = READ_LIMITS.chunkChars, max: number = READ_LIMITS.maxChunks): { chunks: string[]; readShare: number } {
  const chunks: string[] = [];
  let at = 0;
  while (at < text.length && chunks.length < max) {
    let end = Math.min(text.length, at + size);
    if (end < text.length) {
      const window = text.slice(at, end);
      const cut = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" ")].find((i) => i > size / 2);
      if (cut !== undefined) end = at + cut + 1;
    }
    const chunk = text.slice(at, end);
    if (chunk.trim()) chunks.push(chunk);
    at = end;
  }
  return { chunks, readShare: text.length ? at / text.length : 1 };
}

export function partialNote(readShare: number): string {
  return `Read in part: only the first ${Math.max(1, Math.min(99, Math.floor(readShare * 100)))}% of the text. Open the file for the rest.`;
}

const cellText = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
    if (o.result !== undefined) return cellText(o.result);
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("").trim();
    return typeof o.text === "string" ? o.text.trim() : "";
  }
  return String(v).trim();
};

/** The workbook as rows of text. The estimator's reader stops silently at 5 sheets of 200 rows; a compliance matrix is longer, and a cut is reported. */
export async function workbookText(bytes: Uint8Array): Promise<{ text: string; truncated: boolean }> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(safeXlsx(bytes, "values") as unknown as ArrayBuffer);
  let truncated = wb.worksheets.length > READ_LIMITS.maxSheets;
  const budget = READ_LIMITS.chunkChars * READ_LIMITS.maxChunks;
  const parts: string[] = [];
  let length = 0;
  for (const ws of wb.worksheets.slice(0, READ_LIMITS.maxSheets)) {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= READ_LIMITS.maxRowsPerSheet || length > budget) { truncated = true; return; }
      if (row.cellCount > READ_LIMITS.maxColumns) truncated = true;
      const cells: string[] = [];
      for (let c = 1; c <= Math.min(row.cellCount, READ_LIMITS.maxColumns); c++) cells.push(cellText(row.getCell(c).value));
      while (cells.length && cells[cells.length - 1] === "") cells.pop();
      if (!cells.length) return;
      const line = cells.join(" | ");
      length += line.length;
      rows.push(line);
    });
    if (rows.length) parts.push(`Sheet "${ws.name}":\n${rows.join("\n")}`);
  }
  return { text: parts.join("\n\n"), truncated };
}

/** CSV and text bytes as a string, or null when the bytes are not text. */
export function decodeText(bytes: Uint8Array): string | null {
  const utf16 = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
  const encoding = utf16 ? (bytes[0] === 0xff ? "utf-16le" : "utf-16be") : "utf-8";
  const text = new TextDecoder(encoding).decode(bytes);
  return text.includes("\u0000") ? null : text;
}

const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b;

function textParts(title: string, text: string, alreadyCut: boolean): Prepared {
  const { chunks, readShare } = chunkText(text);
  if (!chunks.length) return { outcome: "listed", note: NOTE.noText, pages: null };
  const parts: Part[] = chunks.map((chunk) => ({
    text: chunk,
    blocks: [{ type: "document", source: { type: "text", media_type: "text/plain", data: chunk }, title }],
  }));
  const note = readShare < 1 ? partialNote(readShare) : alreadyCut ? "Read in part: some sheets, rows or columns were left out. Open the file for the rest." : null;
  return { outcome: "send", parts, pages: null, note };
}

export async function prepareFile(name: string, kind: DocKind, bytes: Uint8Array): Promise<Prepared> {
  const failed = (note: string, pages: number | null = null): Prepared => ({ outcome: "failed", note, pages });
  const listed = (note: string, pages: number | null = null): Prepared => ({ outcome: "listed", note, pages });
  const early = listedWithoutReading(kind, bytes.byteLength);
  if (early) return listed(early);
  if (bytes.byteLength === 0) return failed(NOTE.empty);
  const title = cleanName(name);
  try {
    if (kind === "pdf") {
      if (!looksLikePdf(bytes)) return failed(NOTE.notPdf);
      if (isEncryptedPdf(bytes)) return failed(NOTE.password);
      const pages = countPdfPages(bytes);
      if (pages > READ_LIMITS.pdfPages) return listed(NOTE.tooBig, pages);
      if (pages === 0 && bytes.byteLength > READ_LIMITS.pdfBytesUnknownPages) return listed(NOTE.tooBig);
      const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
      return { outcome: "send", pages: pages || null, note: null, parts: [{ text: null, blocks: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data }, title }] }] };
    }
    if (kind === "docx") {
      // A password-protected Word file is not a zip.
      if (!isZip(bytes)) return failed(NOTE.damaged);
      return textParts(title, await docxToText(bytes), false);
    }
    if (kind === "xlsx") {
      if (!isZip(bytes)) return failed(NOTE.damaged);
      const { text, truncated } = await workbookText(bytes);
      return textParts(title, text, truncated);
    }
    const text = decodeText(bytes);
    return text === null ? failed(NOTE.notText) : textParts(title, text.trim(), false);
  } catch {
    return failed(NOTE.damaged);
  }
}
