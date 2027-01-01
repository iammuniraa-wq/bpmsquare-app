"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { ErrorLine, money, send, useLoad } from "./kit";

/** "Bring in what is open" (design 8.5): unpaid invoices issued before go-live become open items, once. */
export default function TakeOnCard({ currency }: { currency: string }) {
  const s = useLoad<{ invoices: number; total: number }>("/api/finance/take-on");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<number | null>(null);
  async function run() {
    setBusy(true); setErr("");
    const r = await send("/api/finance/take-on", "POST", { what: "invoices" });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDone(Number(r.data.invoices ?? 0));
    s.reload();
  }
  const n = s.data?.invoices ?? 0;
  return (
    <Card title="Bring in what is open" info={FIN_TIPS.takeOn}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
        <span style={{ color: c.muted }}>{n > 0 ? `${n} unpaid invoices from before go-live · ${money(s.data?.total ?? 0, currency)}` : "Nothing left to bring in."}</span>
        {done !== null && <span style={{ color: "var(--greenink)" }}>{done} brought in</span>}
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="primary" disabled={n === 0} loading={busy} onClick={run} data-guide="finance.settings.takeon">Bring in</Button>
      </div>
      <ErrorLine text={err || s.error} />
    </Card>
  );
}
