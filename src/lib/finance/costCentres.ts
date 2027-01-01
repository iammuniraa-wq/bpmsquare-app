export function cleanCostCentre(b: Record<string, unknown>): { ok: true; value: { code: string; name: string; active: boolean } } | { ok: false; error: string } {
  const code = String(b.code ?? "").trim().toUpperCase();
  if (!/^[0-9A-Z.\-_]{1,20}$/.test(code)) return { ok: false, error: "Code is 1 to 20 capitals or digits" };
  const name = String(b.name ?? "").trim();
  if (!name || name.length > 120) return { ok: false, error: "Name is 1 to 120 characters" };
  return { ok: true, value: { code, name, active: b.active !== false } };
}
