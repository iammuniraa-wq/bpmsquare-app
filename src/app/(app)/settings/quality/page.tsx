import { redirect } from "next/navigation";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { ROUTES } from "@/lib/constants";
import { tenantHasFeature } from "@/lib/tenant";
import SettingsPageHeader from "@/components/settings/SettingsPageHeader";
import IconChip from "@/components/ui/IconChip";
import { Clipboard } from "@/components/Icons";
import QualitySettingsClient from "./QualitySettingsClient";

/** Settings > Quality: stages, the hold on a failed test, who approves an NCR, the customer's answer codes and two lists. */
export default async function QualitySettingsPage() {
  let tenantId: string, role: string;
  try {
    ({ tenantId, role } = await requireTenantUser());
  } catch {
    redirect(ROUTES.settings);
  }
  if (role! !== "admin" || !(await tenantHasFeature(createAdminSupabase(), tenantId!, "quality"))) redirect(ROUTES.settings);
  return (
    <>
      <SettingsPageHeader title="Quality" subtitle="Stages, NCR approval and customer answer codes." icon={<IconChip tone="info"><Clipboard size={18} /></IconChip>} />
      <QualitySettingsClient />
    </>
  );
}
