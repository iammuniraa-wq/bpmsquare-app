import type { SupabaseClient } from "@supabase/supabase-js";
import type { StandardQuoteTemplate } from "@/lib/types";

// The layout a Standard Quote prints with: the one it names, else the workspace's default layout. Several paths create a quote
// without naming one (the estimator, a fence assembly, quotes made before layouts existed); those must still print as the
// workspace designed its quotation, not as the bare built-in default. Tenant-scoped on whichever client the caller holds.

export async function loadQuoteLayout(
  client: SupabaseClient, tenantId: string, templateId: string | null | undefined,
): Promise<StandardQuoteTemplate | null> {
  if (templateId) {
    const { data } = await client.from("standard_quote_templates").select("*").eq("id", templateId).eq("tenant_id", tenantId).maybeSingle();
    if (data) return data as StandardQuoteTemplate;
  }
  const { data } = await client.from("standard_quote_templates").select("*").eq("tenant_id", tenantId).eq("is_default", true).limit(1).maybeSingle();
  return (data as StandardQuoteTemplate | null) ?? null;
}

/** The id to stamp on a new quote that names no layout, so the record says what it was made from. null when the workspace has none. */
export async function defaultQuoteLayoutId(client: SupabaseClient, tenantId: string): Promise<string | null> {
  const { data } = await client.from("standard_quote_templates").select("id").eq("tenant_id", tenantId).eq("is_default", true).limit(1).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}
