import type { CompanyMap, FieldRule, ObjectId, ProjectRow, SourceRow } from "../contract";
import { defaultFields, rowKey, rowTitle } from "../engine/check";
import { controlFromRows } from "../runner/controlFromRows";
import { gunzipSync } from "node:zlib";
import { FILE_LIMITS, matchColumns, parseFile, templateFile } from "../sources/files";
import { normalizeNumbers } from "../sources/filesNumbers";
import type { ApiDeps } from "./deps";
import { ApiError, str } from "./http";
import { assertChangeable, changed, dependents, objectParam, projectOf } from "./guard";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILE_ROWS = 200_000;
const CHUNK = 500;

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const same = (a: string, b: string | null | undefined): boolean => !!b && a.replace(/[^a-z0-9]/gi, "").toLowerCase() === b.replace(/[^a-z0-9]/gi, "").toLowerCase();

/** An added field with no old column yet takes the file's column of the same name: our template heads it with the D365 name. */
export function withAddedSources(fields: FieldRule[], columns: string[]): FieldRule[] {
  return fields.map((r) => {
    if (!r.field.startsWith("x:") || r.source || r.rule === "fixed") return r;
    const c = columns.find((x) => same(x, r.target) || same(x, r.label));
    return c ? { ...r, source: c, rule: r.rule === "empty" ? "as_is" : r.rule } : r;
  });
}

export function fillEmpty(object: ObjectId, fields: FieldRule[], matched: Record<string, string | null>, columns: string[] = []): FieldRule[] {
  const fresh = defaultFields(object, matched);
  const here = new Set(columns);
  return fields.map((r) => {
    if (r.field.startsWith("x:") || r.rule === "fixed") return r;
    const missing = !r.source || (here.size > 0 && !here.has(r.source));
    if (!missing) return r;
    const f = fresh.find((x) => x.field === r.field);
    return f?.source ? { ...r, source: f.source, rule: f.rule } : r;
  });
}

export async function template(deps: ApiDeps, id: string, objectText: string | undefined): Promise<Response> {
  const p = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  const row = (await deps.store.objects(p.id)).find((o) => o.object === def.id);
  const added = (row?.fields ?? []).filter((r) => r.field.startsWith("x:") && r.target && r.rule !== "fixed" && r.rule !== "empty")
    .map((r) => ({ heading: r.target as string, label: r.label ?? r.field.slice(2) }));
  const bytes = await templateFile(def.id, added);
  return new Response(bytes as BodyInit, {
    headers: { "content-type": XLSX, "content-disposition": `attachment; filename="${def.id}-template.xlsx"`, "cache-control": "no-store" },
  });
}

