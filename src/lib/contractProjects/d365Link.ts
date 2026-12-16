import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { entityConfig } from "@/lib/connectors/d365/catalog";
import { clientFor, loadD365 } from "@/lib/connectors/d365/server";
import { odataContainsAny, odataString } from "@/lib/connectors/d365/mapping";
import { SAFE_PROJECT_ID } from "@/lib/erpInsights/pure";

// Linking a contract project to an existing Dynamics 365 project: a live, searchable lookup through the workspace's own connection, and a check
// that the chosen id exists there before it is stored as erp_id. Reads only; every query that touches BPMSquare data names the tenant.

export type D365ProjectHit = { id: string; name: string };
export type D365Lookup = { ok: true; available: true; projects: D365ProjectHit[]; capped: boolean } | { ok: true; available: false; reason: string } | { ok: false; status: number; error: string };

const LIMIT = 25;
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

async function connection(admin: SupabaseClient, tenantId: string) {
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return { ok: false as const, reason: "Dynamics 365 is not connected." };
  const { cfg, creds } = loaded;
  const ec = entityConfig(cfg, "projects");
  if (!ec?.entity_set || !ec.id_field) return { ok: false as const, reason: "The Projects table is not set up on the connection." };
  return { ok: true as const, cfg, creds, ec };
}

/** The D365 projects whose number or name contains `q` (the highest numbers when `q` is empty). */
export async function lookupD365Projects(admin: SupabaseClient, tenantId: string, q: string): Promise<D365Lookup> {
  const c = await connection(admin, tenantId);
  if (!c.ok) return { ok: true, available: false, reason: c.reason };
  const nameField = c.ec.field_map?.name || c.ec.id_field;
  const term = q.trim().slice(0, 40);
  const parts: string[] = [];
  if (c.cfg.product === "fo" && c.cfg.company) parts.push(`dataAreaId eq ${odataString(c.cfg.company.toLowerCase())}`);
  const match = odataContainsAny([c.ec.id_field, nameField], term, c.cfg.product);
  if (match) parts.push(match);
  try {
    const client = await clientFor(admin, tenantId, c.cfg, c.creds, Date.now() + 25_000);
    const res = (await client.get(c.ec.entity_set, {
      $select: [...new Set([c.ec.id_field, nameField])].join(","), ...(parts.length ? { $filter: parts.join(" and ") } : {}), $orderby: `${c.ec.id_field} desc`, $top: String(LIMIT + 1),
      ...(c.cfg.product === "fo" ? { "cross-company": "true" } : {}),
    })) as { value?: Record<string, unknown>[] };
    const rows = res.value ?? [];
    const projects = rows.slice(0, LIMIT).map((r) => ({ id: text(r[c.ec.id_field]), name: text(r[nameField]) })).filter((p) => SAFE_PROJECT_ID.test(p.id));
    return { ok: true, available: true, projects, capped: rows.length > LIMIT };
  } catch (e) {
    return { ok: false, status: 502, error: `Dynamics 365 could not be read (${(e as Error).message?.slice(0, 160) ?? "no answer"}).` };
  }
}

/** The project as D365 holds it, or null when D365 has no such project. */
export async function verifyD365Project(admin: SupabaseClient, tenantId: string, id: string): Promise<{ ok: true; project: D365ProjectHit | null } | { ok: false; status: number; error: string }> {
  if (!SAFE_PROJECT_ID.test(id)) return { ok: false, status: 422, error: "That is not a valid project number." };
  const c = await connection(admin, tenantId);
  if (!c.ok) return { ok: false, status: 409, error: c.reason };
  const nameField = c.ec.field_map?.name || c.ec.id_field;
  const filter = [c.cfg.product === "fo" && c.cfg.company ? `dataAreaId eq ${odataString(c.cfg.company.toLowerCase())}` : null, `${c.ec.id_field} eq ${odataString(id)}`].filter(Boolean).join(" and ");
  try {
    const client = await clientFor(admin, tenantId, c.cfg, c.creds, Date.now() + 25_000);
    const res = (await client.get(c.ec.entity_set, { $select: [...new Set([c.ec.id_field, nameField])].join(","), $filter: filter, $top: "1", ...(c.cfg.product === "fo" ? { "cross-company": "true" } : {}) })) as { value?: Record<string, unknown>[] };
    const r = res.value?.[0];
    return { ok: true, project: r ? { id: text(r[c.ec.id_field]) || id, name: text(r[nameField]) } : null };
  } catch (e) {
    return { ok: false, status: 502, error: `Dynamics 365 could not be read (${(e as Error).message?.slice(0, 160) ?? "no answer"}).` };
  }
}
