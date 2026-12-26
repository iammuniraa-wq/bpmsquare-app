"use client";

import { useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import NovaTimelineSlot from "@/components/NovaTimelineSlot";
import ObjectSections from "@/components/fields/ObjectSections";
import { FIELD_REGISTRY } from "@/lib/fieldRegistry";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { HeaderActions } from "@/components/ui/HeaderActions";
import MoreMenu from "@/components/ui/MoreMenu";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import StepBar, { type StepDef } from "@/components/ui/StepBar";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { canSendForApproval, nextStep } from "@/lib/quality/ncr";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { DISPOSITION_LABEL, NCR_LABEL, NCR_TONE } from "@/lib/quality/words";
import { DISPOSITIONS } from "@/lib/quality/types";
import type { QualityNcr } from "@/lib/types";
import { CameraIcon, CrossIcon, Fold, send, useLoad, when } from "./shared";
import css from "./Quality.module.css";

type NcrData = {
  ncr: QualityNcr; subjects: { id: string; label: string }[]; files: { id: string; mime_type: string | null }[];
  source: { check: { id: string; ref: string | null } | null; sample: { id: string; ref: string | null } | null };
  departments: string[]; causes: string[]; chain: string[]; seesCost: boolean; mayDecide: boolean; canEdit: boolean;
};

export default function NcrScreen({ id }: { id: string }) {
  const { data, error, reload } = useLoad<NcrData>(`/api/quality/ncrs/${id}`);
  if (!data) return <><PageHeader title="NCR" />{error ? <TopAlert message={error} /> : <div className={css.muted}>Loading…</div>}</>;
  return <Ncr data={data} reload={reload} />;
}

function steps(n: QualityNcr, chain: string[]): StepDef[] {
  const approvals = n.status === "open" ? chain.map((label, i) => ({ step: i + 1, label, decision: null, decided_name: null })) : n.approvals;
  const current = n.status === "in_approval" ? nextStep(n.approvals)?.step : null;
  return [
    { id: "raised", label: "Raised", status: "done" },
    { id: "disposition", label: "Disposition", status: n.status === "open" ? "current" : "done" },
    ...approvals.map((a) => ({
      id: `step${a.step}`, label: a.label, note: a.decided_name,
      status: a.decision === "approved" ? "done" as const : a.step === current ? "current" as const : "todo" as const,
    })),
    { id: "closed", label: "Closed", status: n.status === "closed" ? "done" : "todo" },
  ];
}

function Ncr({ data, reload }: { data: NcrData; reload: () => Promise<void> }) {
  const { ncr, subjects, files, source, canEdit } = data;
  const url = `/api/quality/ncrs/${ncr.id}`;
  const editable = canEdit && ncr.status === "open";
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState<"" | "saving" | "saved">("");
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const blocked = canSendForApproval(ncr);

  async function save(patch: Record<string, unknown>) {
    setStatus("saving"); setProblem("");
    const r = await send(url, "PATCH", patch);
    if (!r.ok) { setProblem(r.error); setStatus(""); return; }
    setStatus("saved");
    await reload();
  }
  async function act(path: "advance" | "decide", body: unknown) {
    setBusy(true); setProblem("");
    const r = await send(`${url}/${path}`, "POST", body);
    if (!r.ok) setProblem(r.error);
    // Busy until the new state is on screen, so a second press cannot ask for a decision that is already made.
    await reload();
    setBusy(false);
    return r.ok;
  }
  async function addFiles(list: FileList) {
    const form = new FormData();
    for (const f of Array.from(list)) form.append("photos", f);
    const r = await send(`${url}/files`, "POST", form);
    if (!r.ok) setProblem(r.error);
    await reload();
  }
  async function removeFile(fileId: string) {
    const r = await send(`${url}/files?file=${fileId}`, "DELETE");
    if (!r.ok) setProblem(r.error);
    await reload();
  }

  const text = (key: keyof QualityNcr & string, label: string, opts: { area?: boolean; type?: string; info?: string } = {}) => {
    const value = (ncr[key] ?? "") as string | number;
    const props = {
      className: `bpm-input ${opts.area ? "" : css.input}`, defaultValue: value, disabled: !editable, "data-guide": `quality.ncr.${key}`,
      onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => { if (e.target.value !== String(value)) void save({ [key]: e.target.value === "" ? null : e.target.value }); },
    };
    return (
      <Field label={label} info={opts.info}>
        {opts.area ? <textarea key={String(value)} rows={2} {...props} /> : <input key={String(value)} type={opts.type ?? "text"} {...props} />}
      </Field>
    );
  };
  const pick = (key: "against_dept" | "cause", label: string, options: string[]) => (
    <Field label={label}>
      <select className={`bpm-input ${css.input}`} disabled={!editable} value={ncr[key] ?? ""} onChange={(e) => void save({ [key]: e.target.value || null })} data-guide={`quality.ncr.${key}`}>
        <option value="">—</option>
        {[...new Set([...options, ...(ncr[key] ? [ncr[key]!] : [])])].map((o) => <option key={o}>{o}</option>)}
      </select>
    </Field>
  );

  return (
    <>
      <TabTitle title={ncr.ref ?? "NCR"} />
      <PageHeader title={ncr.ref ?? "NCR"} subtitle={ncr.title} badge={<StatusPill label={NCR_LABEL[ncr.status]} tone={NCR_TONE[ncr.status]} />} />
      <HeaderActions>
        <span role="status" aria-live="polite" className="bpm-save-status">{status === "saving" ? "Saving…" : status === "saved" ? "✓ Saved" : ""}</span>
        {editable && <Button variant="primary" loading={busy} disabled={!!blocked} title={blocked ?? undefined} onClick={() => void act("advance", { to: "in_approval" })} data-guide="quality.ncr.send">Send for approval</Button>}
        {data.mayDecide && (
          <>
            <Button variant="primary" loading={busy} onClick={() => void act("decide", { decision: "approved" })} data-guide="quality.ncr.approve">Approve</Button>
            <Button variant="danger" disabled={busy} onClick={() => setRejecting(true)} data-guide="quality.ncr.reject">Reject</Button>
          </>
        )}
        <MoreMenu items={[
          { label: "Download PDF", href: `${url}/pdf` },
          { label: ncr.hold ? "Hold off" : "Hold on", hidden: !canEdit || ncr.status !== "open", onSelect: () => void save({ hold: !ncr.hold }) },
          { label: "Cancel NCR", danger: true, hidden: !canEdit || ncr.status === "closed" || ncr.status === "cancelled", onSelect: () => {
            const reason = window.prompt("Why is this NCR cancelled?");
            if (reason) void act("advance", { to: "cancelled", reason });
          } },
        ]} />
      </HeaderActions>

      <div className={`${css.stack} bpm-tap`}>
        <TopAlert message={ncr.status === "closed" ? "" : problem} />
        {ncr.status === "closed" && <div className={css.okText} role="status">Closed{ncr.closed_at ? ` ${when(ncr.closed_at)}` : ""}</div>}
        {editable && blocked && <div className={css.muted}>{blocked}</div>}
        <div className={css.row}>
          {ncr.hold && (ncr.status === "open" || ncr.status === "in_approval") && <StatusPill label="Hold" tone="red" />}
          {source.check && <Link className={css.link} href={ROUTES.qualityCheck(source.check.id)}>From {source.check.ref}</Link>}
          {source.sample && <Link className={css.link} href={`${ROUTES.quality}?tab=tests&sample=${source.sample.id}`}>From {source.sample.ref}</Link>}
          {ncr.project_label && <span className={css.muted}>{ncr.project_label}</span>}
        </div>
        <StepBar wrap label="NCR progress" steps={steps(ncr, data.chain)} />
        {subjects.length > 0 && <div className={css.strip}>{subjects.map((s) => <span key={s.id} className={css.piece}>{s.label}</span>)}</div>}
        {ncr.status === "cancelled" && <div className={css.warnBox}>Cancelled: {ncr.cancel_reason}</div>}

        <Fold id="ncr.description" title="1. Description" defaultOpen={!ncr.disposition}>
          {text("title", "Title")}
          {text("description", "Description", { area: true })}
          {pick("against_dept", "Raised against", data.departments)}
          {pick("cause", "Cause", data.causes)}
          <div className={css.thumbs}>
            {files.map((f) => (
              <span key={f.id} className={css.thumb}>
                <a href={`/api/quality/files/${f.id}`} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {f.mime_type?.startsWith("image/") ? <img src={`/api/quality/files/${f.id}`} alt="Evidence" /> : "PDF"}
                </a>
                {editable && <button type="button" className={css.thumbRemove} aria-label="Remove file" onClick={() => void removeFile(f.id)}><CrossIcon /></button>}
              </span>
            ))}
            {editable && (
              <label className={css.camera} data-guide="quality.ncr.file">
                <CameraIcon /><span className="bpm-sr-only">Add photo or PDF</span>
                <input type="file" accept="image/*,application/pdf" multiple onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ""; }} />
              </label>
            )}
          </div>
        </Fold>
        <Fold id="ncr.disposition" title="2. Disposition" defaultOpen={!ncr.disposition} info={QUALITY_TIPS.disposition}>
          <div className={css.chips} role="group" aria-label="Disposition" style={{ margin: "8px 0" }}>
            {DISPOSITIONS.map((d) => (
              <button key={d} type="button" className={css.chip} aria-pressed={ncr.disposition === d} disabled={!editable} data-guide={`quality.ncr.${d}`}
                onClick={() => void save({ disposition: ncr.disposition === d ? null : d })}>{DISPOSITION_LABEL[d]}</button>
            ))}
          </div>
          {text("disposition_note", "Justification", { area: true })}
        </Fold>
        <Fold id="ncr.action" title="3. Corrective action" defaultOpen={!!ncr.disposition && !ncr.root_cause}>
          {text("correction", "Correction", { area: true })}
          <div className={css.grid2}>
            {text("correction_owner", "Responsible")}
            {text("correction_target", "Target date", { type: "date" })}
            {text("correction_done", "Actual date", { type: "date" })}
          </div>
          {text("root_cause", "Root cause", { area: true })}
          {text("corrective_action", "Corrective action", { area: true })}
          <div className={css.grid2}>
            {text("corrective_owner", "Responsible")}
            {text("corrective_target", "Target date", { type: "date" })}
            {text("corrective_done", "Actual date", { type: "date" })}
          </div>
        </Fold>
        <Fold id="ncr.verification" title="4. Verification" defaultOpen={ncr.status === "in_approval"}>
          {ncr.approvals.length === 0 && <div className={css.muted}>{data.chain.join(" → ") || "No approval step"}</div>}
          {ncr.approvals.map((a) => (
            <div key={a.step} className={css.listRow}>
              <span className={css.grow}><strong>{a.label}</strong>{a.decided_name ? ` · ${a.decided_name} · ${when(a.decided_at)}` : ""}{a.comment ? <span className={css.muted}> {a.comment}</span> : null}</span>
              <StatusPill label={a.decision === "approved" ? "Approved" : "Waiting"} tone={a.decision === "approved" ? "green" : "amber"} />
            </div>
          ))}
          {data.seesCost && (
            <div className={css.grid2}>
              {text("cost_amount", "Cost", { type: "number", info: QUALITY_TIPS.ncrCost })}
              {text("cost_note", "Cost note")}
            </div>
          )}
        </Fold>

        <ObjectSections objectType="quality_ncr" exclude={FIELD_REGISTRY.quality_ncr.fields.map((f) => f.key)} record={ncr as unknown as Record<string, unknown>} patchUrl={url} onSaved={() => void reload()} />
        <NovaTimelineSlot objectType="quality_ncrs" objectId={ncr.id} />
      </div>

      {rejecting && (
        <SidePanel title="Reject" onClose={() => setRejecting(false)}
          actions={<Button size="sm" variant="danger" loading={busy} onClick={() => void act("decide", { decision: "rejected", comment }).then((ok) => { if (ok) setRejecting(false); })}>Reject</Button>}>
          <TopAlert message={problem} />
          <Field label="Comment" required><textarea className="bpm-input" rows={3} value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} /></Field>
        </SidePanel>
      )}
    </>
  );
}
