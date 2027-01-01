import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import ReceiptForm from "@/components/finance/ReceiptForm";
import { financePage } from "@/lib/finance/page";
import { isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

// Record receipt, or with ?direction=out pay a supplier. ?party=, ?invoice= and ?bill= come from the invoice page, the bill
// page and the receivables and payables panels; each is checked against the workspace before it is shown.
export default async function NewReceiptPage({ searchParams }: { searchParams: Promise<{ party?: string; invoice?: string; bill?: string; direction?: string }> }) {
  const sp = await searchParams;
  const out = sp.direction === "out";
  const title = out ? "Pay supplier" : "Record receipt";
  const { admin, tenantId, books, pending } = await financePage(out ? "payables" : "receivables");
  if (pending || !books) return <><TabTitle title={title} /><PageHeader title={title} /><EmptyState title={pending ? "A database update is needed" : "The books are not set up yet"} /></>;
  let party: { id: string; name: string } | null = null;
  let docId: string | null = null;
  if (!out && isUuid(sp.invoice)) {
    const { data } = await admin.from("invoices").select("id, account_id").eq("tenant_id", tenantId).eq("id", sp.invoice!).maybeSingle();
    if (data) { docId = data.id; sp.party = (data as { account_id: string }).account_id; }
  }
  if (out && isUuid(sp.bill)) {
    const { data } = await admin.from("supplier_bills").select("id, supplier_id").eq("tenant_id", tenantId).eq("id", sp.bill!).maybeSingle();
    if (data) { docId = data.id; sp.party = (data as { supplier_id: string }).supplier_id; }
  }
  if (isUuid(sp.party)) {
    const { data } = await admin.from(out ? "suppliers" : "accounts").select("id, name").eq("tenant_id", tenantId).eq("id", sp.party!).maybeSingle();
    party = (data as { id: string; name: string } | null) ?? null;
  }
  return (
    <>
      <TabTitle title={title} />
      <PageHeader title={title} info={out ? FIN_TIPS.supplierPayment : FIN_TIPS.receipt} />
      <ReceiptForm currency={books.base_currency} partyId={party?.id ?? null} partyName={party?.name ?? null} invoiceId={docId} out={out} />
    </>
  );
}
