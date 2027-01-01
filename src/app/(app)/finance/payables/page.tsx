import { Suspense } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import PayablesClient from "@/components/finance/PayablesClient";
import { financePage } from "@/lib/finance/page";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function PayablesPage() {
  const { books, pending } = await financePage("payables");
  return (
    <>
      <TabTitle title="Payables" />
      <PageHeader title="Payables" info={FIN_TIPS.bill} />
      {pending ? <EmptyState title="A database update is needed" /> : !books ? <EmptyState title="The books are not set up yet" /> : <Suspense><PayablesClient currency={books.base_currency} /></Suspense>}
    </>
  );
}
