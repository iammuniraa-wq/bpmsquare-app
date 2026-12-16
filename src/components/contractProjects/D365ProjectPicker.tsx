"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import StatusPill from "@/components/ui/StatusPill";

// The live list of D365 projects, searched by number or name. The caller says where it reads from and what a pick does; the server checks every
// pick against D365 before it is stored.

export type D365Hit = { id: string; name: string };
export type D365List = { available: boolean; projects: D365Hit[]; capped?: boolean; reason?: string; error?: string; linked?: { id: string } | null; canLink?: boolean };

export default function D365ProjectPicker({ url, picked, busy = false, onPick, reload = 0, pickLabel = "Link" }: {
  url: string; picked: string | null; busy?: boolean; onPick: (hit: D365Hit) => void; reload?: number; pickLabel?: string;
}) {
  const [data, setData] = useState<D365List | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const r = await fetch(`${url}?q=${encodeURIComponent(q)}`, { cache: "no-store" }).catch(() => null);
      const j = r?.ok ? ((await r.json()) as D365List) : null;
      if (live) setData(j ?? { available: true, projects: [], error: "The D365 projects could not be read. Try again." });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [url, q, reload]);

  if (!data) return <span role="status" style={{ fontSize: 13, color: "var(--hint)" }}>Reading the D365 projects…</span>;
  if (!data.available) return <span role="status" style={{ fontSize: 13, color: "var(--amberink)" }}>{data.reason ?? "Dynamics 365 is not connected."}</span>;
  return (
    <div data-guide="cp.d365" style={{ display: "grid", gap: 10 }}>
      <Field label="Find a D365 project" style={{ marginBottom: 0 }}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number or name" /></Field>
      {data.error && <span role="alert" style={{ fontSize: 13, color: "var(--err-ink)" }}>{data.error}</span>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {data.projects.map((p) => (
          <li key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, borderTop: "1px solid var(--line)" }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}><b style={{ fontVariantNumeric: "tabular-nums" }}>{p.id}</b> {p.name !== p.id ? p.name : ""}</span>
            {picked === p.id ? <StatusPill label="Chosen" tone="green" /> : <Button size="sm" disabled={busy} onClick={() => onPick(p)} style={{ minHeight: 40 }}>{pickLabel}</Button>}
          </li>
        ))}
        {data.projects.length === 0 && !data.error && <li style={{ fontSize: 13, color: "var(--hint)" }}>No D365 project matches.</li>}
      </ul>
      {data.capped && <span style={{ fontSize: 12.5, color: "var(--hint)" }}>Showing the first {data.projects.length}. Type more to narrow the list.</span>}
    </div>
  );
}
