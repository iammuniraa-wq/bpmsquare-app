import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";
import { estimateRefOf } from "@/lib/estimator/lineEstimate";
import { flowCosting, type CostSource, type FlowCosting, type QuoteCostRow } from "./flowCost";
import type { FlowQuote } from "./flowServer";

/**
 * The quoted cost of a project's BOQ and where each cost came from: the estimate named on the line, or the RFQ line it was priced from. Read live
 * from the quote. Internal: call it only for a person who may open the quote and the estimates or RFQs; a source they may not open has no link.
 */
export async function loadFlowCosting(admin: SupabaseClient, tenantId: string, quote: FlowQuote | null, opts: { currency: string | null; estimates: boolean; rfqs: boolean }): Promise<FlowCosting | null> {
  if (quote?.type !== "standard_quote") return null; // only standard quote lines carry a cost (0278)
  const { data, error } = await admin.from("standard_quote_lines").select("*").eq("tenant_id", tenantId).eq("standard_quote_id", quote.id).order("sl_no").limit(500);
  if (error || !data?.length) return null;
  const rows = data as QuoteCostRow[];
  const refs = new Map(rows.flatMap((r) => { const ref = estimateRefOf(String(r.description ?? "")); return ref ? [[String(r.id), ref] as const] : []; }));
  const rfqLineIds = [...new Set(rows.map((r) => r.rfq_line_id).filter((x): x is string => typeof x === "string"))];
  const [est, rfqLines] = await Promise.all([
    refs.size ? admin.from("estimates").select("id, ref").eq("tenant_id", tenantId).in("ref", [...new Set(refs.values())]) : Promise.resolve({ data: [] }),
    rfqLineIds.length ? admin.from("rfq_lines").select("id, rfq_id").eq("tenant_id", tenantId).in("id", rfqLineIds) : Promise.resolve({ data: [] }),
  ]);
  const ofLine = (rfqLines.data ?? []) as { id: string; rfq_id: string }[];
  const rfqs = ofLine.length ? (await admin.from("rfqs").select("id, ref").eq("tenant_id", tenantId).in("id", [...new Set(ofLine.map((l) => l.rfq_id))])).data ?? [] : [];
  const estimateId = new Map(((est.data ?? []) as { id: string; ref: string }[]).map((e) => [e.ref, e.id]));
  const rfqById = new Map((rfqs as { id: string; ref: string | null }[]).map((r) => [r.id, r]));

  const sources = new Map<string, CostSource>();
  for (const r of rows) {
    const id = String(r.id), ref = refs.get(id);
    const rfq = rfqById.get(ofLine.find((l) => l.id === r.rfq_line_id)?.rfq_id ?? "");
    if (ref) { const e = estimateId.get(ref); sources.set(id, { kind: "estimate", ref, href: e && opts.estimates ? ROUTES.estimate(e) : null }); }
    else if (rfq) sources.set(id, { kind: "rfq", ref: rfq.ref ?? "RFQ", href: opts.rfqs ? ROUTES.rfq(rfq.id) : null });
  }
  return flowCosting(rows, { currency: opts.currency, sources });
}
