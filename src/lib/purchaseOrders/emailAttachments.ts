// Extra files sent with a purchase order email, beside the order PDF. Pure; shared by the email form and the route.
import { ALLOWED_ATTACHMENT_EXT, fileExtension } from "@/lib/salesOrders/attachments";

export const PO_EMAIL_MAX_FILES = 5;
/** The files travel inside the request, and a server request is capped near 4.5 MB, so the extras stay under 4 MB together. */
export const PO_EMAIL_MAX_BYTES = 4 * 1024 * 1024;
export const PO_EMAIL_ACCEPT = ALLOWED_ATTACHMENT_EXT.map((e) => `.${e}`).join(",");

export const fmtFileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** A safe file name for the email: no path, no control or odd characters, the extension kept. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const out = base.replace(/[^A-Za-z0-9._ ()-]+/g, "-").replace(/^[.\s-]+/, "").slice(-120);
  return out || "file";
}

/** Why these files can't go, or null. */
export function extraFilesProblem(files: { name: string; size: number }[]): string | null {
  if (files.length > PO_EMAIL_MAX_FILES) return `Attach at most ${PO_EMAIL_MAX_FILES} files.`;
  for (const f of files) {
    if (f.size <= 0) return `${f.name} is empty.`;
    if (!(ALLOWED_ATTACHMENT_EXT as readonly string[]).includes(fileExtension(f.name))) return `${f.name}: this file type isn't accepted.`;
  }
  const total = files.reduce((s, f) => s + f.size, 0);
  if (total > PO_EMAIL_MAX_BYTES) return `The attached files come to ${fmtFileSize(total)}; keep them under ${fmtFileSize(PO_EMAIL_MAX_BYTES)} together.`;
  return null;
}
