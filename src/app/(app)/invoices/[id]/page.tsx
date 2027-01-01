import { notFound } from "next/navigation";
import Link from "next/link";
import { requireFeature, getUserRole, getTenantCurrency, getTenant } from "@/lib/tenant";
import { moneyFormatter } from "@/lib/currency";
import { createAdminSupabase } from "@/lib/supabase-server";
import { einvoicingOn } from "@/lib/einvoicing/gate";
import { evaluateInvoice } from "@/lib/einvoicing/evaluate";
import { isNote } from "@/lib/einvoicing/parties";
import { fromHalalas } from "@/lib/einvoicing/totals";
import { VAT_CATEGORY_LABEL, ZATCA_WORD } from "@/lib/einvoicing/labels";
import { getInvoiceLive } from "@/lib/data/live";
import { c, type PillarKey } from "@/lib/theme";
import StatusPill from "@/components/ui/StatusPill";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { ROUTES } from "@/lib/constants";
import type { InvoiceStatus } from "@/lib/types";
import ObjectSections from "@/components/fields/ObjectSections";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import ExternalRecordSlot from "@/components/ExternalRecordSlot";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import RecordMoreMenu from "@/components/page/RecordMoreMenu";
import RecordActivity from "@/components/page/RecordActivity";
import RelatedList from "@/components/page/RelatedList";
import type { MenuItem } from "@/components/ui/menuItems";
import type { RecordAction } from "@/components/page/recordActions";
import RecordPaymentPanel from "./RecordPaymentPanel";
import EmailInvoicePanel from "./EmailInvoicePanel";
import EinvoicePanel from "./EinvoicePanel";
import { pickEntity } from "@/lib/einvoicing/parties";
import { readinessOption, zatcaForSeller, zatcaStatusOf, type InvoiceZatcaStatus } from "@/lib/einvoicing/zatca/server";
import { isLockedStatus } from "@/lib/einvoicing/zatca/types";
import { VATEX_CODES } from "@/lib/einvoicing/zatca/xml";
import { invoiceFinance, invoicePosting, type InvoiceFinance, type InvoicePosting } from "@/lib/finance/invoiceLink";
import { mayUseFinanceArea } from "@/lib/finance/server";
import { invoiceAmounts, type AmountsLine } from "@/lib/invoices/amounts";
import InvoiceFinanceStrip from "@/components/finance/InvoiceFinanceStrip";

const STATUS_TONE: Record<InvoiceStatus, PillarKey> = {
  draft: "blue", sent: "amber", partial: "purple", paid: "green", overdue: "red", cancelled: "red",
};
const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "Draft", sent: "Sent", partial: "Partial", paid: "Paid", overdue: "Overdue", cancelled: "Cancelled",
};

const fmtDate = (s: string | null) =>
  s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

function CtxRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12.5, marginTop: 5 }}>
      <span style={{ color: c.hint, flexShrink: 0 }}>{label}</span>
      <span style={{ textAlign: "right", color: c.muted, wordBreak: "break-all" }}>{value}</span>
    </div>
  );
}
function CtxLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.7, marginTop: 14, marginBottom: 4 }}>
      {children}
    </div>
  );
}

