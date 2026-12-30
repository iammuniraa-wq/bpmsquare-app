import { Suspense } from "react";
import { inboundPage } from "@/lib/logistics/page";
import ReceiptList from "@/components/logistics/ReceiptList";

export default async function ReceiptsPage() {
  await inboundPage();
  return <Suspense><ReceiptList /></Suspense>;
}
