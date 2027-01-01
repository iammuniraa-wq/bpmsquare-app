import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import PaymentView from "@/components/finance/PaymentView";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import { financePage } from "@/lib/finance/page";
import { isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { admin, tenantId, books, controller } = await financePage("receivables");
  if (!books) notFound();
  const { data: row } = await admin.from("fin_payments").select("ref, custom_data").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!row) notFound();
  const r = row as { ref: string; custom_data: Record<string, unknown> | null };
  return (
    <>
      <TabTitle title={r.ref} />
      <PageHeader title={r.ref} info={FIN_TIPS.receipt} />
      <PaymentView id={id} controller={controller} />
      <div style={{ marginTop: 14 }}><CustomFieldsSection objectType="fin_payment" recordId={id} customData={r.custom_data ?? null} patchUrl={`/api/finance/payments/${id}`} /></div>
      <NovaTimelineSlot objectType="fin_payments" objectId={id} />
    </>
  );
}