export default async function InvoiceDetailPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireFeature("invoices");
  const inr = moneyFormatter(await getTenantCurrency(), { maximumFractionDigits: 0 });
  const { id } = await params;
  const { tab } = await searchParams;
  const [data, role, tenant] = await Promise.all([getInvoiceLive(id), getUserRole(), getTenant()]);
  if (!data) notFound();
  const { invoice, lines, payments, account, contact, quote, workOrder, serviceCase, contract } = data;

  // Saudi e-invoicing (flag einvoicing_ksa + scheme): readiness, the header chip and the ZATCA tab. Shown only
  // when migration 0219 has put the columns on the row (until then there is nothing to show and nothing is computed).
  const einvActive = !!tenant && einvoicingOn(tenant.features, tenant.config) && "einvoice_doc_type" in invoice;
  // ZATCA direct: whether the seller submits, and where this invoice stands with ZATCA (service-role reads, tenant-scoped).
  let zatcaStatus: InvoiceZatcaStatus | null = null;
  let zatcaOpt: { unitConnected: boolean } | null = null;
  if (einvActive && tenant) {
    const admin = createAdminSupabase();
    const sellerKey = pickEntity(tenant.config?.entities, invoice.entity_id ?? null)?.id ?? "";
    [zatcaStatus, zatcaOpt] = await Promise.all([zatcaStatusOf(admin, tenant.id, invoice.id), zatcaForSeller(admin, tenant.id, sellerKey).then(readinessOption)]);
  }
  const zatcaLocked = isLockedStatus(invoice.einvoice_status ?? null);
  const einv = einvActive && tenant
    ? evaluateInvoice({ invoice, lines, account, entities: tenant.config?.entities, config: tenant.config, currency: (await getTenantCurrency()).code, zatca: zatcaOpt })
    : null;
  const money2 = moneyFormatter(await getTenantCurrency(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let originalInvoice: { ref: string; id: string } | null = null;
  let creditNotes: { id: string; ref: string }[] = [];
  if ((einvActive || tenant?.features?.finance) && tenant && "original_invoice_id" in invoice) {
    const admin = createAdminSupabase();
    const [orig, notes] = await Promise.all([
      invoice.original_invoice_id
        ? admin.from("invoices").select("id, ref").eq("id", invoice.original_invoice_id).eq("tenant_id", tenant.id).maybeSingle()
        : Promise.resolve({ data: null }),
      admin.from("invoices").select("id, ref").eq("original_invoice_id", invoice.id).eq("tenant_id", tenant.id).neq("status", "cancelled"),
    ]);
    originalInvoice = (orig.data as { ref: string; id: string } | null) ?? null;
    creditNotes = (notes.data ?? []) as { id: string; ref: string }[];
  }
  const isAdmin = role === "admin";
  const basePath = ROUTES.invoice(invoice.id);
  // Finance (docs/design/finance.md 8.1): a workspace that keeps its books here shows where the invoice stands in them, and
  // its invoices carry VAT even without Saudi e-invoicing. Every other workspace reads nothing here.
  let fin: InvoiceFinance | null = null;
  let posting: InvoicePosting | null = null;
  // With books kept here a payment is a receipt, which needs Receivables access (the payments route refuses it otherwise).
  let mayReceive = true;
  if (tenant?.features?.finance) {
    const admin = createAdminSupabase();
    fin = await invoiceFinance(admin, tenant.id);
    if (fin.on) [posting, mayReceive] = await Promise.all([invoicePosting(admin, tenant.id, invoice.id), mayUseFinanceArea("receivables", "fin_payments")]);
    else fin = null;
  }

  // With Saudi e-invoicing the stored total is before VAT; what the customer owes is the e-invoice's total with VAT,
  // the same figure the printed tax invoice and the payments route use.
  // A progress invoice in a Finance workspace: the retention and advance recovered are not owed now (design F5).
  const billing = invoice as typeof invoice & { billing_kind?: string | null; retention_held?: number | null; advance_recovered?: number | null };
  const deductions = fin && billing.billing_kind === "progress" ? Number(billing.retention_held ?? 0) + Number(billing.advance_recovered ?? 0) : 0;
  const payable = (einv ? fromHalalas(einv.totals.grandTotal)
    : fin?.vat ? invoiceAmounts({ ...invoice, retention_held: 0, advance_recovered: 0 }, lines as AmountsLine[], { vat: true }).receivable
    : invoice.total) - deductions;
  const balanceDue = Math.max(0, payable - invoice.paid_amount);
  const isOverdue = invoice.due_date != null
    && new Date(invoice.due_date) < new Date()
    && ["sent", "partial"].includes(invoice.status);

  const canEmail = invoice.status !== "cancelled";
  const isDraft = invoice.status === "draft";
  const canRecordPayment = mayReceive && !["draft", "cancelled"].includes(invoice.status) && balanceDue > 0;

  const primaryAction = isDraft
    ? <Button href={`${basePath}?tab=email`} variant="primary">Email invoice</Button>
    : canRecordPayment
      ? <Button href={`${basePath}?tab=payments`} variant="primary">Record payment</Button>
      : undefined;

  const extraItems: MenuItem[] = [
    { label: "Email invoice", href: `${basePath}?tab=email`, hidden: !canEmail || isDraft },
  ];
  const actions: RecordAction[] = [
    { label: "Mark as sent (without emailing)", endpoint: `/api/invoices/${invoice.id}`, body: { status: "sent" }, hidden: !isDraft, errorText: "Failed to update status" },
    {
      label: "Cancel invoice", endpoint: `/api/invoices/${invoice.id}`, body: { status: "cancelled" }, danger: true,
      hidden: ["draft", "cancelled", "paid"].includes(invoice.status),
      confirm: { title: "Cancel this invoice?", body: "It stays on record as cancelled — nothing is deleted.", confirmLabel: "Cancel invoice", cancelLabel: "Keep it", tone: "danger" },
      errorText: "Failed to update status",
    },
  ];

  return (
    <ObjectRecordPage
      backHref={ROUTES.invoices}
      backLabel="All invoices"
      title={invoice.ref}
      meta={`Finance & billing${account?.name ? ` · ${account.name}` : ""}`}
      status={
        <>
          <StatusPill label={STATUS_LABEL[invoice.status]} tone={STATUS_TONE[invoice.status]} />
          {isOverdue && <StatusPill label="Overdue" tone="red" />}
          {/* One chip for the e-invoice, linking to its tab: where it stands with ZATCA once sent, its readiness before. */}
          {einv && (
            <Link href={`${basePath}?tab=zatca`} aria-label="Open the ZATCA tab" style={{ display: "inline-flex", textDecoration: "none" }} data-guide="invoice.zatca_chip">
              {zatcaStatus?.status
                ? <StatusPill label={`ZATCA · ${ZATCA_WORD[zatcaStatus.status].text}`} tone={ZATCA_WORD[zatcaStatus.status].tone} />
                : <StatusPill label={einv.ready ? "E-invoice ready" : "E-invoice not ready"} tone={einv.ready ? "green" : "amber"} />}
            </Link>
          )}
        </>
      }
      primaryAction={primaryAction}
      menu={
        <RecordMoreMenu
          inlineEdit={zatcaLocked ? undefined : { overviewHref: basePath }}
          printHref={`/api/invoices/${invoice.id}/pdf`}
          extraItems={extraItems}
          actions={actions}
          adapt={{ objectType: "invoice", objectLabel: "Invoice", isAdmin }}
          remove={isDraft && invoice.einvoice_seq == null ? { endpoint: `/api/invoices/${invoice.id}`, recordName: invoice.ref, entityLabel: "draft invoice", afterHref: ROUTES.invoices } : undefined}
        />
      }
      facts={[
        { label: einv || fin?.vat ? "Total incl. VAT" : "Total", value: inr(payable) },
        { label: "Paid to date", value: <span style={{ color: "var(--teal)" }}>{inr(invoice.paid_amount)}</span> },
        { label: "Balance due", value: <span style={{ color: balanceDue > 0 ? "var(--red)" : undefined }}>{inr(balanceDue)}</span> },
        { label: "Due", value: fmtDate(invoice.due_date) },
      ]}
      externalLine={<>
        <ExternalRecordSlot objectType="invoices" objectId={id} /><DocumentFlowSlot kind="invoice" id={id} />
        {fin && posting && (
          <InvoiceFinanceStrip invoiceId={invoice.id} status={invoice.status} entry={posting.entry} queue={posting.queue}
            canReceive={canRecordPayment && !!posting.entry}
            canCredit={!einv && !!posting.entry && !posting.entry.reversed && invoice.status !== "cancelled" && !invoice.original_invoice_id && creditNotes.length === 0} />
        )}
      </>}
      basePath={basePath}
      activeTab={tab}
      tabs={[
        {
          id: "overview",
          label: "Overview",
          content: (
            <ObjectSections
              objectType="invoice"
              record={invoice as unknown as Record<string, unknown>}
              patchUrl={`/api/invoices/${invoice.id}`}
              exclude={[
                "ref",
                ...(einv ? ["einvoice_doc_type", "einvoice_seq", "einvoice_uuid"] : []),
                // Read-only and empty fields of a sent invoice are noise: no discount, and a reason only on a note.
                ...(!isDraft && !invoice.discount_pct && !invoice.discount_fixed ? ["discount_type", "discount_pct", "discount_fixed"] : []),
                ...(einv && !isNote(einv.docType) ? ["credit_reason"] : []),
              ]}
            />
          ),
        },
        {
          id: "lines",
          label: "Lines",
          count: lines.length,
          content: (
            <RelatedList
              title="Line items"
              emptyText="No line items."
              rows={lines}
              rowKey={(l) => l.id}
              columns={[
                { label: "Description", render: (l) => l.description },
                { label: "UOM", align: "center", cellStyle: { color: c.muted, fontSize: 12.5 }, render: (l) => l.uom ?? "" },
                { label: "Qty", align: "right", render: (l) => l.qty },
                { label: "Rate", align: "right", cellStyle: { color: c.muted }, render: (l) => inr(l.rate) },
                { label: "Amount", align: "right", cellStyle: { fontWeight: 500 }, render: (l) => inr(l.amount) },
              ]}
              footer={<div style={{ fontSize: 14, fontWeight: 700 }}>{einv ? <>Before VAT {inr(invoice.total)} · Incl. VAT {inr(payable)}</> : <>Total: {inr(invoice.total)}</>}</div>}
            />
          ),
        },
        ...(einv ? [{
          id: "zatca",
          label: "ZATCA",
          content: (
            <EinvoicePanel
              invoiceId={invoice.id}
              basePath={basePath}
              editable={isDraft && !zatcaLocked}
              docType={einv.docType}
              typeLocked={isNote(einv.docType) || invoice.einvoice_seq != null}
              ready={einv.ready}
              issues={einv.issues}
              accountHref={account ? ROUTES.account(account.id) : null}
              seq={invoice.einvoice_seq ?? null}
              original={originalInvoice ? { ref: originalInvoice.ref, href: ROUTES.invoice(originalInvoice.id) } : null}
              creditNotes={creditNotes}
              canCreditNote={!isNote(einv.docType) && (!isDraft || zatcaLocked) && invoice.status !== "cancelled" && creditNotes.length === 0}
              canDebitNote={!isNote(einv.docType) && (!isDraft || zatcaLocked) && invoice.status !== "cancelled" && !!zatcaStatus?.submits}
              zatca={zatcaStatus}
              locked={zatcaLocked}
              vatexOptions={zatcaStatus?.submits ? Object.entries(VATEX_CODES).map(([code, v]) => ({ code, category: v.category, label: `${code} ${v.reason}` })) : []}
              lines={lines.map((l, i) => ({
                id: l.id, label: l.sl_no ?? String(i + 1), description: l.description,
                vat_category: l.vat_category ?? null, vat_rate: l.vat_rate ?? null, vat_exemption_reason: l.vat_exemption_reason ?? null, vat_exemption_code: l.vat_exemption_code ?? null,
              }))}
              groups={einv.totals.groups.map((g) => ({
                label: g.category ? VAT_CATEGORY_LABEL[g.category].en : "Not set",
                rate: g.rate == null ? "" : `${g.rate}%`,
                taxable: money2(fromHalalas(g.taxable)),
                vat: money2(fromHalalas(g.vat)),
              }))}
              totals={{
                subtotal: money2(fromHalalas(einv.totals.subtotal)),
                discount: einv.totals.discount > 0 ? money2(fromHalalas(einv.totals.discount)) : null,
                taxable: money2(fromHalalas(einv.totals.taxableTotal)),
                vat: money2(fromHalalas(einv.totals.vatTotal)),
                grand: money2(fromHalalas(einv.totals.grandTotal)),
              }}
            />
          ),
        }] : []),
        {
          id: "payments",
          label: "Payments",
          count: payments.length,
          content: <RecordPaymentPanel invoiceId={invoice.id} status={invoice.status} balanceDue={balanceDue} payments={payments} allowed={mayReceive} />,
        },
        ...(canEmail ? [{
          id: "email",
          label: "Email",
          content: <EmailInvoicePanel invoiceId={invoice.id} invoiceRef={invoice.ref} closeHref={basePath} />,
        }] : []),
        { id: "activity", label: "Activity", content: <RecordActivity objectType="invoices" objectId={invoice.id} isAdmin={isAdmin} /> },
      ]}
      rail={
        <Card padding={14}>
          {account && (
            <>
              <CtxLabel>Account</CtxLabel>
              <Link href={ROUTES.account(account.id)} style={{ fontSize: 13, color: c.accent, textDecoration: "none", fontWeight: 600 }}>{account.name}</Link>
            </>
          )}
          {contact && (
            <>
              <CtxLabel>Contact</CtxLabel>
              <div style={{ fontSize: 13, color: c.ink }}>{contact.name}</div>
            </>
          )}
          {quote && (
            <>
              <CtxLabel>Linked quote</CtxLabel>
              <Link href={ROUTES.quotation(quote.id)} style={{ fontSize: 13, color: c.accent, textDecoration: "none", fontWeight: 600, fontFamily: "monospace" }}>
                {quote.ref}
              </Link>
            </>
          )}
          {workOrder && (
            <>
              <CtxLabel>Linked work order</CtxLabel>
              <Link href={ROUTES.workOrder(workOrder.id)} style={{ fontSize: 13, color: c.accent, textDecoration: "none", fontWeight: 600, fontFamily: "monospace" }}>
                {workOrder.ref}
              </Link>
            </>
          )}
          {serviceCase && (
            <>
              <CtxLabel>Linked case</CtxLabel>
              <Link href={ROUTES.case(serviceCase.id)} style={{ fontSize: 13, color: c.accent, textDecoration: "none", fontWeight: 600, fontFamily: "monospace" }}>
                {serviceCase.ref}
              </Link>
            </>
          )}
          {contract && (
            <>
              <CtxLabel>Linked contract</CtxLabel>
              <div style={{ fontSize: 13, color: c.ink, fontFamily: "monospace" }}>{contract.ref}</div>
            </>
          )}

          <CtxLabel>Dates</CtxLabel>
          <CtxRow label="Issued" value={fmtDate(invoice.issued_at)} />
          <CtxRow label="Due" value={fmtDate(invoice.due_date)} />
        </Card>
      }
    />
  );
}
