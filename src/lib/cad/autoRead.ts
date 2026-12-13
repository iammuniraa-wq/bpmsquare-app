// The automatic read that follows a sheet upload (migration 0274). Pure: no server import, so the screen and the tests share it.
// The same file read by the same reader version is read once: the key below is that identity.

import { DXF_SHEET_READER_VERSION, SHEET_READER_VERSION } from "./sheetTypes";

export const AUTO_READ_STATUSES = ["reading", "read", "failed", "skipped"] as const;
export type AutoReadStatus = (typeof AUTO_READ_STATUSES)[number];

/** A "reading" row older than this is a read that never finished (the function ended); it is shown as failed and may be started again. */
export const AUTO_READ_STALE_MS = 5 * 60 * 1000;

export type AutoReadKind = "pdf" | "dxf";

/** Identity of one read: kind, reader version and the file's SHA-256. Null when the file has no fingerprint (it cannot be told apart, so it is not read). */
export function autoReadKey(kind: AutoReadKind, sha256: string | null | undefined): string | null {
  if (!sha256 || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
  const version = kind === "dxf" ? DXF_SHEET_READER_VERSION : SHEET_READER_VERSION;
  return `${kind}:${version}:${sha256.toLowerCase()}`;
}

export type StoredAutoRead = { read_key: string; status: AutoReadStatus; updated_at: string };

/** Whether to start a read: not when this exact file and reader were already read, skipped or failed (a person reads again by hand), nor while one is running. */
export function shouldAutoRead(existing: StoredAutoRead | null, key: string, now: number): boolean {
  if (!existing) return true;
  if (existing.read_key !== key) return true;
  if (existing.status === "reading") return now - new Date(existing.updated_at).getTime() > AUTO_READ_STALE_MS;
  return false;
}

export type AutoReadView = {
  status: AutoReadStatus;
  /** Lines of the proposed bill of materials, when read. */
  lines: number | null;
  message: string | null;
  updated_at: string;
};

export type AutoReadAnswer = { available: boolean; state: AutoReadView | null };

/** What a stored row means now: a "reading" that outlived the limit is a failure the person can retry. */
export function effectiveState(row: AutoReadView | null, now: number): AutoReadView | null {
  if (!row) return null;
  if (row.status === "reading" && now - new Date(row.updated_at).getTime() > AUTO_READ_STALE_MS) return { ...row, status: "failed", message: "The read did not finish" };
  return row;
}

/** The one line the screen shows. Null for a skipped sheet (nothing to say). */
export function autoReadLabel(v: AutoReadView | null): string | null {
  if (!v) return null;
  if (v.status === "reading") return "Reading the sheet…";
  if (v.status === "read") return `Read: ${v.lines ?? 0} line${v.lines === 1 ? "" : "s"} to review`;
  // The reason itself is shown at the top of the Extract tab (autoReadProblem), where it is seen; the line only names the state.
  if (v.status === "failed") return "Could not read";
  return null;
}

const RETRY_HINT = "Press Extract again. If it still fails, save the drawing again as DXF or PDF and replace the file.";

/** What the top of the Extract tab says about the automatic read: why it did not read the file and what to do. Null when there is nothing to say. */
export function autoReadProblem(v: AutoReadView | null): { tone: "error" | "warn"; text: string } | null {
  if (!v) return null;
  if (v.status === "failed") {
    const why = (v.message ?? "").replace(/[.\s]+$/, "");
    if (!why) return { tone: "error", text: `The file could not be read. ${RETRY_HINT}` };
    return { tone: "error", text: /\b(press|change|open|attach|use|check|upload|save|type)\b/i.test(why) ? `The file could not be read: ${why}.` : `The file could not be read: ${why}. ${RETRY_HINT}` };
  }
  if (v.status === "skipped" && v.message) return { tone: "warn", text: v.message };
  return null;
}

/** A reason short enough for the row and free of line breaks. */
export function shortReason(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 300);
}
