import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import ReceiptForm from "@/components/finance/ReceiptForm";
import { financePage } from "@/lib/finance/page";
import { isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

// Record receipt. ?party= and ?invoice= come from the invoice page and the receivables panel; both are checked against the
// workspace before they are shown.
export default async function NewReceiptPage({ searchParams }: { searchParams: Promise<{ party?: string; invoice?: string }> }) {
  const sp = await searchParams;
  const { admin, tenantId, books, pending } = await financePage("receivables");
  if (pending || !books) return <><TabTitle title="Record receipt" /><PageHeader title="Record receipt" /><EmptyState title={pending ? "A database update is needed" : "The books are not set up yet"} /></>;
  let party: { id: string; name: string } | null = null;
  let invoiceId: string | null = null;
  if (isUuid(sp.invoice)) {
    const { data } = await admin.from("invoices").select("id, account_id").eq("tenant_id", tenantId).eq("id", sp.invoice!).maybeSingle();
    if (data) { invoiceId = data.id; sp.party = (data as { account_id: string }).account_id; }
  }
  if (isUuid(sp.party)) {
    const { data } = await admin.from("accounts").select("id, name").eq("tenant_id", tenantId).eq("id", sp.party!).maybeSingle();
    party = (data as { id: string; name: string } | null) ?? null;
  }
  return (
    <>
      <TabTitle title="Record receipt" />
      <PageHeader title="Record receipt" info={FIN_TIPS.receipt} />
      <ReceiptForm currency={books.base_currency} partyId={party?.id ?? null} partyName={party?.name ?? null} invoiceId={invoiceId} />
    </>
  );
}
