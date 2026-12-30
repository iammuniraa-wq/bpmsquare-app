import { stockPage } from "@/lib/logistics/page";
import TransferForm from "@/components/logistics/TransferForm";

export default async function NewTransferPage() {
  await stockPage();
  return <TransferForm />;
}
