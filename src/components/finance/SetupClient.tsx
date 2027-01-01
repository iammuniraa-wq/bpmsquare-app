"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { COUNTRIES, VAT_SCHEMES, VAT_SCHEME_IDS, type FinanceCountry, type VatScheme } from "@/lib/finance/vat/schemes";
import { templateFor } from "@/lib/finance/templates/gcc";
import { FIN_TIPS } from "@/lib/finance/tips";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import { ErrorLine, send, today } from "./kit";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default function SetupClient({ currency, defaultCountry, erp }: { currency: string; defaultCountry: FinanceCountry; erp: string | null }) {
  const router = useRouter();
  const [country, setCountry] = useState<FinanceCountry>(defaultCountry);
  const [scheme, setScheme] = useState<VatScheme>(COUNTRIES.find((x) => x.id === defaultCountry)!.scheme);
  const [goLive, setGoLive] = useState(today().slice(0, 8) + "01");
  const [month, setMonth] = useState(1);
  const [skip, setSkip] = useState<string[]>([]);
  const [keepHere, setKeepHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = useMemo(() => templateFor(country, scheme === "none"), [country, scheme]);
  const expected = COUNTRIES.find((x) => x.id === country)?.currency;

  const start = async () => {
    setBusy(true); setError("");
    const r = await send("/api/finance/setup", "POST", { country, vat_scheme: scheme, go_live_date: goLive, fy_start_month: month, skip_codes: skip, keep_books_here: keepHere });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  };

  return (
    <div style={{ display: "grid", gap: 14, maxWidth: 860 }}>
      {erp && (
        <Card title="A finance ERP is connected">
          <div style={{ fontSize: 13, marginBottom: 8 }}>With the ERP connected, it keeps the books and Finance posts nothing here.</div>
          <label style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "flex-start" }}>
            <input data-guide="finance.setup.keep_here" type="checkbox" checked={keepHere} onChange={(e) => setKeepHere(e.target.checked)} />
            <span>Keep the books in BPMSquare as well. Two systems will keep books for this workspace. Use this only if the ERP does not post these documents.</span>
          </label>
        </Card>
      )}
      <Card title="1. Country and VAT" info={FIN_TIPS.country}>
        <div className="bpm-form-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <Field label="Country">
            <Select data-guide="finance.setup.country" value={country} onChange={(e) => { const v = e.target.value as FinanceCountry; setCountry(v); setScheme(COUNTRIES.find((x) => x.id === v)!.scheme); }}>
              {COUNTRIES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </Select>
          </Field>
          <Field label="VAT scheme">
            <Select data-guide="finance.setup.vat" value={scheme} onChange={(e) => setScheme(e.target.value as VatScheme)}>
              {VAT_SCHEME_IDS.map((v) => <option key={v} value={v}>{VAT_SCHEMES[v].label}</option>)}
            </Select>
          </Field>
          <Field label="Currency of the books">
            <div style={{ fontSize: 14, paddingTop: 8 }}>{currency}</div>
          </Field>
        </div>
        {expected && expected !== currency && (
          <div role="alert" style={{ fontSize: 12.5, color: "var(--amberink)", marginTop: 8 }}>
            {country} usually keeps books in {expected}. The currency is set in <a href={ROUTES.settingsEntities} style={{ color: c.accent }}>Settings &gt; Company</a>; it cannot change once anything is posted.
          </div>
        )}
      </Card>
      <Card title="2. Go-live and year" info={FIN_TIPS.goLive}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <Field label="Go-live date" info={FIN_TIPS.goLive}><Input data-guide="finance.setup.go_live" type="date" value={goLive} onChange={(e) => setGoLive(e.target.value)} /></Field>
          <Field label="First month of the year" info={FIN_TIPS.fyStart}>
            <Select data-guide="finance.setup.fy_start" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select>
          </Field>
        </div>
      </Card>
      <Card title="3. Chart of accounts" info={FIN_TIPS.chart}>
        <div style={{ maxHeight: 360, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8 }}>
          {rows.map((r) => (
            <label key={r.code} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 10px", borderBottom: "1px solid var(--line)", fontSize: 13, minHeight: 36 }}>
              <input type="checkbox" data-guide={`finance.setup.account.${r.code}`} disabled={!!r.role} checked={!!r.role || !skip.includes(r.code)}
                onChange={(e) => setSkip((s) => (e.target.checked ? s.filter((x) => x !== r.code) : [...s, r.code]))} />
              <span style={{ width: 48, color: c.hint }}>{r.code}</span>
              <span style={{ flex: 1 }}>{r.name}</span>
              {!r.active && <span style={{ fontSize: 11.5, color: c.hint }}>inactive</span>}
            </label>
          ))}
        </div>
      </Card>
      <ErrorLine text={error} />
      <div><Button variant="primary" data-guide="finance.setup.start" loading={busy} onClick={start}>Start the books</Button></div>
    </div>
  );
}
