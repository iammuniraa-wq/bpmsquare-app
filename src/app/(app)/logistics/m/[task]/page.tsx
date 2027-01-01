import { notFound } from "next/navigation";
import MobileReceive from "@/components/logistics/mobile/Receive";
import MobilePutAway from "@/components/logistics/mobile/PutAway";
import MobilePick from "@/components/logistics/mobile/Pick";
import MobilePack from "@/components/logistics/mobile/Pack";
import MobileCount from "@/components/logistics/mobile/Count";
import { mobileTasks } from "@/lib/logistics/mobilePage";

const TASKS = { receive: MobileReceive, putaway: MobilePutAway, pick: MobilePick, pack: MobilePack, count: MobileCount };

export default async function LogisticsMobileTaskPage({ params }: { params: Promise<{ task: string }> }) {
  const { task } = await params;
  const allowed = await mobileTasks();
  if (!(task in TASKS) || !allowed.includes(task)) notFound();
  const Task = TASKS[task as keyof typeof TASKS];
  return <Task />;
}
