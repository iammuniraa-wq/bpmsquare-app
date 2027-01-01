import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import BillView from "@/components/finance/BillView";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import { financePage } from "@/lib/finance/page";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { admin, tenantId, books, controller } = await financePage("payables");
  if (!books) notFound();
  const { data: row } = await admin.from("supplier_bills").select("ref, kind, custom_data").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!row) notFound();
  const r = row as { ref: string; kind: string; custom_data: Record<string, unknown> | null };
  const fin = await invoiceFinance(admin, tenantId);
  return (
    <>
      <TabTitle title={r.ref} />
      <PageHeader title={r.ref} info={r.kind === "credit" ? FIN_TIPS.credit : FIN_TIPS.bill} />
      <div style={{ marginBottom: 14 }}><DocumentFlowSlot kind="supplier_bill" id={id} /></div>
      <BillView id={id} currency={books.base_currency} controller={controller} vatOn={fin.vat} />
      <div style={{ marginTop: 14 }}><CustomFieldsSection objectType="supplier_bill" recordId={id} customData={r.custom_data ?? null} patchUrl={`/api/finance/supplier-bills/${id}`} /></div>
      <NovaTimelineSlot objectType="supplier_bills" objectId={id} />
    </>
  );
}
