// The LG0xx codes raised by the lg_* SQL functions, as an HTTP status and a plain sentence.

export const LG_STATUS: Record<string, number> = {
  LG001: 409, LG002: 409, LG003: 422, LG004: 422, LG005: 409, LG006: 409, LG007: 409, LG008: 409, LG009: 422, LG010: 422,
};

/** Null when the error is not one of ours, so the caller can treat it as unexpected. */
export function parseLgError(err: { message?: string } | null | undefined): { status: number; code: string; message: string } | null {
  const m = /(LG0\d\d):\s*(.+)/.exec(err?.message ?? "");
  if (!m || !(m[1] in LG_STATUS)) return null;
  const text = m[2].trim();
  return { status: LG_STATUS[m[1]], code: m[1], message: text.charAt(0).toUpperCase() + text.slice(1) };
}
