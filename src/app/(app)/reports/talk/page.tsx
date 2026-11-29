import { notFound } from "next/navigation";
import { getTenant, requireFeature } from "@/lib/tenant";
import { requireTenantUser } from "@/lib/supabase-server";
import { resolvePermissions, requireWorkcenterView, canEditWorkcenter, canViewWorkcenter } from "@/lib/permissions";
import PageHeader from "@/components/PageHeader";
import ReportsTabs from "../ReportsTabs";
import AskPanel from "../AskPanel";
import TalkThread from "@/components/talk/TalkThread";
import { talkStarters, talkV2On } from "@/lib/talk/starters";
import { featureAllowsSource } from "@/lib/talk/access";
import { LIST_SOURCES } from "@/lib/api/listSources";

export default async function TalkToDataPage() {
  await requireWorkcenterView("reports");
  await requireFeature("reports");

  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const [tenant, perms] = await Promise.all([
    getTenant(),
    resolvePermissions(supabase, tenantId, userId, role),
  ]);
  // Separately sold module -- a tenant without it gets a 404, not an inert page.
  if (tenant?.features?.ai_reports !== true) notFound();

  return (
    <>
      <PageHeader title="Analytics" subtitle="Talk to data — ask anything, get a live report" />
      <ReportsTabs showTalk />
      {talkV2On(tenant?.features) ? (
        <TalkThread
          canSave={canEditWorkcenter(perms, "reports")}
          starters={talkStarters((key) => !!LIST_SOURCES[key] && featureAllowsSource(tenant?.features, key) && canViewWorkcenter(perms, LIST_SOURCES[key].relatedWorkcenter))}
        />
      ) : (
        <AskPanel canSave={canEditWorkcenter(perms, "reports")} fullPage />
      )}
    </>
  );
}
