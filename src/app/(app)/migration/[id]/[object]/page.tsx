import { notFound } from "next/navigation";
import { Suspense } from "react";
import { OBJECT_IDS, type ObjectId } from "@/migration/contract";
import { requireMigrationPage } from "@/migration/host/page";
import { ObjectScreen } from "@/migration/ui";

export default async function MigrationObjectPage({ params }: { params: Promise<{ id: string; object: string }> }) {
  const { id, object } = await params;
  await requireMigrationPage();
  if (!(OBJECT_IDS as readonly string[]).includes(object)) notFound();
  return <Suspense><ObjectScreen id={id} object={object as ObjectId} /></Suspense>;
}
