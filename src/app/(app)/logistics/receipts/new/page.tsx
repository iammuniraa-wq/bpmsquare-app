import { inboundPage } from "@/lib/logistics/page";
import ReceiptNew from "@/components/logistics/ReceiptNew";

export default async function NewReceiptPage() {
  await inboundPage();
  return <ReceiptNew />;
}
