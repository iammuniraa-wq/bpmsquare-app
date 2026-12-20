import type { Scalar } from "../contract";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export const cut = (text: string, n = 300): string => (text.length > n ? `${text.slice(0, n)}...` : text);

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}

/** The SQL of the module has not run yet: the tables are missing. */
export function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null;
  if (!x) return false;
  if (x.code === "42P01" || x.code === "PGRST205" || x.code === "PGRST200") return true;
  // A column a later step added (0282: model, proposal, keep) is not there yet.
  if ((x.code === "PGRST204" || x.code === "42703") && /dm_/i.test(x.message ?? "")) return true;
  return /relation .*dm_.* does not exist|could not find the table .*dm_/i.test(x.message ?? "");
}

export function errorResponse(e: unknown): Response {
  if (e instanceof ApiError) return json({ error: e.message }, e.status);
  const x = e as { name?: string; status?: number; message?: string };
  if (x?.name === "HostError" && typeof x.status === "number") return json({ error: x.message ?? "Not allowed" }, x.status);
  if (x?.name === "PlanError") return json({ error: x.message ?? "This cannot start" }, (e as { code?: string }).code === "not_connected" || (e as { code?: string }).code === "nothing" ? 422 : 409);
  if ((e as { code?: string })?.code === "project") return json({ error: "Migration not found" }, 404);
  if (isMissingTable(e)) return json({ error: "Migration needs a database update before it can be used.", needs_update: true }, 503);
  if ((e as { code?: string })?.code === "running") return json({ error: "A run of this migration is still going." }, 409);
  console.error("migration api", cut(x?.message ?? String(e)));
  return json({ error: "Something went wrong. Try again." }, 500);
}

const MAX_JSON = 2_000_000;
export async function readJson(request: Request, max = MAX_JSON): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > max) throw new ApiError(413, "The request is too large");
  if (!text.trim()) return {};
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ApiError(400, "The request is not valid JSON");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ApiError(400, "The request must be an object");
  return v as Record<string, unknown>;
}

// ---- hand-made validation --------------------------------------------------------------------------------------------------------------

export function str(v: unknown, label: string, o: { max: number; required?: boolean; min?: number }): string {
  if (v === undefined || v === null || v === "") {
    if (o.required) throw new ApiError(422, `${label} is required`);
    return "";
  }
  if (typeof v !== "string") throw new ApiError(422, `${label} must be text`);
  const s = v.trim();
  if (o.required && s.length < (o.min ?? 1)) throw new ApiError(422, `${label} is required`);
  if (s.length > o.max) throw new ApiError(422, `${label} can have at most ${o.max} characters`);
  return s;
}
export function strOrNull(v: unknown, label: string, max: number): string | null {
  if (v === undefined || v === null) return null;
  return str(v, label, { max }) || null;
}
export function oneOf<T extends string>(v: unknown, label: string, allowed: readonly T[]): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new ApiError(422, `${label} must be one of: ${allowed.join(", ")}`);
  return v as T;
}
export function bool(v: unknown, label: string): boolean {
  if (typeof v !== "boolean") throw new ApiError(422, `${label} must be true or false`);
  return v;
}
export function list(v: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(v)) throw new ApiError(422, `${label} must be a list`);
  if (v.length > max) throw new ApiError(422, `${label} can have at most ${max} entries`);
  return v;
}
export function obj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ApiError(422, `${label} must be an object`);
  return v as Record<string, unknown>;
}
export function isoDate(v: unknown, label: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new ApiError(422, `${label} must be a date like 2026-12-31`);
  return v;
}
export const isScalar = (v: unknown): v is Scalar => v === null || ["string", "number", "boolean"].includes(typeof v);

// Every id is a UUID; anything else is refused before it reaches the database, which would answer with an error instead of "not found".
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function idParam(v: string | undefined, label = "Migration"): string {
  if (!v || !ID.test(v)) throw new ApiError(404, `${label} not found`);
  return v;
}
