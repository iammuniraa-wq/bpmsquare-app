"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { itemCount } from "@/lib/quality/template";
import { PRECAST_STARTER } from "@/lib/quality/starter";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { groupLabel, STAGE_LABEL } from "@/lib/quality/words";
import type { QualityTemplate } from "@/lib/types";
import { send, useLoad } from "./shared";
import css from "./Quality.module.css";

export default function TemplatesTab() {
  const router = useRouter();
  const { data, error, loading, reload } = useLoad<{ templates: QualityTemplate[]; canEdit: boolean }>("/api/quality/templates");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const templates = data?.templates ?? [];
  const canEdit = !!data?.canEdit;
  const starterMissing = PRECAST_STARTER.templates.some((s) => !templates.some((t) => t.starter_key === s.key));

  async function loadStarter() {
    setConfirming(false);
    setBusy(true); setProblem(""); setNote("");
    const r = await send<{ added: number }>("/api/quality/templates/starter", "POST", { set: "precast" });
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    setNote(`${r.data.added} added`);
    await reload();
  }
  async function toggle(t: QualityTemplate) {
    setProblem("");
    const r = await send(`/api/quality/templates/${t.id}`, "PATCH", { active: !t.active });
    if (!r.ok) setProblem(r.error);
    await reload();
  }

  if (error) return <TopAlert message={error} />;
  if (loading && !data) return <div className={css.muted}>Loading…</div>;
  const empty = templates.length === 0;
  const actions = canEdit && (
    <div className={css.row} style={empty ? { justifyContent: "center" } : undefined}>
      <Button href={ROUTES.qualityTemplate("new")} variant="primary" data-guide="quality.templates.new">New template</Button>
      {starterMissing && (
        <>
          <Button onClick={() => setConfirming(true)} loading={busy} data-guide="quality.templates.starter">Load precast starter set</Button>
          <InfoTip label="Precast starter set">{QUALITY_TIPS.starter}</InfoTip>
        </>
      )}
      {note && <span className={css.okText} role="status">{note}</span>}
    </div>
  );
  return (
    <div className={css.stack}>
      <TopAlert message={problem} />
      {!empty && actions}
      <div className={css.card}>
        {templates.length === 0 ? (
          <EmptyState title="No templates yet" text="Load the precast starter set or make a template first." action={actions || undefined} />
        ) : (
          <table className={css.table}>
            <thead><tr><th>Name</th><th>Code</th><th>Stage</th><th>Product group</th><th>Items</th><th>Version</th><th>Active</th></tr></thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id}>
                  <td><button type="button" className={css.open} onClick={() => router.push(ROUTES.qualityTemplate(t.id))} data-guide="quality.templates.open">{t.name}</button></td>
                  <td data-label="Code">{t.code ?? "—"}</td>
                  <td data-label="Stage">{STAGE_LABEL[t.stage]}</td>
                  <td data-label="Product group">{t.product_group ? groupLabel(t.product_group) : "—"}</td>
                  <td data-label="Items">{itemCount(t.definition)}</td>
                  <td data-label="Version">{t.version}</td>
                  <td data-label="Active">
                    <label className={css.row} style={{ minHeight: 44 }}>
                      <input type="checkbox" checked={t.active} disabled={!canEdit} onChange={() => void toggle(t)} aria-label={`${t.name} active`} data-guide="quality.templates.active" style={{ width: 20, height: 20 }} />
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {confirming && (
        <SidePanel title="Load precast starter set" onClose={() => setConfirming(false)}
          actions={<Button size="sm" variant="primary" onClick={() => void loadStarter()} data-guide="quality.templates.starter_confirm">Add templates</Button>}>
          <p>Adds {PRECAST_STARTER.templates.length} templates. Yours are not changed.</p>
        </SidePanel>
      )}
    </div>
  );
}
