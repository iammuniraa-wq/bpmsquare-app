import { Suspense } from "react";
import { stockPage } from "@/lib/logistics/page";
import CountDetail from "@/components/logistics/CountDetail";

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  await stockPage();
  return <Suspense><CountDetail id={(await params).id} /></Suspense>;
}
