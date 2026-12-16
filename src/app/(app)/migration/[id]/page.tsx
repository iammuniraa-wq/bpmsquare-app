import { Suspense } from "react";
import { requireMigrationPage } from "@/migration/host/page";
import { ProjectScreen } from "@/migration/ui";

export default async function MigrationProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireMigrationPage();
  return <Suspense><ProjectScreen id={id} /></Suspense>;
}
