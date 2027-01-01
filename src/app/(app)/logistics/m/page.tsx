import { redirect } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import MobileHome from "@/components/logistics/mobile/Home";
import { mobileTasks } from "@/lib/logistics/mobilePage";

export default async function LogisticsMobilePage() {
  const allowed = await mobileTasks();
  if (allowed.length === 0) redirect("/");
  return (
    <>
      <PageHeader title="Warehouse tasks" />
      <MobileHome allowed={allowed} />
    </>
  );
}
