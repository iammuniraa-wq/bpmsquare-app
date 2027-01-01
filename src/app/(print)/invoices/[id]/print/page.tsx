import { notFound } from "next/navigation";
import { getInvoiceLive } from "@/lib/data/live";
import { getTenant, getTenantCurrency } from "@/lib/tenant";
import InvoicePrint from "@/components/InvoicePrint";
import { createAdminSupabase } from "@/lib/supabase-server";
import { einvoicingOn } from "@/lib/einvoicing/gate";
import { evaluateInvoice } from "@/lib/einvoicing/evaluate";
import { buildKsaPrintData } from "@/lib/einvoicing/printData";
import { renderZatcaQrSvg } from "@/lib/einvoicing/zatca/qr";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { invoiceAmounts, type AmountsLine } from "@/lib/invoices/amounts";

export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [data, tenant, currency] = await Promise.all([getInvoiceLive(id), getTenant(), getTenantCurrency()]);
  if (!data) notFound();

  const { invoice, lines, payments, account, contact } = data;

  // Saudi e-invoicing workspaces print the bilingual layout. Every other workspace gets exactly the layout it always had:
  // `ksa` is simply not passed.
  let ksa;
  if (tenant && einvoicingOn(tenant.features, tenant.config)) {
    const ev = evaluateInvoice({
      invoice, lines, account, entities: tenant.config?.entities, config: tenant.config, currency: currency.code,
    });
    let originalRef: string | null = null;
    if (invoice.original_invoice_id) {
      const { data: original } = await createAdminSupabase()
        .from("invoices").select("ref").eq("id", invoice.original_invoice_id).eq("tenant_id", tenant.id).maybeSingle();
      originalRef = (original as { ref?: string } | null)?.ref ?? null;
    }
    ksa = buildKsaPrintData(ev, invoice, originalRef);
    // The QR is the one of the document sent to ZATCA (for a cleared invoice, ZATCA's own stamped QR).
    const documentId = (invoice as { einvoice_document_id?: string | null }).einvoice_document_id;
    if (documentId) {
      const { data: doc } = await createAdminSupabase()
        .from("einvoice_documents").select("qr, environment, status").eq("id", documentId).eq("tenant_id", tenant.id).maybeSingle();
      const d = doc as { qr?: string | null; environment?: string; status?: string } | null;
      if (d?.qr && d.status !== "rejected") ksa = { ...ksa, qrSvg: renderZatcaQrSvg(d.qr), testDocument: d.environment !== "production" };
    }
  }

  // Finance workspaces whose books charge VAT print the totals that were posted (docs/design/finance.md 8.1).
  let financeTotals;
  if (!ksa && tenant?.features?.finance) {
    const fin = await invoiceFinance(createAdminSupabase(), tenant.id);
    // A progress invoice prints its retention and advance recovery under the total (design F5); other invoices carry none.
    const inv = invoice as typeof invoice & { billing_kind?: string | null; retention_held?: number | null; advance_recovered?: number | null };
    const progress = inv.billing_kind === "progress" && (Number(inv.retention_held ?? 0) > 0 || Number(inv.advance_recovered ?? 0) > 0);
    if (fin.on && (fin.vat || progress)) {
      const a = invoiceAmounts(progress ? inv : { ...inv, retention_held: 0, advance_recovered: 0 }, lines as AmountsLine[], { vat: fin.vat });
      const rates = [...new Set(a.groups.filter((g) => g.rate != null).map((g) => g.rate))];
      financeTotals = {
        net: a.net, discount: a.discount, vat: a.vat, gross: a.gross, rateLabel: rates.length === 1 ? `VAT @ ${rates[0]}%` : "VAT",
        retention: a.retention, advanceRecovered: a.advanceRecovered,
      };
    }
  }

  return (
    <InvoicePrint
      invoice={invoice}
      lines={lines}
      payments={payments}
      account={account}
      contact={contact}
      companyInfo={tenant?.company_info ?? {}}
      logoUrl={tenant?.logo_url ?? null}
      tenantEntities={tenant?.config?.entities ?? []}
      tenantTax={tenant?.config?.tax ?? { label: "GST", rate: 18, inclusive: false }}
      currency={currency.code}
      ksa={ksa}
      financeTotals={financeTotals}
    />
  );
}
