"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import StepBar from "@/components/ui/StepBar";
import TopAlert from "@/components/ui/TopAlert";
import SignaturePad from "@/components/site/SignaturePad";
import { ROUTES } from "@/lib/constants";
import type { Evaluation } from "@/lib/quality/evaluate";
import { nextRole } from "@/lib/quality/signoff";
import { checkPill, NCR_LABEL, OUTCOME_LABEL, SAMPLE_LABEL, STAGE_LABEL } from "@/lib/quality/words";
import type { CheckResult, NcrStatus, RfiCode, SampleStatus } from "@/lib/quality/types";
import type { QualityCheck } from "@/lib/types";
import CheckFill, { type CheckFile, type Subject } from "./CheckFill";
import RaiseNcrPanel from "./RaiseNcrPanel";
import { RfiAnswerPanel, RfiSendPanel } from "./RfiPanels";
import { day, send, useLoad, when } from "./shared";
import css from "./Quality.module.css";

export type CheckData = {
  check: QualityCheck; subjects: Subject[]; files: CheckFile[]; evaluation: Evaluation;
  linked: {
    ncrs: { id: string; ref: string | null; status: NcrStatus; title: string }[];
    rechecks: { id: string; ref: string | null }[];
    samples: { id: string; ref: string | null; status: SampleStatus }[];
    recheck_of: { id: string; ref: string | null } | null;
  };
  names: Record<string, string>; rfiCodes: RfiCode[]; canEdit: boolean; userId: string; isAdmin: boolean;
};

export default function CheckScreen({ id }: { id: string }) {
  const { data, error, reload, setData } = useLoad<CheckData>(`/api/quality/checks/${id}`);
  if (error && !data) return <><PageHeader title="Quality check" /><TopAlert message={error} /></>;
  if (!data) return <><PageHeader title="Quality check" /><div className={css.muted}>Loading…</div></>;
  return <Check key={`${data.check.id}.${data.check.status}`} data={data} reload={reload} setData={setData} />;
}

