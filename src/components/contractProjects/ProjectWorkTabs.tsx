import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import StatusPill from "@/components/ui/StatusPill";
import CreateRfqButton from "@/components/rfq/CreateRfqButton";
import { STATUS_LABEL } from "@/lib/drawings/types";
import { RFQ_STATUS_LABEL } from "@/lib/rfq/types";
import { estimateRefOf, stripEstimateTag } from "@/lib/estimator/lineEstimate";

// The project's own engineering and costing: its drawings, and the estimates and RFQs started from it. Every read names the tenant
// (service-role client) and the project, so a project id from another workspace finds nothing.

type Row = { id: string; href: string; ref: string | null; title: string; status: string; tone: "blue" | "green" | "amber" | "purple" };
const PENDING_CODES = new Set(["42703", "PGRST204", "22P02", "23514"]);

function List({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) return <div style={{ fontSize: 14, color: c.muted, padding: "10px 0" }}>{empty}</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {rows.map((r) => (
        <Link key={r.id} href={r.href} style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, borderBottom: `1px solid ${c.line}`, color: c.ink, textDecoration: "none", fontSize: 14 }}>
          <b style={{ minWidth: 90, fontVariantNumeric: "tabular-nums" }}>{r.ref ?? "—"}</b>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title}</span>
          <StatusPill label={r.status} tone={r.tone} />
        </Link>
      ))}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ padding: 16, borderRadius: 16, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, fontSize: 16, flex: 1 }}>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const btn: React.CSSProperties = { minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 16px", borderRadius: 12, background: c.accent, color: "#fff", fontWeight: 600, fontSize: 14, textDecoration: "none" };

export async function ProjectDrawings({ admin, tenantId, projectId, canCreate }: { admin: SupabaseClient; tenantId: string; projectId: string; canCreate: boolean }) {
  const { data } = await admin.from("drawings").select("id, ref, drawing_no, title, current_rev_id").eq("tenant_id", tenantId).eq("project_id", projectId).is("archived_at", null).order("drawing_no").limit(500);
  const drawings = (data ?? []) as { id: string; ref: string | null; drawing_no: string; title: string; current_rev_id: string | null }[];
  const revIds = drawings.map((d) => d.current_rev_id).filter((x): x is string => !!x);
  const revs = revIds.length ? ((await admin.from("drawing_revisions").select("id, rev_label, status").eq("tenant_id", tenantId).in("id", revIds)).data ?? []) as { id: string; rev_label: string; status: keyof typeof STATUS_LABEL }[] : [];
  const byId = new Map(revs.map((r) => [r.id, r]));
  // Until a revision is released the drawing has no current one: show the revision being worked on.
  const without = drawings.filter((d) => !d.current_rev_id).map((d) => d.id);
  const open = without.length ? ((await admin.from("drawing_revisions").select("id, drawing_id, rev_label, status").eq("tenant_id", tenantId).in("drawing_id", without).in("status", ["draft", "in_review"])).data ?? []) as { id: string; drawing_id: string; rev_label: string; status: keyof typeof STATUS_LABEL }[] : [];
  const openBy = new Map(open.map((r) => [r.drawing_id, r]));
  const rows: Row[] = drawings.map((d) => {
    const r = d.current_rev_id ? byId.get(d.current_rev_id) : openBy.get(d.id);
    return { id: d.id, href: ROUTES.drawing(d.id), ref: d.drawing_no, title: d.title, status: r ? `${r.rev_label} · ${STATUS_LABEL[r.status] ?? r.status}` : "No revision", tone: r?.status === "released" ? "green" : r?.status === "in_review" ? "amber" : "blue" };
  });
  return (
    <Section title={`Drawings${rows.length ? ` · ${rows.length}` : ""}`} action={canCreate ? <Link href={`${ROUTES.drawingNew}?project=${projectId}`} style={btn} data-guide="project.drawing.new">New drawing</Link> : undefined}>
      <List rows={rows} empty="No drawings for this project yet." />
    </Section>
  );
}

// The BOQ: what the client bought, read from the quote the project was made from, with each line's price source. Read-only here; the
// quote stays the record of what was sold. The estimates and RFQs of the project sit under it.
export async function ProjectBoq({ admin, tenantId, quote, currency, children }: {
  admin: SupabaseClient; tenantId: string; quote: { type: "standard_quote" | "quotation"; id: string; ref: string | null } | null; currency: string; children?: React.ReactNode;
}) {
  type Line = { id: string; sl_no: string | null; description: string | null; uom: string | null; qty: number | string | null; rate: number | string | null; amount: number | string | null; rfq_line_id?: string | null };
  let lines: Line[] = [];
  if (quote) {
    const q = quote.type === "standard_quote"
      ? admin.from("standard_quote_lines").select("*").eq("tenant_id", tenantId).eq("standard_quote_id", quote.id)
      : admin.from("quote_lines").select("*").eq("tenant_id", tenantId).eq("quote_id", quote.id);
    const { data } = await q.order("sl_no").limit(500);
    lines = (data ?? []) as Line[];
  }
  const money = new Intl.NumberFormat("en", { style: "currency", currency: currency || "SAR", maximumFractionDigits: 0 });
  const num = (v: unknown) => Number(v ?? 0) || 0;
  const total = lines.reduce((a, l) => a + num(l.amount ?? num(l.qty) * num(l.rate)), 0);
  const quoteHref = quote ? (quote.type === "standard_quote" ? ROUTES.standardQuote(quote.id) : ROUTES.quotation(quote.id)) : null;
  const th: React.CSSProperties = { textAlign: "left", fontSize: 12, fontWeight: 600, color: c.muted, padding: "8px 6px", borderBottom: `1px solid ${c.line}` };
  const td: React.CSSProperties = { fontSize: 14, padding: "10px 6px", borderBottom: `1px solid ${c.line}`, verticalAlign: "top" };
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Section title={`BOQ${lines.length ? ` · ${lines.length} lines · ${money.format(total)}` : ""}`} action={quoteHref ? <Link href={quoteHref} style={{ color: c.accent, fontWeight: 600, fontSize: 14 }}>Quote {quote?.ref ?? ""}</Link> : undefined}>
        {!quote ? <div style={{ fontSize: 14, color: c.muted }}>This project was not made from a quote, so it has no BOQ.</div>
          : lines.length === 0 ? <div style={{ fontSize: 14, color: c.muted }}>The quote has no lines.</div>
          : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
                <thead><tr><th style={th}>#</th><th style={th}>Description</th><th style={th}>Unit</th><th style={{ ...th, textAlign: "right" }}>Qty</th><th style={{ ...th, textAlign: "right" }}>Rate</th><th style={{ ...th, textAlign: "right" }}>Amount</th><th style={th}>Priced by</th></tr></thead>
                <tbody>
                  {lines.map((l, i) => {
                    const est = estimateRefOf(l.description ?? "");
                    const by = est ? `Estimate ${est}` : l.rfq_line_id ? "RFQ" : num(l.rate) > 0 ? "Typed" : "Not priced";
                    return (
                      <tr key={l.id}>
                        <td style={{ ...td, color: c.muted }}>{l.sl_no ?? i + 1}</td>
                        <td style={td}>{stripEstimateTag(l.description ?? "")}</td>
                        <td style={td}>{l.uom ?? ""}</td>
                        <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{num(l.qty).toLocaleString("en")}</td>
                        <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money.format(num(l.rate))}</td>
                        <td style={{ ...td, textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{money.format(num(l.amount ?? num(l.qty) * num(l.rate)))}</td>
                        <td style={td}><StatusPill label={by} tone={est ? "purple" : l.rfq_line_id ? "amber" : num(l.rate) > 0 ? "blue" : "red"} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Section>
      {children}
    </div>
  );
}

export async function ProjectCosting({ admin, tenantId, projectId, projectRef, estimates, rfqs }: {
  admin: SupabaseClient; tenantId: string; projectId: string; projectRef: string | null;
  estimates: { view: boolean; create: boolean } | null; rfqs: { view: boolean; create: boolean } | null;
}) {
  const [est, rfq] = await Promise.all([
    estimates?.view ? admin.from("estimates").select("id, ref, name, status").eq("tenant_id", tenantId).eq("project_id", projectId).order("created_at", { ascending: false }).limit(200) : null,
    rfqs?.view ? admin.from("rfqs").select("id, ref, title, status").eq("tenant_id", tenantId).eq("origin_type", "contract_project").eq("origin_id", projectId).order("created_at", { ascending: false }).limit(200) : null,
  ]);
  const pending = [est?.error, rfq?.error].some((e) => e && PENDING_CODES.has((e as { code?: string }).code ?? ""));
  const estRows: Row[] = ((est?.data ?? []) as { id: string; ref: string | null; name: string; status: string }[]).map((e) => ({ id: e.id, href: ROUTES.estimate(e.id), ref: e.ref, title: e.name, status: e.status.charAt(0).toUpperCase() + e.status.slice(1), tone: e.status === "won" ? "green" : e.status === "lost" ? "purple" : "blue" }));
  const rfqRows: Row[] = ((rfq?.data ?? []) as { id: string; ref: string | null; title: string; status: keyof typeof RFQ_STATUS_LABEL }[]).map((r) => ({ id: r.id, href: ROUTES.rfq(r.id), ref: r.ref, title: r.title, status: RFQ_STATUS_LABEL[r.status] ?? r.status, tone: r.status === "awarded" ? "green" : r.status === "sent" || r.status === "partially_replied" ? "amber" : "blue" }));
  return (
    <div style={{ display: "grid", gap: 14 }}>
      {pending && <div role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Estimates and RFQs from a project need a database update (0276_project_estimates_rfqs.sql).</div>}
      {estimates?.view && (
        <Section title={`Estimates${estRows.length ? ` · ${estRows.length}` : ""}`} action={estimates.create && !pending ? <Link href={`${ROUTES.estimateNew}?project=${projectId}`} style={btn} data-guide="project.estimate.new">New estimate</Link> : undefined}>
          <List rows={estRows} empty="No estimates for this project yet." />
        </Section>
      )}
      {rfqs?.view && (
        <Section title={`RFQs${rfqRows.length ? ` · ${rfqRows.length}` : ""}`} action={rfqs.create && !pending ? <CreateRfqButton origin={{ type: "contract_project", id: projectId }} originLabel={projectRef} label="New RFQ" guideId="project.rfq.new" buttonStyle={{ ...btn, border: 0, cursor: "pointer" }} /> : undefined}>
          <List rows={rfqRows} empty="No RFQs for this project yet." />
        </Section>
      )}
    </div>
  );
}
