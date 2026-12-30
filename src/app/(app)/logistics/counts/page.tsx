import { stockPage } from "@/lib/logistics/page";
import CountList from "@/components/logistics/CountList";

export default async function CountsPage() {
  await stockPage();
  return <CountList />;
}