function Check({ data, reload, setData }: { data: CheckData; reload: () => Promise<void>; setData: (v: CheckData) => void }) {
  const router = useRouter();
  const { check, subjects, files, evaluation, linked, canEdit } = data;
  const draft = check.status === "draft";
  const filling = draft && canEdit;
  const [result, setResult] = useState<CheckResult>(check.result ?? {});
  const [comment, setComment] = useState(check.comment ?? "");
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState<"" | "saving" | "saved">("");
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"sign" | "cancel" | "ncr" | "rfi" | "answer" | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const url = `/api/quality/checks/${check.id}`;
  const [sentNote, setSentNote] = useState("");
  const sendable = check.status === "in_review" || check.status === "done";

  // Autosave: what is typed is kept 800 ms after the last change; leaving or submitting writes what is still pending.
  const pending = useRef<Record<string, unknown> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const body = pending.current;
    if (!body) return true;
    pending.current = null;
    setStatus("saving");
    const r = await send(url, "PATCH", body);
    if (!r.ok) { pending.current = { ...body, ...(pending.current ?? {}) }; setProblem(r.error); setStatus(""); return false; }
    setStatus("saved");
    return true;
  }, [url]);
  const queue = (patch: Record<string, unknown>) => {
    pending.current = { ...(pending.current ?? {}), ...patch };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  };
  useEffect(() => () => { void flush(); }, [flush]);

  async function addPhotos(where: { itemId: string; subjectId?: string; row?: number }, list: FileList) {
    setProblem("");
    await flush();
    const form = new FormData();
    for (const f of Array.from(list)) form.append("photos", f);
    form.append("payload", JSON.stringify({ item_id: where.itemId, subject_id: where.subjectId ?? null, row_no: where.row ?? null }));
    const r = await send(`${url}/files`, "POST", form);
    if (!r.ok) setProblem(r.error);
    await reload();
  }
  async function removePhoto(fileId: string) {
    const r = await send(`${url}/files?file=${fileId}`, "DELETE");
    if (!r.ok) setProblem(r.error);
    await reload();
  }
  async function openSubmit() {
    setBusy(true);
    const ok = await flush();
    await reload();
    setBusy(false);
    if (ok) setSheet("sign");
  }
  async function again() {
    setBusy(true); setProblem("");
    const r = await send<{ check: { id: string } }>("/api/quality/checks", "POST", {
      client_id: crypto.randomUUID(), template_id: check.template_id, recheck_of: check.id, project_id: check.project_id, project_label: check.project_label,
      place_label: check.place_label, bay_label: check.bay_label,
      subjects: subjects.map((s) => ({ label: s.label })),
    });
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    router.push(ROUTES.qualityCheck(r.data.check.id));
  }
  async function deleteDraft() {
    if (!window.confirm("Delete this draft and its photos?")) return;
    pending.current = null;
    const r = await send(url, "DELETE");
    if (!r.ok) { setProblem(r.error); return; }
    router.push(`${ROUTES.quality}?tab=checks`);
  }

  const pill = checkPill(check.status, check.outcome);
  const next = nextRole(check.definition.signoffs ?? [], check.signoffs);
  const failed = check.status !== "cancelled" && check.outcome === "fail";
  const itemLabel = (itemId: string) => check.definition.sections.flatMap((s) => s.items).find((i) => i.id === itemId)?.label ?? itemId;
  const pieceName = (subjectId?: string) => subjects.find((s) => s.id === subjectId)?.label;

  return (
    <>
      <TabTitle title={check.ref ?? "Quality check"} />
      <PageHeader title={check.ref ?? "Quality check"} subtitle={`${check.template_name} · ${STAGE_LABEL[check.stage]}`} badge={<StatusPill label={pill.label} tone={pill.tone} />} />
      <HeaderActions>
        <span role="status" aria-live="polite" className="bpm-save-status">{status === "saving" ? "Saving…" : status === "saved" ? "✓ Saved" : ""}</span>
        {filling && <Button variant="primary" loading={busy} onClick={() => void openSubmit()} data-guide="quality.check.submit">Submit</Button>}
        {canEdit && check.status === "in_review" && next && <Button variant="primary" onClick={() => setSheet("sign")} data-guide="quality.check.sign">Sign as {next.label}</Button>}
        {canEdit && !draft && failed && <Button onClick={() => setSheet("ncr")} data-guide="quality.check.raise_ncr">Raise NCR</Button>}
        {canEdit && (check.status === "done" || failed) && <Button onClick={() => void again()} loading={busy} data-guide="quality.check.again">Check again</Button>}
        <MoreMenu items={[
          { label: "Request customer inspection", hidden: !canEdit || !sendable, onSelect: () => setSheet("rfi") },
          { label: "Download RFI PDF", hidden: check.rfi_status === "none", href: `${url}/pdf` },
          { label: "Delete draft", danger: true, hidden: !canEdit || !draft, onSelect: () => void deleteDraft() },
          { label: "Cancel check", danger: true, hidden: !canEdit || draft || check.status === "cancelled", onSelect: () => setSheet("cancel") },
        ]} />
      </HeaderActions>

      <div className={`${css.stack} bpm-tap`}>
        <TopAlert message={problem} />
        <div className={css.row}>
          <span className={css.muted}>{day(check.check_date)}</span>
          {check.project_id ? <Link className={css.link} href={ROUTES.contractProject(check.project_id)}>{check.project_label}</Link> : check.project_label && <span className={css.muted}>{check.project_label}</span>}
          {(check.place_label || check.bay_label) && <span className={css.muted}>{[check.place_label, check.bay_label].filter(Boolean).join(" · ")}</span>}
          {check.source_ref && <span className={css.muted}>{check.source_ref}</span>}
        </div>
        {subjects.length > 0 && (
          <div className={css.strip} aria-label="Pieces">
            {subjects.map((s) => <span key={s.id} className={css.piece} data-result={s.outcome ?? undefined}>{s.label}{s.outcome ? ` · ${s.outcome === "pass" ? "pass" : "fail"}` : ""}</span>)}
          </div>
        )}
        {check.status === "cancelled" && <div className={css.warnBox}>Cancelled: {check.cancel_reason}</div>}

        {!draft && (
          <div className={css.card}>
            <div className={css.row}>
              {check.outcome && <strong>{OUTCOME_LABEL[check.outcome]}</strong>}
              <span className={css.muted}>Submitted {when(check.submitted_at)}{check.submitted_by && data.names[check.submitted_by] ? ` by ${data.names[check.submitted_by]}` : ""}</span>
            </div>
            {(check.definition.signoffs?.length ?? 0) > 0 && (
              <StepBar wrap label="Sign-off" steps={check.definition.signoffs.map((r) => {
                const s = check.signoffs.find((x) => x.role_id === r.id);
                return { id: r.id, label: r.label, note: s?.name, status: s ? "done" as const : next?.id === r.id ? "current" as const : "todo" as const };
              })} />
            )}
            {evaluation.failures.map((f, i) => (
              <div key={i} className={css.listRow}>
                <span className={css.grow}>
                  <strong className={css.err}>{itemLabel(f.itemId)}</strong>
                  {pieceName(f.subjectId) ? ` · ${pieceName(f.subjectId)}` : ""}{f.row !== undefined ? ` · row ${f.row + 1}` : ""}
                  <span className={css.muted}> {f.why}</span>
                </span>
                {files.filter((x) => x.kind === "photo" && x.item_id === f.itemId && (x.subject_id ?? undefined) === f.subjectId).map((x) => (
                  <a key={x.id} className={css.thumb} href={`/api/quality/files/${x.id}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/quality/files/${x.id}`} alt={itemLabel(f.itemId)} />
                  </a>
                ))}
              </div>
            ))}
          </div>
        )}

        {check.rfi && (
          <div className={`${css.card} ${css.row}`}>
            <span className={css.grow}>
              <strong>{check.rfi.no}</strong> sent to {check.rfi.to.join(", ")} on {when(check.rfi.sent_at)}{check.rfi.redirected ? " (redirected)" : ""}
              {check.rfi.answer && (
                <span className={css.muted}> · {check.rfi.answer.code} {check.rfi.answer.label}{check.rfi.answer.name ? `, ${check.rfi.answer.name}` : ""}, {day(check.rfi.answer.date)}
                  {data.names[check.rfi.answer.recorded_by] ? `, recorded by ${data.names[check.rfi.answer.recorded_by]}` : ""}{check.rfi.answer.comment ? `: ${check.rfi.answer.comment}` : ""}</span>
              )}
            </span>
            {check.rfi.answer?.file_id && <a className={css.link} href={`/api/quality/files/${check.rfi.answer.file_id}`} target="_blank" rel="noreferrer">Proof</a>}
            {canEdit && sendable && !check.rfi.answer && <Button size="sm" onClick={() => setSheet("answer")} data-guide="quality.check.answer">Record answer</Button>}
          </div>
        )}
        {sentNote && <div className={css.okText} role="status">{sentNote}</div>}

        {(linked.recheck_of || linked.rechecks.length > 0 || linked.ncrs.length > 0 || linked.samples.length > 0) && (
          <div className={`${css.card} ${css.row}`} aria-label="Linked">
            <span className={css.hint}>Linked</span>
            {linked.recheck_of && <Link className={css.link} href={ROUTES.qualityCheck(linked.recheck_of.id)}>Re-check of {linked.recheck_of.ref}</Link>}
            {linked.rechecks.map((c) => <Link key={c.id} className={css.link} href={ROUTES.qualityCheck(c.id)}>Checked again: {c.ref}</Link>)}
            {linked.ncrs.map((n) => <Link key={n.id} className={css.link} href={ROUTES.qualityNcr(n.id)}>{n.ref} ({NCR_LABEL[n.status]})</Link>)}
            {linked.samples.map((t) => <Link key={t.id} className={css.link} href={`${ROUTES.quality}?tab=tests&sample=${t.id}`}>{t.ref} ({SAMPLE_LABEL[t.status]})</Link>)}
          </div>
        )}

        <CheckFill check={check} subjects={subjects} files={files} result={result} readOnly={!filling}
          onChange={(r) => { setResult(r); setMissing([]); queue({ result: r }); }} onPhotos={(w, f) => void addPhotos(w, f)} onRemovePhoto={(f) => void removePhoto(f)} />

        {draft ? (
          <div className={css.card}>
            <Field label="Comment"><textarea className="bpm-input" rows={2} disabled={!filling} value={comment} maxLength={2000} onChange={(e) => { setComment(e.target.value); queue({ comment: e.target.value }); }} data-guide="quality.check.comment" /></Field>
          </div>
        ) : check.comment && <div className={css.card}>{check.comment}</div>}

        <ObjectSections objectType="quality_check" exclude={FIELD_REGISTRY.quality_check.fields.map((f) => f.key)} record={check as unknown as Record<string, unknown>} patchUrl={url} onSaved={() => void reload()} />
        <NovaTimelineSlot objectType="quality_checks" objectId={check.id} />
      </div>

      {sheet === "sign" && (
        <SignSheet data={data} missing={missing} onClose={() => setSheet(null)} submitting={draft} itemLabel={itemLabel} pieceName={pieceName}
          onDone={async () => { setSheet(null); await reload(); }} onMissing={setMissing} />
      )}
      {sheet === "rfi" && <RfiSendPanel check={check} pieces={subjects.map((s) => s.label)} onClose={() => setSheet(null)} onFail={() => void reload()}
        onDone={async (m, rfi) => { setSheet(null); setSentNote(m); setData({ ...data, check: { ...check, rfi, rfi_status: "requested" } }); await reload(); }} />}
      {sheet === "answer" && <RfiAnswerPanel checkId={check.id} codes={data.rfiCodes} onClose={() => setSheet(null)} onDone={async () => { setSheet(null); await reload(); }} />}
      {sheet === "ncr" && (
        <RaiseNcrPanel onClose={() => setSheet(null)} preset={{
          check_id: check.id, check_item: evaluation.failures[0] ? itemLabel(evaluation.failures[0].itemId) : undefined,
          title: `${check.template_name}: ${evaluation.failures[0] ? itemLabel(evaluation.failures[0].itemId) : "failed"}`,
          project_id: check.project_id, project_label: check.project_label,
          subjects: subjects.filter((s) => s.outcome === "fail").map((s) => (s.element_item_id && s.piece_no ? { element_item_id: s.element_item_id, piece_no: s.piece_no } : { label: s.label })),
          copy_file_ids: files.filter((f) => f.kind === "photo" && evaluation.failures.some((x) => x.itemId === f.item_id && x.subjectId === (f.subject_id ?? undefined))).map((f) => f.id),
        }} />
      )}
      {sheet === "cancel" && <CancelSheet url={url} onClose={() => setSheet(null)} onDone={async () => { setSheet(null); await reload(); }} />}
    </>
  );
}

