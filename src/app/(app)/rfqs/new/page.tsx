import Link from "next/link";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { c } from "@/lib/theme";
import Card from "@/components/ui/Card";
import PageHeader from "@/components/PageHeader";
import { ROUTES } from "@/lib/constants";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import NewRfqForm from "./NewRfqForm";

export default async function NewRfqPage({ searchParams }: { searchParams: Promise<{ account_id?: string }> }) {
  await requireWorkcenterView("rfqs");
  await requireFeature("rfq");
  // Opened from an account's New menu: the account is named on the form for the buyer only. Suppliers never see the customer.
  const { account_id } = await searchParams;
  let accountName: string | null = null;
  if (account_id && /^[0-9a-f-]{36}$/i.test(account_id)) {
    const { tenantId } = await requireTenantUser();
    const { data } = await createAdminSupabase().from("accounts").select("name").eq("id", account_id).eq("tenant_id", tenantId).maybeSingle();
    accountName = (data as { name: string } | null)?.name ?? null;
  }
  return (
    <>
      <div style={{ marginBottom: 8 }}>
        <Link href={ROUTES.rfqs} style={{ fontSize: 11.5, color: c.muted, textDecoration: "none" }}>← All RFQs</Link>
      </div>
      <PageHeader title="New RFQ" subtitle="Ask suppliers for a price on items you can't price yet. Each supplier gets their own email, reply link and reply sheet." />
      <div style={{ maxWidth: 920 }}>
        <Card padding={16}>
          <NewRfqForm accountName={accountName} />
        </Card>
      </div>
    </>
  );
}
