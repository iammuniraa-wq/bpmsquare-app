import { Suspense } from "react";
import { redirect } from "next/navigation";
import SettingsPageHeader from "@/components/settings/SettingsPageHeader";
import { requireFeature } from "@/lib/tenant";
import { requireTenantUser } from "@/lib/supabase-server";
import LogisticsSettingsClient from "./LogisticsSettingsClient";

export default async function LogisticsSettingsPage() {
  await requireFeature("logistics");
  const { role } = await requireTenantUser();
  if (role !== "admin") redirect("/settings");
  return (
    <div>
      <SettingsPageHeader title="Logistics" />
      <Suspense><LogisticsSettingsClient /></Suspense>
    </div>
  );
}
