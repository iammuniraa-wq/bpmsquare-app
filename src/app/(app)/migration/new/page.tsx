import { Suspense } from "react";
import { requireMigrationPage } from "@/migration/host/page";
import { NewMigration } from "@/migration/ui";

export default async function NewMigrationPage() {
  await requireMigrationPage();
  return <Suspense><NewMigration /></Suspense>;
}
