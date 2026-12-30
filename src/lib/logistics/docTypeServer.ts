import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DocObject, DocTypeSettings } from "./docTypes";
import { isUuid } from "./server";

// The type of a new delivery or receipt: the one asked for, else the workspace default of its kind, else the built-in one,
// so nothing has to be set up before the first document.

const BUILT_IN_PREFIX: Record<string, string> = {
  standard: "DN", no_order: "DS", supplier_return: "SR", purchase: "GR", customer_return: "CR", other: "GRO",
};

export type ResolvedDocType = { id: string | null; prefix: string; settings: DocTypeSettings };

export async function resolveDocType(db: SupabaseClient, tenantId: string, object: DocObject, kind: string, typeId?: unknown): Promise<ResolvedDocType> {
  let q = db.from("logistics_document_types").select("id, prefix, settings").eq("tenant_id", tenantId).eq("object", object).eq("kind", kind).eq("active", true);
  q = isUuid(typeId) ? q.eq("id", typeId) : q.eq("is_default", true);
  const { data } = await q.limit(1).maybeSingle();
  if (data) {
    const row = data as { id: string; prefix: string; settings: DocTypeSettings | null };
    return { id: row.id, prefix: row.prefix, settings: row.settings ?? {} };
  }
  return { id: null, prefix: BUILT_IN_PREFIX[kind] ?? "LG", settings: {} };
}
