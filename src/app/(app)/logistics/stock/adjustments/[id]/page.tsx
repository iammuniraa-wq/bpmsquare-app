import { stockPage } from "@/lib/logistics/page";
import JournalForm from "@/components/logistics/JournalForm";

export default async function AdjustmentPage({ params }: { params: Promise<{ id: string }> }) {
  await stockPage();
  return <JournalForm id={(await params).id} />;
}
