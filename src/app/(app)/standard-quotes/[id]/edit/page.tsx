import { notFound, redirect } from "next/navigation";
import { requireTenantUser } from "@/lib/supabase-server";
import { requireWorkcenterView } from "@/lib/permissions";
import { requireFeature, getTenant } from "@/lib/tenant";
import { getStandardQuoteLive, listStandardQuoteTemplates } from "@/lib/data/live";
import { ROUTES } from "@/lib/constants";
import { canEditContent, revisionsActive } from "@/lib/revisions/state";
import StandardQuoteForm from "../../new/StandardQuoteForm";
import { standardQuoteProducts, pricingOnStandardQuotes, docColumnsReady, docDetailsFor } from "../../formData";

export default async function EditStandardQuotePage({ params }: { params: Promise<{ id: string }> }) {
  await requireWorkcenterView("standard_quotes");
  await requireFeature("standard_quotes");
  const { id } = await params;
  const { supabase, tenantId } = await requireTenantUser();
  const tenant = await getTenant();

  const data = await getStandardQuoteLive(id);
  if (!data) notFound();
  const { quote, lines } = data;

  if (!canEditContent(quote, revisionsActive(tenant?.config, quote))) redirect(ROUTES.standardQuote(id));

  const [{ data: accounts }, { data: contacts }, templates, products] = await Promise.all([
    supabase.from("accounts").select("id, name").eq("tenant_id", tenantId).order("name"),
    supabase.from("contacts").select("id, name, account_id").eq("tenant_id", tenantId).order("name"),
    listStandardQuoteTemplates(),
    standardQuoteProducts(supabase, tenantId, tenant),
  ]);

  return (
    <StandardQuoteForm
      accounts={accounts ?? []}
      contacts={contacts ?? []}
      templates={templates.map((t) => ({ id: t.id, name: t.name, is_default: t.is_default }))}
      products={products}
      pricingEngineQuotesEnabled={pricingOnStandardQuotes(tenant)}
      docDetails={docColumnsReady(quote) ? docDetailsFor(tenant) : undefined}
      editQuote={{
        project_title: quote.project_title ?? null, subject: quote.subject ?? null, entity_id: quote.entity_id ?? null,
        id: quote.id, ref: quote.ref, account_id: quote.account_id, contact_id: quote.contact_id,
        valid_until: quote.valid_until, inquiry_date: quote.inquiry_date, notes: quote.notes, terms: quote.terms, template_id: quote.template_id,
        header_discount_pct: quote.header_discount_pct, tax_pct: quote.tax_pct,
        shipping_amount: quote.shipping_amount, intro_text: quote.intro_text,
        print_options: quote.print_options ?? null,
        lines: lines.map((l) => ({
          id: l.id,
          sl_no: l.sl_no, description: l.description, uom: l.uom, qty: l.qty, rate: l.rate, discount_pct: l.discount_pct,
          product_id: l.product_id ?? null, pricing_document_id: l.pricing_document_id ?? null, rfq_line_id: (l as { rfq_line_id?: string | null }).rfq_line_id ?? null,
          group_id: l.group_id ?? null, group_label: l.group_label ?? null, group_type: l.group_type ?? null,
          break_of: l.break_of ?? null, break_qty: l.break_qty ?? null,
          is_selected: l.is_selected ?? true,
          show_on_pdf: l.show_on_pdf ?? true,
          unit_cost: l.unit_cost ?? null,
        })),
      }}
    />
  );
}
