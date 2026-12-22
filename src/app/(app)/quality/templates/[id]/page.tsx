import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TextLink from "@/components/ui/TextLink";
import TemplateEditor from "@/components/quality/TemplateEditor";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { failureOf, loadOne, openQualityRequest, TEMPLATE_COLS } from "@/lib/quality/server";
import type { QualityTemplate } from "@/lib/types";

/** One checklist template ("new" makes one). Read-only for anyone who is not a workspace admin. */
export default async function QualityTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  await requireWorkcenterView("quality");
  await requireFeature("quality");
  const gate = await openQualityRequest();
  if (!gate.ok) notFound();
  const { id } = await params;
  const isNew = id === "new";
  const canEdit = gate.req.role === "admin" && gate.req.canEdit;
  if (isNew && !canEdit) notFound();
  let template: QualityTemplate | null = null;
  if (!isNew) {
    try {
      template = await loadOne<QualityTemplate>(gate.req.admin, gate.req.tenantId, "quality_templates", TEMPLATE_COLS, id);
    } catch (e) {
      return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>{failureOf(e).error}</p>;
    }
    if (!template) notFound();
  }
  return (
    <>
      <TextLink href={`${ROUTES.quality}?tab=templates`}>← All templates</TextLink>
      <PageHeader title={template?.name ?? "New template"} subtitle={template ? `Version ${template.version}` : undefined} />
      <TemplateEditor template={template} canEdit={canEdit} />
    </>
  );
}
