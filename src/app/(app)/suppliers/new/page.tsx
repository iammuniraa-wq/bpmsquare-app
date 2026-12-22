import { requireTenantUser } from "@/lib/supabase-server";
import NewSupplierForm from "./NewSupplierForm";

export default async function NewSupplierPage() {
  const { supabase, tenantId } = await requireTenantUser();
  // 0290 pending: the column is not there, so the field is not offered.
  const { error } = await supabase.from("suppliers").select("address").eq("tenant_id", tenantId).limit(1);
  return <NewSupplierForm hasAddress={!error} />;
}
