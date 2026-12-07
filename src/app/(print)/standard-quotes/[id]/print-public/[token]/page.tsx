import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicStandardQuote } from "@/lib/standardQuotePublic";
import { resolveCurrency } from "@/lib/currency";
import { quoteTaxLabel } from "@/lib/standardQuoteTotals";
import StandardQuotePrint from "@/components/StandardQuotePrint";
import StandardQuoteFramedPrint from "@/components/StandardQuoteFramedPrint";

// No login: reached through a signed, expiring link (lib/standardQuotePublicLink.ts), for example from a WhatsApp message. The same
// document the signed-in print page shows for the quote's current state; the token is verified before anything is read.
export async function generateMetadata({ params }: { params: Promise<{ id: string; token: string }> }): Promise<Metadata> {
  const { id, token } = await params;
  const r = await loadPublicStandardQuote(id, token);
  return { title: r?.quote.ref || "Quotation" };
}

export default async function StandardQuotePublicPrintPage({ params, searchParams }: { params: Promise<{ id: string; token: string }>; searchParams: Promise<{ pdf?: string }> }) {
  const { id, token } = await params;
  const { pdf } = await searchParams;
  const r = await loadPublicStandardQuote(id, token);
  if (!r) notFound();
  const { tenant, quote, lines, account, contact, template, blocks, frame, extras } = r;
  const currency = resolveCurrency(tenant.config);
  const taxLabel = quoteTaxLabel(tenant.company_info, tenant.config?.tax);
  const pdfHref = `/api/standard-quotes/${id}/pdf-public/${token}`;

  if (frame) {
    return (
      <StandardQuoteFramedPrint
        quote={quote} lines={lines} account={account} contact={contact} blocks={blocks} docSections={quote.doc_sections ?? null}
        currency={currency.code} taxLabel={taxLabel} pdfMode={pdf === "1"} extras={extras} downloadHref={pdfHref}
        frame={{ bodyCss: frame.bodyCss, fontFaceCss: frame.fontFaceCss, previewHeaderHtml: frame.previewHeaderHtml, previewFooterHtml: frame.previewFooterHtml, marginsMm: frame.marginsMm, pageFormat: frame.pageFormat }}
      />
    );
  }
  return (
    <StandardQuotePrint
      quote={quote} lines={lines} account={account} contact={contact} companyInfo={tenant.company_info ?? {}} logoUrl={tenant.logo_url ?? null}
      template={template} currency={currency.code} taxLabel={taxLabel} pdfHref={pdfHref}
    />
  );
}
