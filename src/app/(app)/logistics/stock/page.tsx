import { Suspense } from "react";
import { stockPage } from "@/lib/logistics/page";
import StockClient from "@/components/logistics/StockClient";

export default async function StockPage() {
  await stockPage();
  return <Suspense><StockClient /></Suspense>;
}
