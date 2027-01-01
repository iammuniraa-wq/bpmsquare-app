import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import BillForm from "@/components/finance/BillForm";
import { financePage } from "@/lib/finance/page";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

// New supplier bill. ?po= comes from the purchase order page; the order is checked against the workspace by the prefill route.
export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ po?: string }> }) {
  const sp = await searchParams;
  const { admin, tenantId, books, pending } = await financePage("payables");
  if (pending || !books) return <><TabTitle title="New bill" /><PageHeader title="New bill" /><EmptyState title={pending ? "A database update is needed" : "The books are not set up yet"} /></>;
  const fin = await invoiceFinance(admin, tenantId);
  return (
    <>
      <TabTitle title="New bill" />
      <PageHeader title="New bill" info={FIN_TIPS.bill} />
      <BillForm poId={isUuid(sp.po) ? sp.po : null} currency={books.base_currency} vatOn={fin.vat} />
    </>
  );
}
