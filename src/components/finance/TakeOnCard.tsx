"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { ErrorLine, money, send, useLoad } from "./kit";

type Gap = { logistics: boolean; stock: number; ledger: number; done: boolean; waiting: number; gap: number } | null;

/** "Bring in what is open" (design 8.5): unpaid invoices issued before go-live become open items, once; stock on hand becomes
 *  the opening value of the inventory account, once. */
export default function TakeOnCard({ currency }: { currency: string }) {
  const s = useLoad<{ invoices: number; total: number; stock?: Gap }>("/api/finance/take-on");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  async function run(what: "invoices" | "stock") {
    setBusy(what); setErr(""); setDone("");
    const r = await send("/api/finance/take-on", "POST", { what });
    setBusy("");
    if (!r.ok) return setErr(r.error);
    setDone(what === "invoices" ? `${Number(r.data.invoices ?? 0)} brought in` : `${money(r.data.value ?? 0, currency)} brought in`);
    s.reload();
  }
  const n = s.data?.invoices ?? 0;
  const g = s.data?.stock ?? null;
  return (
    <Card title="Bring in what is open" info={FIN_TIPS.takeOn}>
      <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ color: c.muted }}>{n > 0 ? `${n} unpaid invoices from before go-live · ${money(s.data?.total ?? 0, currency)}` : "No invoices left to bring in."}</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" variant="primary" disabled={n === 0} loading={busy === "invoices"} onClick={() => run("invoices")} data-guide="finance.settings.takeon">Bring in</Button>
        </div>
        {g?.logistics && (
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ color: c.muted }}>
              {g.done ? "Opening stock is in." : g.gap !== 0 ? `Stock on hand not in the books · ${money(g.gap, currency)}` : "Stock and the books agree."}
            </span>
            {g.waiting > 0 && !g.done && <span role="alert" style={{ color: "var(--err-ink)" }}>{g.waiting} stock documents wait to post</span>}
            <span style={{ flex: 1 }} />
            <Button size="sm" disabled={g.done || g.gap === 0 || g.waiting > 0} loading={busy === "stock"} onClick={() => run("stock")} data-guide="finance.settings.takeon_stock">Bring in stock</Button>
          </div>
        )}
        {done && <span style={{ color: "var(--greenink)" }}>{done}</span>}
      </div>
      <ErrorLine text={err || s.error} />
    </Card>
  );
}
