import Link from "next/link";
import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card, { CARD_SURFACE } from "@/components/ui/Card";
import EntryActions from "@/components/finance/EntryActions";
import { financePage } from "@/lib/finance/page";
import { loadEntry } from "@/lib/finance/entryServer";
import { SOURCE_LABEL, sourceHref } from "@/lib/finance/sourceLinks";
import { FIN_TIPS } from "@/lib/finance/tips";
import { money } from "@/lib/finance/money";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";

type FinEntryRow = { id: string; ref: string; entry_date: string; description: string | null; source_type: string; source_id: string | null; source_ref: string | null; reverses_id: string | null; reversed_by_id: string | null };

export default async function EntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { admin, tenantId, books } = await financePage("ledger");
  if (!books) notFound();
  const found = await loadEntry(admin, tenantId, id);
  if (!found) notFound();
  const e = { ...(found.entry as FinEntryRow), lines: found.lines, reverses_ref: found.reverses_ref, reversed_by_ref: found.reversed_by_ref };
  const cur = books.base_currency;
  const src = sourceHref(e.source_type, e.source_id);
  const debit = e.lines.reduce((s, l) => s + Number(l.debit), 0);
  return (
    <>
      <TabTitle title={e.ref} />
      <PageHeader title={e.ref} subtitle={e.description ?? undefined} info={FIN_TIPS.entries} action={e.source_type === "journal" ? <EntryActions entryId={e.id} journalId={e.source_id} reversed={!!e.reversed_by_id || !!e.reverses_id} /> : undefined} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 14 }}>
        <Fact label="Date" value={e.entry_date} />
        <Fact label="Source" value={src ? <Link href={src} style={{ color: c.accent }}>{SOURCE_LABEL[e.source_type] ?? e.source_type} {e.source_ref ?? ""}</Link> : `${SOURCE_LABEL[e.source_type] ?? e.source_type} ${e.source_ref ?? ""}`} />
        <Fact label="Amount" value={money(debit, cur)} />
        {e.reverses_id && <Fact label="Reverses" value={<Link href={ROUTES.financeEntry(e.reverses_id)} style={{ color: c.accent }}>{e.reverses_ref ?? "Entry"}</Link>} />}
        {e.reversed_by_id && <Fact label="Reversed by" value={<Link href={ROUTES.financeEntry(e.reversed_by_id)} style={{ color: c.accent }}>{e.reversed_by_ref ?? "Entry"}</Link>} />}
      </div>
      <Card title="Lines">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr style={{ color: c.hint, textAlign: "left" }}><th style={th}>Account</th><th style={th}>Description</th><th style={th}>Cost centre</th><th style={th}>Party</th><th style={{ ...th, textAlign: "right" }}>Debit</th><th style={{ ...th, textAlign: "right" }}>Credit</th></tr></thead>
            <tbody>
              {e.lines.map((l) => (
                <tr key={l.id} style={{ borderTop: "1px solid var(--line)" }}>
                  <td style={td}><Link href={ROUTES.financeAccount(l.account_id)} style={{ color: "inherit" }}>{l.account_code} {l.account_name}</Link></td>
                  <td style={td}>{l.description ?? ""}</td>
                  <td style={td}>{l.cost_centre_code ?? ""}</td>
                  <td style={td}>{l.party_name ?? ""}</td>
                  <td style={{ ...td, textAlign: "right" }}>{Number(l.debit) ? money(l.debit, cur) : ""}</td>
                  <td style={{ ...td, textAlign: "right" }}>{Number(l.credit) ? money(l.credit, cur) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

const th: React.CSSProperties = { padding: "6px 8px", fontWeight: 600, fontSize: 12 };
const td: React.CSSProperties = { padding: "8px" };
const Fact = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div style={{ ...CARD_SURFACE, padding: 12 }}><div style={{ fontSize: 11.5, color: c.hint }}>{label}</div><div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{value}</div></div>
);
