import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import PaymentView from "@/components/finance/PaymentView";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import { financePage } from "@/lib/finance/page";
import { isUuid, paymentArea } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const first = await financePage("any");
  if (!first.books) notFound();
  const { data: row } = await first.admin.from("fin_payments").select("ref, custom_data, direction").eq("tenant_id", first.tenantId).eq("id", id).maybeSingle();
  if (!row) notFound();
  const r = row as { ref: string; custom_data: Record<string, unknown> | null; direction: string };
  // A receipt belongs to Receivables and a supplier payment to Payables: the person needs that area, not just any.
  const { controller } = await financePage(paymentArea(r.direction));
  return (
    <>
      <TabTitle title={r.ref} />
      <PageHeader title={r.ref} info={r.direction === "out" ? FIN_TIPS.supplierPayment : FIN_TIPS.receipt} />
      <PaymentView id={id} controller={controller} />
      <div style={{ marginTop: 14 }}><CustomFieldsSection objectType="fin_payment" recordId={id} customData={r.custom_data ?? null} patchUrl={`/api/finance/payments/${id}`} /></div>
      <div style={{ marginTop: 14 }}><DocumentFlowSlot kind="payment" id={id} /></div>
      <NovaTimelineSlot objectType="fin_payments" objectId={id} />
    </>
  );
}
