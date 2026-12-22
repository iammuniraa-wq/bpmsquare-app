"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { send, useLoad } from "./shared";
import css from "./Quality.module.css";

export type RaisePreset = {
  title?: string; check_id?: string; check_item?: string; sample_id?: string; project_id?: string | null; project_label?: string | null;
  subjects?: ({ label: string } | { element_item_id: string; piece_no: number })[];
  copy_file_ids?: string[];
};

export default function RaiseNcrPanel({ preset, onClose }: { preset?: RaisePreset; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(preset?.title ?? "");
  const [description, setDescription] = useState("");
  const [against, setAgainst] = useState("");
  const [cause, setCause] = useState("");
  const [pieces, setPieces] = useState("");
  const [hold, setHold] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { data } = useLoad<{ settings: { departments: string[]; causes: string[] } }>("/api/quality/settings");

  async function raise() {
    setBusy(true); setProblem("");
    const typed = pieces.split("\n").map((l) => l.trim()).filter(Boolean).map((label) => ({ label }));
    const r = await send<{ ncr: { id: string } }>("/api/quality/ncrs", "POST", {
      ...preset, title, description: description || null, against_dept: against || null, cause: cause || null, hold,
      subjects: preset?.subjects ?? typed,
    });
    if (!r.ok) { setBusy(false); setProblem(r.error); return; }
    router.push(ROUTES.qualityNcr(r.data.ncr.id));
  }

  return (
    <SidePanel title="Raise NCR" onClose={onClose} actions={<Button size="sm" variant="primary" loading={busy} onClick={() => void raise()} data-guide="quality.ncr.raise">Raise</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem} />
        <Field label="Title" required><input className={`bpm-input ${css.input}`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-guide="quality.ncr.title" /></Field>
        <Field label="Description"><textarea className="bpm-input" rows={3} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} data-guide="quality.ncr.description" /></Field>
        <Field label="Raised against">
          <select className={`bpm-input ${css.input}`} value={against} onChange={(e) => setAgainst(e.target.value)} data-guide="quality.ncr.against">
            <option value="">—</option>
            {(data?.settings.departments ?? []).map((d) => <option key={d}>{d}</option>)}
          </select>
        </Field>
        <Field label="Cause">
          <select className={`bpm-input ${css.input}`} value={cause} onChange={(e) => setCause(e.target.value)} data-guide="quality.ncr.cause">
            <option value="">—</option>
            {(data?.settings.causes ?? []).map((d) => <option key={d}>{d}</option>)}
          </select>
        </Field>
        {!preset?.subjects?.length && <Field label="Pieces" hint="One per line"><textarea className="bpm-input" rows={2} value={pieces} onChange={(e) => setPieces(e.target.value)} data-guide="quality.ncr.pieces" /></Field>}
        <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
          <input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} style={{ width: 20, height: 20 }} data-guide="quality.ncr.hold" /> Hold the pieces <InfoTip label="Hold">{QUALITY_TIPS.ncrHold}</InfoTip>
        </label>
      </div>
    </SidePanel>
  );
}
