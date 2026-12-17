import type { CompanyMap } from "../contract";
import type { ApiDeps } from "./deps";
import { ApiError, bool, list, obj, oneOf, readJson, str, strOrNull } from "./http";
import { assertChangeable, changed, projectOf } from "./guard";

const MAX_COMPANIES = 200;

function parse(raw: unknown, i: number): CompanyMap {
  const c = obj(raw, `Company ${i + 1}`);
  const mode = oneOf(c.mode, "Mode", ["as_is", "change", "merge", "skip"] as const);
  const old_code = str(c.old_code, "Old company code", { max: 30, required: true });
  const keep = mode !== "skip";
  return {
    old_code,
    old_name: str(c.old_name, "Old company name", { max: 100 }),
    old_currency: strOrNull(c.old_currency, "Old currency", 10),
    mode,
    new_code: str(c.new_code, `New code of ${old_code}`, { max: 30, required: keep }),
    new_name: str(c.new_name, `New name of ${old_code}`, { max: 100 }),
    new_currency: strOrNull(c.new_currency, `New currency of ${old_code}`, 10),
    key_prefix: str(c.key_prefix, `Number prefix of ${old_code}`, { max: 5 }),
    restart_numbers: c.restart_numbers === undefined ? true : bool(c.restart_numbers, "Restart numbers"),
  };
}

const plain = (r: CompanyMap): CompanyMap => ({
  old_code: r.old_code, old_name: r.old_name, old_currency: r.old_currency, mode: r.mode, new_code: r.new_code, new_name: r.new_name,
  new_currency: r.new_currency, key_prefix: r.key_prefix, restart_numbers: r.restart_numbers,
});

export async function saveCompanies(deps: ApiDeps, id: string, request: Request): Promise<void> {
  const p = await projectOf(deps.store, id);
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const rows = list(b.rows, "Companies", MAX_COMPANIES).map(parse);
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.old_code)) throw new ApiError(422, `Company ${r.old_code} is listed twice`);
    seen.add(r.old_code);
  }
  for (const r of rows) {
    if (r.mode !== "merge") continue;
    const target = rows.some((o) => o !== r && (o.mode === "as_is" || o.mode === "change") && o.new_code === r.new_code);
    if (!target) throw new ApiError(422, `${r.old_code} merges into ${r.new_code}, but no other company creates ${r.new_code}`);
  }
  const before = JSON.stringify((await deps.store.companies(p.id)).map(plain).sort((a, c) => a.old_code.localeCompare(c.old_code)));
  const after = JSON.stringify(rows.map(plain).sort((a, c) => a.old_code.localeCompare(c.old_code)));
  if (before === after) return;
  await deps.store.saveCompanies(p.id, rows);
  await changed(deps.store, p);
}
