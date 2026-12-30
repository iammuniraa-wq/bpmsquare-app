import { stockPage } from "@/lib/logistics/page";
import TransferDetail from "@/components/logistics/TransferDetail";

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  await stockPage();
  return <TransferDetail id={(await params).id} />;
}
