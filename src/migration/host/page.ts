import "server-only";
import { redirect } from "next/navigation";
import { requireTenantUser } from "@/lib/supabase-server";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";

/** Page guard: module on, menu right, admin. */
export async function requireMigrationPage(): Promise<void> {
  await requireWorkcenterView("migration");
  await requireFeature("data_migration");
  const { role } = await requireTenantUser();
  if (role !== "admin") redirect("/dashboard");
}
