import { Suspense } from "react";
import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import QualityScreen from "@/components/quality/QualityScreen";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { isMissingSchema, needsUpdate, openQualityRequest } from "@/lib/quality/server";

// Quality workcenter (0291): Today, checks, tests, NCRs and templates. Hidden unless the workspace has the module.

export default async function QualityPage() {
  await requireWorkcenterView("quality");
  await requireFeature("quality");
  const gate = await openQualityRequest();
  if (!gate.ok) notFound();
  const probe = await gate.req.admin.from("quality_checks").select("id").eq("tenant_id", gate.req.tenantId).limit(1);
  return (
    <>
      <PageHeader title="Quality" />
      {probe.error
        ? <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>{isMissingSchema(probe.error) ? needsUpdate().error : "Quality could not be read. Try again in a moment."}</p>
        : <Suspense><QualityScreen canEdit={gate.req.canEdit} /></Suspense>}
    </>
  );
}
