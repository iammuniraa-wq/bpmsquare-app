import NcrScreen from "@/components/quality/NcrScreen";
import TextLink from "@/components/ui/TextLink";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";

export default async function QualityNcrPage({ params }: { params: Promise<{ id: string }> }) {
  await requireWorkcenterView("quality");
  await requireFeature("quality");
  const { id } = await params;
  return (
    <>
      <TextLink href={`${ROUTES.quality}?tab=ncrs`}>← All NCRs</TextLink>
      <NcrScreen id={id} />
    </>
  );
}
