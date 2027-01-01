import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import EmptyState from "@/components/ui/EmptyState";
import JournalForm from "@/components/finance/JournalForm";
import { financePage } from "@/lib/finance/page";
import { tenantEntities } from "@/lib/finance/journalServer";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function NewJournalPage() {
  const { admin, tenantId, userId, books, controller } = await financePage("ledger");
  if (!books || books.owner === "erp") return <EmptyState title="The books are not kept here" />;
  return (
    <>
      <TabTitle title="New journal" />
      <PageHeader title="New journal" info={FIN_TIPS.journal} />
      <JournalForm currency={books.base_currency} controller={controller} me={userId} entities={await tenantEntities(admin, tenantId)} />
    </>
  );
}
