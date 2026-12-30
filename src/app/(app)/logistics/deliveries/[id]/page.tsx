import { Suspense } from "react";
import { outboundPage } from "@/lib/logistics/page";
import DeliveryDetail from "@/components/logistics/DeliveryDetail";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";

export default async function DeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  await outboundPage();
  const { id } = await params;
  return (
    <>
      <Suspense fallback={null}>
        <DeliveryDetail id={id} />
      </Suspense>
      <NovaTimelineSlot objectType="deliveries" objectId={id} />
    </>
  );
}