export async function upload(deps: ApiDeps, id: string, objectText: string | undefined, request: Request): Promise<{ rows: number; columns: string[] }> {
  const p: ProjectRow = await projectOf(deps.store, id);
  const def = objectParam(objectText);
  await assertChangeable(deps.store, p);
  if (p.access !== "files") throw new ApiError(422, "This migration does not read files");
  const objectRow = (await deps.store.objects(p.id)).find((o) => o.object === def.id);
  if (!objectRow?.included) throw new ApiError(422, `Switch ${def.label} on before uploading a file`);

  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) throw new ApiError(415, "Send the file as a form upload");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_FILE_BYTES + 100_000) throw new ApiError(413, "The file is too large (20 MB at most)");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "The upload could not be read");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") throw new ApiError(422, "Choose a file");
  if (file.size > MAX_FILE_BYTES) throw new ApiError(413, "The file is too large (20 MB at most)");
  if (!/\.(xlsx|csv|txt)$/i.test(file.name)) throw new ApiError(422, "Upload an Excel or CSV file");
  const company = str(form.get("company"), "Company", { max: 30, required: true });

  let parsed: { columns: string[]; rows: SourceRow[]; delimiter?: string };
  try {
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (form.get("packed") === "1") {
      if (/\.xlsx$/i.test(file.name)) throw new ApiError(422, "Only a CSV file can be packed");
      try {
        bytes = new Uint8Array(gunzipSync(bytes, { maxOutputLength: FILE_LIMITS.maxBytes }));
      } catch {
        throw new ApiError(400, "The packed file could not be unpacked, or it is larger than 20 MB unpacked");
      }
    }
    parsed = await parseFile(bytes, file.name);
  } catch (e) {
    throw new ApiError(400, (e as Error).name === "FileError" ? (e as Error).message : "The file could not be read. Save it as .xlsx or CSV and try again");
  }
  if (!parsed.columns.length) throw new ApiError(422, "The file has no columns");
  if (parsed.rows.length > MAX_FILE_ROWS) throw new ApiError(413, `The file has more than ${MAX_FILE_ROWS.toLocaleString("en")} rows`);

  const companies = await deps.store.companies(p.id);
  if (!companies.some((c) => c.old_code === company)) {
    const row: CompanyMap = { old_code: company, old_name: company, old_currency: null, mode: "as_is", new_code: company, new_name: company, new_currency: null, key_prefix: "", restart_numbers: true };
    await deps.store.saveCompanies(p.id, [...companies.map(({ id: _i, tenant_id: _t, project_id: _p, ...c }) => c), row]);
  }

  const first = objectRow.columns.length === 0;
  const matched = matchColumns(def.id, parsed.columns);
  // A field with no column in this file (none chosen, or one this file lacks) takes the column the file offers for it, so a second upload can mend a first.
  const kept = first ? defaultFields(def.id, matched) : fillEmpty(def.id, objectRow.fields, matched, parsed.columns);
  const fields = withAddedSources(kept, parsed.columns);
  const columns = [...new Set([...objectRow.columns, ...parsed.columns])];

  let numbered: SourceRow[];
  try {
    numbered = normalizeNumbers(def.id, fields, parsed.columns, parsed.rows, parsed.delimiter ?? null);
  } catch (e) {
    throw new ApiError(422, (e as Error).message);
  }
  // Two rows with one key would overwrite each other, so the file is refused and the rows are named.
  const seen = new Map<string, number>();
  const twice: string[] = [];
  const rows: { old_company: string; old_key: string; title: string; raw: SourceRow }[] = [];
  numbered.forEach((raw, i) => {
    const old_key = rowKey(def.id, fields, raw);
    if (!old_key.replace(/\|/g, "").trim()) return;
    const first = seen.get(old_key);
    if (first !== undefined) {
      twice.push(`rows ${first} and ${i + 2} (${old_key.replace(/\|+$/, "").replace(/\|/g, " / ")})`);
      return;
    }
    seen.set(old_key, i + 2);
    rows.push({ old_company: company, old_key, title: rowTitle(def.id, fields, raw), raw });
  });
  // Every row without a key means the key column was not recognised; saying so beats a silent "0 rows read".
  if (!rows.length && numbered.length) {
    const keys = def.key.map((k) => def.fields.find((f) => f.id === k)?.label ?? k).join(" and ");
    throw new ApiError(422, `No row has a ${keys}: the file's column for it was not recognised. Pick it on the Fields tab, then upload again.`);
  }
  if (twice.length) throw new ApiError(422, `${twice.length === 1 ? "Two rows have" : `${twice.length} rows repeat`} the same key: ${twice.slice(0, 5).join("; ")}${twice.length > 5 ? " and more" : ""}. Each line needs its own.`);
  await deps.store.clearRaw(p.id, def.id, company);
  for (let i = 0; i < rows.length; i += CHUNK) await deps.store.putRaw(p.id, def.id, rows.slice(i, i + CHUNK));

  const counts = await deps.store.countRecords(p.id, def.id);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  await deps.store.saveObject(p.id, def.id, { fields, columns, total, read_at: deps.now().toISOString() });
  // A file has no old system to ask, so its control totals are the amounts of its own rows.
  await controlFromRows(deps.store, p.id, def.id, { companies: [company] });
  await changed(deps.store, p, [def.id, ...dependents(def.id)]);
  return { rows: seen.size, columns: parsed.columns };
}
