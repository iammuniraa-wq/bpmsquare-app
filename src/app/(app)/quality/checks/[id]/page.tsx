import CheckScreen from "@/components/quality/CheckScreen";
import TextLink from "@/components/ui/TextLink";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";

export default async function QualityCheckPage({ params }: { params: Promise<{ id: string }> }) {
  await requireWorkcenterView("quality");
  await requireFeature("quality");
  const { id } = await params;
  return (
    <>
      <TextLink href={`${ROUTES.quality}?tab=checks`}>← All checks</TextLink>
      <CheckScreen id={id} />
    </>
  );
}
