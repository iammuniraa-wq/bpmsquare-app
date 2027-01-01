import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import JournalForm from "@/components/finance/JournalForm";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import { financePage } from "@/lib/finance/page";
import { loadJournal, tenantEntities } from "@/lib/finance/journalServer";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function JournalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { admin, tenantId, userId, books, controller } = await financePage("ledger");
  if (!books) notFound();
  const row = await loadJournal(admin, tenantId, id);
  if (!row) notFound();
  return (
    <>
      <TabTitle title={row.ref} />
      <PageHeader title={row.ref} info={FIN_TIPS.journal} />
      <JournalForm id={id} currency={books.base_currency} controller={controller} me={userId} entities={await tenantEntities(admin, tenantId)} />
      <div style={{ marginTop: 14 }}><CustomFieldsSection objectType="fin_journal" recordId={id} customData={(row.custom_data as Record<string, unknown> | null) ?? null} patchUrl={`/api/finance/journals/${id}`} /></div>
      <NovaTimelineSlot objectType="fin_journals" objectId={id} />
    </>
  );
}
