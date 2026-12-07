"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import SettingsSection from "@/components/settings/SettingsSection";

// "D365 project": links this contract project to a project that already exists in Dynamics 365. A live, searchable list through the workspace's
// connection; the server checks the pick against D365 before it is stored. Hidden when Dynamics 365 is not connected. Admin or project manager only.

type Hit = { id: string; name: string };
type Answer = { available: boolean; linked: { id: string } | null; canLink: boolean; projects: Hit[]; capped?: boolean; reason?: string; error?: string };

export default function D365ProjectLink({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Answer | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (term: string) => {
    const r = await fetch(`/api/contract-projects/${projectId}/d365-project?q=${encodeURIComponent(term)}`, { cache: "no-store" });
    if (!r.ok) { setData(null); return; }
    setData((await r.json()) as Answer);
  }, [projectId]);
  useEffect(() => { const t = setTimeout(() => { void load(q); }, q ? 300 : 0); return () => clearTimeout(t); }, [q, load]);

  async function put(id: string | null) {
    setBusy(true); setError("");
    const r = await fetch(`/api/contract-projects/${projectId}/d365-project`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: id }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setError(j.error ?? "Could not save"); return; }
    await load(q);
    router.refresh();
  }

  if (!data || !data.canLink) return null;
  if (!data.available && !data.linked) return null;
  return (
    <SettingsSection id="cp.d365" title="D365 project" summary={data.linked ? `Linked to ${data.linked.id}` : "Not linked"}>
      <div data-guide="cp.d365" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {data.linked ? <StatusPill label={`D365 project ${data.linked.id}`} tone="green" /> : <StatusPill label="Not linked" tone="amber" />}
          <InfoTip label="D365 project">The project number in Dynamics 365 that this project is. The D365 dashboard and the item requirements use it.</InfoTip>
          {data.linked && <Button size="sm" variant="quiet" loading={busy} onClick={() => put(null)} style={{ minHeight: 44 }}>Unlink</Button>}
        </div>
        {data.available ? (
          <>
            <Field label="Find a D365 project"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number or name" aria-label="Search D365 projects" /></Field>
            {data.error && <span role="alert" style={{ fontSize: 13, color: "var(--err-ink)" }}>{data.error}</span>}
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
              {data.projects.map((p) => (
                <li key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <strong style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }}>{p.id}</strong>
                  <span style={{ fontSize: 13, flex: "1 1 160px", minWidth: 0 }}>{p.name}</span>
                  {data.linked?.id === p.id ? <StatusPill label="Linked" tone="green" /> : <Button size="sm" loading={busy} onClick={() => put(p.id)} style={{ minHeight: 44 }}>Link</Button>}
                </li>
              ))}
              {data.projects.length === 0 && !data.error && <li style={{ fontSize: 13, color: "var(--hint)" }}>No D365 project matches.</li>}
              {data.capped && <li style={{ fontSize: 12, color: "var(--hint)" }}>Showing the first {data.projects.length}. Type more to narrow the list.</li>}
            </ul>
          </>
        ) : <span style={{ fontSize: 13, color: "var(--amberink)" }}>{data.reason}</span>}
        {error && <span role="alert" style={{ fontSize: 13, color: "var(--err-ink)" }}>{error}</span>}
      </div>
    </SettingsSection>
  );
}
