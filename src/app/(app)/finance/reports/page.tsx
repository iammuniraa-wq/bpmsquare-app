import { Suspense } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import FinanceReports from "@/components/finance/FinanceReports";
import { financePage } from "@/lib/finance/page";

export default async function ReportsPage() {
  const { books, pending } = await financePage("ledger");
  return (
    <>
      <TabTitle title="Finance reports" />
      <PageHeader title="Reports" />
      {pending ? <EmptyState title="A database update is needed" /> : !books ? <EmptyState title="The books are not set up yet" /> : <Suspense><FinanceReports currency={books.base_currency} /></Suspense>}
    </>
  );
}
