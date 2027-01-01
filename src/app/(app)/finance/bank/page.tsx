import { Suspense } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import BankClient from "@/components/finance/BankClient";
import { financePage } from "@/lib/finance/page";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function BankPage() {
  const { books, pending } = await financePage("bank");
  return (
    <>
      <TabTitle title="Bank" />
      <PageHeader title="Bank" info={FIN_TIPS.reconcile} />
      {pending ? <EmptyState title="A database update is needed" /> : !books ? <EmptyState title="The books are not set up yet" /> : <Suspense><BankClient currency={books.base_currency} /></Suspense>}
    </>
  );
}
