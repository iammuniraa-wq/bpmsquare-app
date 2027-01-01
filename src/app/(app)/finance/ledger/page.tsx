import { Suspense } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import LedgerClient from "@/components/finance/LedgerClient";
import { financePage } from "@/lib/finance/page";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function LedgerPage() {
  const { books, pending, controller, role } = await financePage("ledger");
  return (
    <>
      <TabTitle title="Ledger" />
      <PageHeader title="Ledger" info={FIN_TIPS.entries} />
      {pending ? <EmptyState title="A database update is needed" /> : !books ? <EmptyState title="The books are not set up yet" /> : <Suspense><LedgerClient currency={books.base_currency} controller={controller} admin={role === "admin"} /></Suspense>}
    </>
  );
}
