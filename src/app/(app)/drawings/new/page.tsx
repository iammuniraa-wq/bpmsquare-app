import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterEdit } from "@/lib/permissions";
import NewDrawingForm from "@/components/drawings/NewDrawingForm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ?project=<id> (from a project's Drawings tab) offers that project; the form only accepts it if it is one of the workspace's own projects.
export default async function NewDrawingPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  await requireWorkcenterEdit("drawing_register");
  await requireFeature("drawing_register");
  const { project } = await searchParams;
  return <NewDrawingForm projectId={project && UUID.test(project) ? project : null} />;
}
