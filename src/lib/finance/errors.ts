// The FN0xx codes raised by the fin_* SQL functions (docs/design/finance.md section 4), as an HTTP status and a sentence.

export const FN_STATUS: Record<string, number> = {
  FN001: 422, FN002: 409, FN003: 422, FN004: 409, FN005: 422, FN006: 409, FN007: 409, FN008: 409, FN009: 422, FN010: 422, FN011: 403, FN012: 409,
};

/** Null when the error is not one of ours, so the caller can treat it as unexpected. */
export function parseFnError(err: { message?: string } | null | undefined): { status: number; code: string; message: string } | null {
  const m = /(FN0\d\d):\s*(.+)/.exec(err?.message ?? "");
  if (!m || !(m[1] in FN_STATUS)) return null;
  const text = m[2].trim();
  return { status: FN_STATUS[m[1]], code: m[1], message: text.charAt(0).toUpperCase() + text.slice(1) };
}

/** A write refused by a finance freeze trigger on a document Finance does not own (design 7.3). */
export function isFinanceRefusal(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && err.code === "42501" && /FN0\d\d:/.test(err.message ?? "");
}

/** The sentence of a finance refusal, for the 409 the invoice routes answer with. */
export function financeRefusalText(err: { message?: string } | null | undefined): string {
  return parseFnError(err)?.message ?? "This invoice is posted. Cancel it or raise a credit note.";
}
