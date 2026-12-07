import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StandardQuote, StandardQuoteLine, StandardQuoteTemplateBlock } from "@/lib/types";
import type { TenantExtension } from "@/extensions/types";
import { selectedLines } from "@/lib/sales/lineTotals";
import { loadActorNames } from "@/lib/actorNames";
import { autoItemKinds, drawingLines, productLines, type AutoLines } from "./framedQuote";

// What a framed Standard Quote prints that the layout alone cannot say: the project name (the quote's own, else its deal's), the
// signatory (the quote's owner) and the lists a workspace asked to be filled from the record (see quoteAutoSections in the extension).
// Every query is tenant-scoped on the service-role client; a missing table or column just gives an empty answer.

export type QuoteExtras = { projectName: string | null; signatory: { name: string; title: string } | null; auto: AutoLines };

export async function loadQuoteExtras(
  admin: SupabaseClient, tenantId: string, quote: Pick<StandardQuote, "created_by" | "opportunity_id" | "project_title">,
  lines: StandardQuoteLine[], blocks: StandardQuoteTemplateBlock[], ext: Pick<TenantExtension, "quoteAutoSections">,
): Promise<QuoteExtras> {
  let projectName: string | null = null;
  const dealId = quote.opportunity_id ?? null;
  if (!quote.project_title?.trim() && dealId) {
    const { data } = await admin.from("opportunities").select("title").eq("id", dealId).eq("tenant_id", tenantId).maybeSingle();
    projectName = (data as { title?: string } | null)?.title?.trim() || null;
  }

  let signatory: QuoteExtras["signatory"] = null;
  if (quote.created_by) {
    const names = await loadActorNames(admin, tenantId, [quote.created_by]);
    const name = names.get(quote.created_by);
    if (name) {
      let title = "";
      const { data: u } = await admin.from("tenant_users").select("employee_id").eq("tenant_id", tenantId).eq("user_id", quote.created_by).maybeSingle();
      const empId = (u as { employee_id?: string | null } | null)?.employee_id;
      if (empId) {
        const { data: e } = await admin.from("employees").select("designation").eq("id", empId).eq("tenant_id", tenantId).maybeSingle();
        title = (e as { designation?: string | null } | null)?.designation?.trim() ?? "";
      }
      signatory = { name, title };
    }
  }

  const kinds = autoItemKinds(blocks, ext.quoteAutoSections?.() ?? []);
  const auto: AutoLines = {};
  const wants = Object.values(kinds);
  if (wants.includes("drawings")) {
    let rows: { drawing_no: string; title: string; rev_label?: string | null }[] = [];
    if (dealId) {
      const { data: ds } = await admin.from("drawings").select("drawing_no, title, current_rev_id").eq("tenant_id", tenantId).eq("opportunity_id", dealId).is("archived_at", null).order("drawing_no");
      const list = (ds ?? []) as { drawing_no: string; title: string; current_rev_id: string | null }[];
      const revIds = list.map((d) => d.current_rev_id).filter((x): x is string => !!x);
      const labels = new Map<string, string>();
      if (revIds.length) {
        const { data: rv } = await admin.from("drawing_revisions").select("id, rev_label").eq("tenant_id", tenantId).in("id", revIds);
        for (const r of (rv ?? []) as { id: string; rev_label: string }[]) labels.set(r.id, r.rev_label);
      }
      rows = list.map((d) => ({ drawing_no: d.drawing_no, title: d.title, rev_label: d.current_rev_id ? labels.get(d.current_rev_id) ?? null : null }));
    }
    for (const [id, k] of Object.entries(kinds)) if (k === "drawings") auto[id] = drawingLines(rows);
  }
  if (wants.includes("products")) {
    const pl = productLines(selectedLines(lines));
    for (const [id, k] of Object.entries(kinds)) if (k === "products") auto[id] = pl;
  }
  return { projectName, signatory, auto };
}
