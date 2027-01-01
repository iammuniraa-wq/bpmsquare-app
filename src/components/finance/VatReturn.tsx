"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import type { VatReturnView } from "@/lib/finance/vat/returns";
import { CsvButton, DataList, ErrorLine, Figure, RangeBar, day, money, send, today, useLoad } from "./kit";

function lastMonth() {
  const d = new Date();
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).toISOString().slice(0, 10);
  return { from, to };
}

/** VAT return (design 11): the boxes for a period from the posted tax lines; a controller files it, which posts the settlement.
 *  Box layouts: to check against current ZATCA/FTA forms before release. */
export default function VatReturn({ currency }: { currency: string }) {
  const [range, setRange] = useState(lastMonth());
  const q = `from=${range.from}&to=${range.to}`;
  const r = useLoad<{ view: VatReturnView | null; noVat?: boolean; controller?: boolean }>(`/api/finance/vat-returns?${q}`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const v = r.data?.view;
  async function file() {
    if (!v || !window.confirm(`File the VAT return ${range.from} to ${range.to}? Net VAT ${money(v.figures.net, currency)} is posted to VAT payable.`)) return;
    setBusy(true); setErr("");
    const res = await send("/api/finance/vat-returns", "POST", range);
    setBusy(false);
    if (!res.ok) setErr(res.error); else r.reload();
  }
  if (r.data?.noVat) return <div style={{ fontSize: 13, color: c.muted, padding: 12 }}>This workspace has no VAT.</div>;
  const filedHere = v?.filed.some((f) => f.from_date <= range.to && f.to_date >= range.from);
  return (
    <>
      <RangeBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })}>
        <span style={{ flex: 1 }} />
        <CsvButton href={`/api/finance/vat-returns?${q}&format=csv`} />
        <Button size="sm" href={`/api/finance/vat-returns?${q}&format=pdf`} data-guide="finance.vat.pdf">PDF</Button>
        {r.data?.controller && <Button size="sm" variant="primary" disabled={busy || !v || filedHere || range.to > today()} onClick={file} data-guide="finance.vat.file">{filedHere ? "Filed" : "File return"}</Button>}
      </RangeBar>
      <ErrorLine text={r.error || err} />
      {v && (
        <>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 14 }}>
            <Figure label="Output VAT" value={money(v.figures.outputVat + v.figures.reverseChargeVat, currency)} />
            <Figure label="Input VAT" value={money(v.figures.inputVat, currency)} />
            <Figure label={v.figures.net < 0 ? "Refund due" : "Net VAT due"} value={money(Math.abs(v.figures.net), currency)} tone={v.figures.net < 0 ? "good" : undefined} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12 }}>
            {v.figures.sections.map((s) => (
              <Card key={s.id} title={s.label} info={FIN_TIPS.vatReturn} padding={0}>
                <DataList rows={s.boxes} rowKey={(b) => b.id} cols={[
                  { label: "Box", cell: (b) => b.id },
                  { label: "Description", cell: (b) => <>{b.label}{b.manual && <span style={{ color: c.hint }}> · enter by hand</span>}</> },
                  { label: "Amount", right: true, cell: (b) => money(b.taxable, currency) },
                  { label: "VAT", right: true, cell: (b) => money(b.vat, currency) },
                ]} />
              </Card>
            ))}
          </div>
          {v.figures.outOfScope.length > 0 && (
            <div style={{ fontSize: 12.5, color: c.muted, marginTop: 10 }}>
              Out of scope, not on the return: {v.figures.outOfScope.map((o) => `${o.direction === "output" ? "sales" : "purchases"} ${money(o.taxable, currency)}`).join(", ")}
            </div>
          )}
          {v.filed.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <Card title="Filed returns" padding={0}>
                <DataList rows={v.filed} rowKey={(f) => f.id} cols={[
                  { label: "Period", cell: (f) => `${day(f.from_date)} to ${day(f.to_date)}` },
                  { label: "Filed", cell: (f) => day(f.filed_at.slice(0, 10)) },
                  { label: "Net VAT", right: true, cell: (f) => money(f.figures?.net ?? 0, currency) },
                ]} />
              </Card>
            </div>
          )}
        </>
      )}
    </>
  );
}
