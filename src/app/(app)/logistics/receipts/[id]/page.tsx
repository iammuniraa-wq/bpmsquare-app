import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import { inboundPage } from "@/lib/logistics/page";
import ReceiptDetail from "@/components/logistics/ReceiptDetail";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  await inboundPage();
  const { id } = await params;
  return (
    <>
      <ReceiptDetail id={id} />
      <DocumentFlowSlot kind="goods_receipt" id={id} />
      <NovaTimelineSlot objectType="goods_receipts" objectId={id} />
    </>
  );
}
