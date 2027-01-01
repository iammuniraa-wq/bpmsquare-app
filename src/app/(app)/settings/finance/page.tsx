import { Suspense } from "react";
import { redirect } from "next/navigation";
import SettingsPageHeader from "@/components/settings/SettingsPageHeader";
import FinanceSettingsClient from "@/components/finance/FinanceSettingsClient";
import { requireFeature } from "@/lib/tenant";
import { requireTenantUser } from "@/lib/supabase-server";

export default async function FinanceSettingsPage() {
  await requireFeature("finance");
  const { role } = await requireTenantUser();
  if (role !== "admin") redirect("/settings");
  return (
    <div>
      <SettingsPageHeader title="Finance" />
      <Suspense><FinanceSettingsClient /></Suspense>
    </div>
  );
}
