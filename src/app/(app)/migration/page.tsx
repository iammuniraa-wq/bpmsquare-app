import { Suspense } from "react";
import { requireMigrationPage } from "@/migration/host/page";
import { MigrationList } from "@/migration/ui";

export default async function MigrationPage() {
  await requireMigrationPage();
  return <Suspense><MigrationList /></Suspense>;
}
