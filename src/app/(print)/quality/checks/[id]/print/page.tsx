import { notFound } from "next/navigation";
import QualityPrint from "@/components/quality/QualityPrint";
import { getTenant } from "@/lib/tenant";
import { rfiPrint } from "@/lib/quality/printData";
import { openQualityRequest } from "@/lib/quality/server";

// The printed Request for inspection for a signed-in member with the Quality grant; another workspace's id is simply not found.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [gate, tenant] = await Promise.all([openQualityRequest(), getTenant()]);
  if (!gate.ok || !tenant) notFound();
  const data = await rfiPrint(gate.req, id);
  if (!data) notFound();
  return (
    <QualityPrint pdfHref={`/api/quality/checks/${id}/pdf`} title="Request for inspection" refNo={data.refNo} blocks={data.blocks}
      company={{ name: tenant.name, ...(tenant.company_info ?? {}) }} logoUrl={tenant.logo_url ?? null} />
  );
}
