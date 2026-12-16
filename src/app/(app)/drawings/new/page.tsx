import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterEdit } from "@/lib/permissions";
import NewDrawingForm from "@/components/drawings/NewDrawingForm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ?deal=<id> files it on a deal, ?line=<id> on a line of the project's BOQ (the project flow).
// ?project=<id> (from a project's Drawings tab) offers that project; the form only accepts it if it is one of the workspace's own projects.
export default async function NewDrawingPage({ searchParams }: { searchParams: Promise<{ project?: string; deal?: string; line?: string }> }) {
  await requireWorkcenterEdit("drawing_register");
  await requireFeature("drawing_register");
  const { project, deal, line } = await searchParams;
  const id = (v: string | undefined) => (v && UUID.test(v) ? v : null);
  return <NewDrawingForm projectId={id(project)} dealId={id(deal)} boqLineId={id(line)} />;
}