function SignSheet({ data, submitting, missing, onMissing, onClose, onDone, itemLabel, pieceName }: {
  data: CheckData; submitting: boolean; missing: string[]; onMissing: (m: string[]) => void; onClose: () => void; onDone: () => Promise<void>;
  itemLabel: (id: string) => string; pieceName: (id?: string) => string | undefined;
}) {
  const { check, subjects, evaluation } = data;
  const role = nextRole(check.definition.signoffs ?? [], check.signoffs);
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const blocked = submitting && !evaluation.complete;
  const list = evaluation.missing.map((m) => [itemLabel(m.itemId), pieceName(m.subjectId), m.row !== undefined ? `row ${m.row + 1}` : ""].filter(Boolean).join(" · "));

  async function go() {
    setBusy(true); setProblem("");
    const payload = { role_id: role?.id ?? null, name };
    let body: unknown = payload;
    if (signature) {
      const form = new FormData();
      form.append("payload", JSON.stringify(payload));
      form.append("signature", signature, "signature.png");
      body = form;
    }
    const r = await send(`/api/quality/checks/${check.id}/${submitting ? "submit" : "sign"}`, "POST", body);
    setBusy(false);
    if (!r.ok) { setProblem(r.error); onMissing(list); return; }
    await onDone();
  }

  return (
    <SidePanel title={submitting ? "Submit check" : "Sign check"} onClose={onClose}
      actions={blocked ? undefined : <Button size="sm" variant="primary" loading={busy} onClick={() => void go()} data-guide="quality.check.confirm">{submitting ? "Submit" : "Sign"}</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem} />
        {blocked ? (
          <>
            <div className={css.err} role="alert">Still to answer:</div>
            <ul>{(list.length ? list : missing).map((m, i) => <li key={i}>{m}</li>)}</ul>
          </>
        ) : (
          <>
            {submitting && subjects.map((s) => (
              <div key={s.id} className={css.listRow}>
                <span className={css.grow}>{s.label}</span>
                <StatusPill label={evaluation.perSubject[s.id] === "fail" ? "Failed" : "Passed"} tone={evaluation.perSubject[s.id] === "fail" ? "red" : "green"} />
              </div>
            ))}
            {submitting && evaluation.outcome && <p><strong>{OUTCOME_LABEL[evaluation.outcome]}</strong></p>}
            {role && <p className={css.muted}>Signing as {role.label}</p>}
            {role?.external && (
              <>
                <Field label="Name" required><input className={`bpm-input ${css.input}`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-guide="quality.check.signer" /></Field>
                <Field label="Signature" required><SignaturePad onChange={setSignature} /></Field>
              </>
            )}
          </>
        )}
      </div>
    </SidePanel>
  );
}

function CancelSheet({ url, onClose, onDone }: { url: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setProblem("");
    const r = await send(`${url}/cancel`, "POST", { reason });
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    await onDone();
  }
  return (
    <SidePanel title="Cancel check" onClose={onClose} actions={<Button size="sm" variant="danger" loading={busy} onClick={() => void go()} data-guide="quality.check.cancel_confirm">Cancel check</Button>}>
      <TopAlert message={problem} />
      <Field label="Reason" required><textarea className="bpm-input" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></Field>
    </SidePanel>
  );
}
