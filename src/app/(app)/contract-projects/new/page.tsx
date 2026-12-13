import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import NewContractProjectForm from "./NewContractProjectForm";

/** New contract project by hand (the usual way in is "Create contract project" on an awarded tender). */
export default async function NewContractProjectPage({ searchParams }: { searchParams: Promise<{ account_id?: string }> }) {
  await requireWorkcenterView("contract_projects");
  await requireFeature("contract_projects");
  const { tenantId } = await requireTenantUser();
  const { data: accounts } = await createAdminSupabase().from("accounts").select("id, name").eq("tenant_id", tenantId).order("name");
  const list = (accounts ?? []) as { id: string; name: string }[];
  // Opened from an account's New menu: the customer is chosen already, but only if it is one of this workspace's accounts.
  const { account_id } = await searchParams;
  const initialAccountId = account_id && list.some((a) => a.id === account_id) ? account_id : "";
  return <NewContractProjectForm accounts={list} initialAccountId={initialAccountId} />;
}
