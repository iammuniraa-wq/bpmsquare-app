"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { needsSubject } from "@/lib/quality/template";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { STAGE_LABEL } from "@/lib/quality/words";
import { QUALITY_STAGES } from "@/lib/quality/types";
import type { QualityTemplate } from "@/lib/types";
import { send, useLoad } from "./shared";
import css from "./Quality.module.css";

type Planned = { mould_name: string; pieces: { plan_entry_id: string; label: string }[] };
export type NewCheckPreset = { templateId?: string; planned?: { plan_entry_id: string; label: string }[]; date?: string };

const localDay = () => new Date().toLocaleDateString("en-CA");

export default function NewCheckPanel({ preset, onClose }: { preset?: NewCheckPreset; onClose: () => void }) {
  const router = useRouter();
  const [clientId] = useState(() => crypto.randomUUID());
  const [date, setDate] = useState(preset?.date ?? localDay());
  const [templateId, setTemplateId] = useState(preset?.templateId ?? "");
  const [picked, setPicked] = useState<string[]>(preset?.planned?.map((p) => p.plan_entry_id) ?? []);
  const [labels, setLabels] = useState("");
  const [project, setProject] = useState("");
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { data, error } = useLoad<{ templates: QualityTemplate[] }>("/api/quality/templates");
  const day = useLoad<{ planned: Planned[]; planAvailable: boolean }>(`/api/quality/today?date=${date}`);
  const templates = (data?.templates ?? []).filter((t) => t.active);
  const template = templates.find((t) => t.id === templateId);
  const planned = day.data?.planned ?? [];

  async function start() {
    if (!template) { setProblem("Choose a template"); return; }
    const typed = labels.split("\n").map((l) => l.trim()).filter(Boolean).map((label) => ({ label }));
    const subjects = [...picked.map((plan_entry_id) => ({ plan_entry_id })), ...typed];
    if (needsSubject(template.definition) && !subjects.length) { setProblem("Choose at least one piece: this template asks per piece"); return; }
    setBusy(true); setProblem("");
    const r = await send<{ check: { id: string } }>("/api/quality/checks", "POST", {
      client_id: clientId, template_id: template.id, check_date: date, subjects,
      project_label: project.trim() || null, place_label: place.trim() || null,
    });
    if (!r.ok) { setBusy(false); setProblem(r.error); return; }
    router.push(ROUTES.qualityCheck(r.data.check.id));
  }

  return (
    <SidePanel title="New check" onClose={onClose} actions={<Button size="sm" variant="primary" loading={busy} onClick={() => void start()} data-guide="quality.new.start">Start</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem || error} />
        <Field label="Template" required>
          <select className={`bpm-input ${css.input}`} value={templateId} onChange={(e) => setTemplateId(e.target.value)} data-guide="quality.new.template">
            <option value="">{data && !templates.length ? "No template yet" : "Choose…"}</option>
            {QUALITY_STAGES.map((s) => {
              const own = templates.filter((t) => t.stage === s);
              return own.length ? <optgroup key={s} label={STAGE_LABEL[s]}>{own.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup> : null;
            })}
          </select>
        </Field>
        <Field label="Date"><input type="date" className={`bpm-input ${css.input}`} value={date} onChange={(e) => { setDate(e.target.value); setPicked([]); }} data-guide="quality.new.date" /></Field>
        <Field label="Pieces" info={QUALITY_TIPS.pieces}>
          <div>
            {planned.map((g) => (
              <div key={g.mould_name}>
                <div className={css.hint}>{g.mould_name}</div>
                {g.pieces.map((p) => (
                  <label key={p.plan_entry_id} className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
                    <input type="checkbox" style={{ width: 20, height: 20 }} checked={picked.includes(p.plan_entry_id)} data-guide="quality.new.piece"
                      onChange={(e) => setPicked(e.target.checked ? [...picked, p.plan_entry_id].slice(0, 20) : picked.filter((x) => x !== p.plan_entry_id))} />
                    {p.label}
                  </label>
                ))}
              </div>
            ))}
            <textarea className="bpm-input" rows={3} aria-label="Pieces, one per line" placeholder="One piece per line" value={labels} onChange={(e) => setLabels(e.target.value)} data-guide="quality.new.pieces" />
          </div>
        </Field>
        <Field label="Project"><input className={`bpm-input ${css.input}`} value={project} maxLength={200} onChange={(e) => setProject(e.target.value)} data-guide="quality.new.project" /></Field>
        <Field label="Table / bed"><input className={`bpm-input ${css.input}`} value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} data-guide="quality.new.place" /></Field>
      </div>
    </SidePanel>
  );
}
