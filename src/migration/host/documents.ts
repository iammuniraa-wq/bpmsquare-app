import "server-only";
import mammoth from "mammoth";
import { OfficeFileError, safeDocx } from "./office";
import type { RequirementsInput } from "../api/deps";

// A requirements document, read for the AI. A PDF is handed over whole (the model reads its pages); a Word file becomes text.

export const MAX_DOC_BYTES = 25 * 1024 * 1024;
const MAX_TEXT = 400_000;

export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentError";
  }
}

export async function readRequirements(name: string, bytes: Uint8Array): Promise<RequirementsInput> {
  if (bytes.length > MAX_DOC_BYTES) throw new DocumentError("The document is larger than 25 MB.");
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new DocumentError("That is not a real PDF file.");
    const pages = (Buffer.from(bytes).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length || null;
    return { kind: "pdf", base64: Buffer.from(bytes).toString("base64"), pages };
  }
  if (lower.endsWith(".docx")) {
    let html: string;
    try {
      ({ value: html } = await mammoth.convertToHtml({ buffer: safeDocx(Buffer.from(bytes)) }, { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })) }));
    } catch (e) {
      if (e instanceof OfficeFileError) throw new DocumentError(e.message);
      throw new DocumentError("The Word file could not be read.");
    }
    const text = html.replace(/<\/(p|tr|h[1-6]|li)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (!text) throw new DocumentError("The document is empty.");
    if (text.length > MAX_TEXT) throw new DocumentError("The document is too long to read in one go. Save the finance sections as a separate file.");
    return { kind: "text", text };
  }
  throw new DocumentError("Drop a PDF or Word (.docx) file.");
}
