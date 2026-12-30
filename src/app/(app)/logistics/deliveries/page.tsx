import { Suspense } from "react";
import { outboundPage } from "@/lib/logistics/page";
import DeliveryList from "@/components/logistics/DeliveryList";

export default async function DeliveriesPage() {
  await outboundPage();
  return (
    <Suspense fallback={null}>
      <DeliveryList />
    </Suspense>
  );
}
