import { outboundPage } from "@/lib/logistics/page";
import DeliveryNew from "@/components/logistics/DeliveryNew";

export default async function NewDeliveryPage() {
  await outboundPage();
  return <DeliveryNew />;
}
