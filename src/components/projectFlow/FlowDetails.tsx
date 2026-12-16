"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { HeaderSave } from "@/components/ui/HeaderActions";
import { Input, Select } from "@/components/ui/Input";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import InfoTip from "@/components/ui/InfoTip";
import FlowD365Project from "./FlowD365Project";
import s from "./Flow.module.css";

// The few facts of the project a person keeps: name, manager, dates, and its D365 project. Save sits in the header.

type Values = { name: string; manager_id: string; planned_start: string; planned_end: string };

export default function FlowDetails({ projectId, initial, members, canEdit, linked, canLink, canCreate }: {
  projectId: string; initial: Values; members: { user_id: string; name: string | null; email: string | null }[]; canEdit: boolean; linked: string | null; canLink: boolean; canCreate: boolean;
}) {
  const router = useRouter();
  const [base, setBase] = useState(initial);
  const [f, setF] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const dirty = (Object.keys(f) as (keyof Values)[]).some((k) => f[k] !== base[k]);
  const set = (k: keyof Values) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setSaved(false); setF((x) => ({ ...x, [k]: e.target.value })); };

  async function save() {
    setSaving(true); setError("");
    const r = await fetch(`/api/contract-projects/${projectId}`, { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: f.name, manager_id: f.manager_id || null, planned_start: f.planned_start || null, planned_end: f.planned_end || null }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string } | null;
    setSaving(false);
    if (!r?.ok) { setError(j?.error ?? "Could not save. Try again."); return; }
    setBase(f); setSaved(true);
    router.refresh();
  }

  return (
    <Card title="Details">
      {canEdit && <HeaderSave dirty={dirty} saving={saving} saved={saved} error={error} onSave={() => void save()} />}
      <div className={s.two} data-guide="flow.details">
        <Field label="Name" style={{ marginBottom: 0 }}><Input value={f.name} onChange={set("name")} maxLength={200} disabled={!canEdit} /></Field>
        <Field label="Manager" style={{ marginBottom: 0 }}>
          <Select value={f.manager_id} onChange={set("manager_id")} disabled={!canEdit}>
            <option value="">None</option>
            {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id.slice(0, 8)}</option>)}
          </Select>
        </Field>
        <Field label="Start" style={{ marginBottom: 0 }}><Input type="date" value={f.planned_start} onChange={set("planned_start")} disabled={!canEdit} /></Field>
        <Field label="End" style={{ marginBottom: 0 }}><Input type="date" value={f.planned_end} onChange={set("planned_end")} disabled={!canEdit} /></Field>
        <div>
          <span className="bpm-label-row"><span className="bpm-t-label">D365 project</span><InfoTip label="D365 project">{FLOW_TIPS.d365}</InfoTip></span>
          <div style={{ fontSize: 14 }}><FlowD365Project projectId={projectId} linked={linked} canLink={canLink} canCreate={canCreate} as="row" /></div>
        </div>
      </div>
    </Card>
  );
}
