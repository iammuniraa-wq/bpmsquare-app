import { stockPage } from "@/lib/logistics/page";
import CountForm from "@/components/logistics/CountForm";

export default async function NewCountPage() {
  await stockPage();
  return <CountForm />;
}
