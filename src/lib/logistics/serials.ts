// Serial numbers as typed or scanned: one per line or separated by commas. Pure.

export function parseSerials(v: unknown): string[] {
  const list = Array.isArray(v) ? v : String(v ?? "").split(/[\n,;]+/);
  return list.map((s) => String(s).trim().slice(0, 100)).filter(Boolean).slice(0, 2000);
}
