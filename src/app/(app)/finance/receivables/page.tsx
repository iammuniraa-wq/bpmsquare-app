import { Suspense } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import ReceivablesClient from "@/components/finance/ReceivablesClient";
import { financePage } from "@/lib/finance/page";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function ReceivablesPage() {
  const { books, pending, controller } = await financePage("receivables");
  return (
    <>
      <TabTitle title="Receivables" />
      <PageHeader title="Receivables" info={FIN_TIPS.ageing} />
      {pending ? <EmptyState title="A database update is needed" /> : !books ? <EmptyState title="The books are not set up yet" /> : <Suspense><ReceivablesClient currency={books.base_currency} controller={controller} /></Suspense>}
    </>
  );
}
