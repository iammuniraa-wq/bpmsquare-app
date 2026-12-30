import { Suspense } from "react";
import { stockPage } from "@/lib/logistics/page";
import TransferList from "@/components/logistics/TransferList";

export default async function TransfersPage() {
  await stockPage();
  return <Suspense><TransferList /></Suspense>;
}
