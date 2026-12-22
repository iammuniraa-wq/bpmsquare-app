"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Textarea } from "@/components/ui/Input";
import { SettingsSave } from "@/components/settings/SettingsHeaderActions";
import { PO_PRINT_DEFAULTS, PO_PRINT_LIMITS, type PoApproval, type PoPrintSettings } from "@/lib/pdf/poPrint";
import { PDF_TIPS } from "@/lib/pdf/tips";

type Draft = { note: string; note_ar: string; terms: string; footer: string; approvals: PoApproval[] };

const toDraft = (s: PoPrintSettings): Draft => ({
  note: s.note ?? "", note_ar: s.note_ar ?? "", terms: (s.terms ?? []).join("\n"), footer: s.footer ?? "", approvals: s.approvals ?? [],
});

export default function PurchaseOrderTab({ initial }: { initial: PoPrintSettings }) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(baseline);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const set = (patch: Partial<Draft>) => { setSaved(false); setDraft((d) => ({ ...d, ...patch })); };
  const setApproval = (i: number, patch: Partial<PoApproval>) => set({ approvals: draft.approvals.map((a, n) => (n === i ? { ...a, ...patch } : a)) });

  async function save() {
    setSaving(true); setError(""); setSaved(false);
    const res = await fetch("/api/settings/pdf-design", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ po_print: { ...draft, terms: draft.terms.split("\n") } }),
    }).catch(() => null);
    setSaving(false);
    if (!res || !res.ok) { setError(res ? ((await res.json().catch(() => ({}))).error ?? "Could not save") : "Network error"); return; }
    const out = toDraft(((await res.json()) as { po_print: PoPrintSettings | null }).po_print ?? {});
    setBaseline(out); setDraft(out); setSaved(true);
    router.refresh();
  }

  return (
    <div style={{ maxWidth: 760 }}>
      <SettingsSave dirty={JSON.stringify(draft) !== JSON.stringify(baseline)} saving={saving} saved={saved} error={error} onSave={save} />
      <Field label="Note" info={PDF_TIPS.poNote}>
        <Textarea value={draft.note} maxLength={PO_PRINT_LIMITS.note} placeholder={PO_PRINT_DEFAULTS.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
      <Field label="Note in Arabic">
        <Textarea dir="rtl" lang="ar" value={draft.note_ar} maxLength={PO_PRINT_LIMITS.note} onChange={(e) => set({ note_ar: e.target.value })} />
      </Field>
      <Field label="Terms and conditions" info={PDF_TIPS.poTerms}>
        <Textarea rows={6} value={draft.terms} placeholder={PO_PRINT_DEFAULTS.terms.join("\n")} onChange={(e) => set({ terms: e.target.value })} />
      </Field>
      <Field label="Footer line" info={PDF_TIPS.poFooter}>
        <Input value={draft.footer} maxLength={PO_PRINT_LIMITS.note} placeholder={PO_PRINT_DEFAULTS.footer} onChange={(e) => set({ footer: e.target.value })} />
      </Field>

      <div className="bpm-label-row" style={{ marginBottom: 6 }}><span className="bpm-t-label">Approval names</span><InfoTip label="Approval names">{PDF_TIPS.poApprovals}</InfoTip></div>
      {draft.approvals.map((a, i) => (
        <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 8 }}>
          <Field label="Label" style={{ marginBottom: 0, flex: "1 1 140px" }}>
            <Input value={a.label} maxLength={PO_PRINT_LIMITS.label} onChange={(e) => setApproval(i, { label: e.target.value })} />
          </Field>
          <Field label="Name" style={{ marginBottom: 0, flex: "2 1 180px" }}>
            <Input value={a.name} maxLength={PO_PRINT_LIMITS.name} onChange={(e) => setApproval(i, { name: e.target.value })} />
          </Field>
          <Button variant="quiet" size="sm" onClick={() => set({ approvals: draft.approvals.filter((_, n) => n !== i) })}>Remove</Button>
        </div>
      ))}
      {draft.approvals.length < PO_PRINT_LIMITS.approvals && (
        <Button variant="secondary" size="sm" onClick={() => set({ approvals: [...draft.approvals, { label: "", name: "" }] })}>+ Add approval</Button>
      )}
    </div>
  );
}
