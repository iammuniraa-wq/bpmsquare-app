import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import GlDetail from "@/components/finance/GlDetail";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import { financePage } from "@/lib/finance/page";
import { isDate, isUuid } from "@/lib/finance/server";
import { FIN_TIPS } from "@/lib/finance/tips";

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { admin, tenantId, books } = await financePage("ledger");
  if (!books || !isUuid(id)) notFound();
  const { data: acc } = await admin.from("fin_accounts").select("id, code, name, subtype, custom_data").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!acc) notFound();
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(sp.from) ? sp.from : today.slice(0, 8) + "01";
  const to = isDate(sp.to) ? sp.to : today;
  return (
    <>
      <TabTitle title={`${acc.code} ${acc.name}`} />
      <PageHeader title={`${acc.code} ${acc.name}`} info={FIN_TIPS.gl} />
      <GlDetail accountId={id} currency={books.base_currency} from={from} to={to} />
      <div style={{ marginTop: 14 }}><CustomFieldsSection objectType="fin_account" recordId={id} customData={(acc.custom_data as Record<string, unknown> | null) ?? null} patchUrl={`/api/finance/accounts/${id}`} /></div>
    </>
  );
}
