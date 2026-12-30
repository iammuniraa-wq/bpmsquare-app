import { stockPage } from "@/lib/logistics/page";
import JournalForm from "@/components/logistics/JournalForm";

export default async function NewAdjustmentPage() {
  await stockPage();
  return <JournalForm />;
}
