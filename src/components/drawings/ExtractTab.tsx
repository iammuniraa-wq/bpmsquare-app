"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import FileDrop from "@/components/ui/FileDrop";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import StepBar, { type StepDef } from "@/components/ui/StepBar";
import { Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { cadKindOfName, EXPORT_INSTRUCTION } from "@/lib/cad/sniff";
import { ACCEPT_ATTR, MAX_FILE_BYTES } from "@/lib/drawings/files";
import { STATUS_LABEL } from "@/lib/drawings/types";
import { attachFile, call } from "./api";
import { FLOW_REVISION_LABEL } from "@/lib/drawings/flowStatus";
import AutoReadLine from "./AutoReadLine";
import TopAlert from "./TopAlert";
import { autoReadProblem, type AutoReadView } from "@/lib/cad/autoRead";
import ExtractionExplorer from "./ExtractionPanel";
import ProofCard, { useProof } from "./ProofCard";
import SheetReview from "./SheetReview";
import { STATUS_TONE, fmtBytes, pickRevision, type RevisionView } from "./view";
import s from "./Extraction.module.css";

// The Extract tab: upload, extract, validate, in that order on one screen. There is one way to read a file ("Extract again"); the lines of the
// extraction are checked under the proof, and "Looks right" moves on to Push to D365.

type Mode = "rules" | "explorer" | "kept" | "none";

/** A PDF, or a DXF in a workspace with reading rules, is reviewed as lines; a DXF without rules is explored; DWG and Revit files are kept as they are. */
function modeOf(name: string | null, hasRules: boolean): Mode {
  if (!name) return "none";
  if (/\.pdf$/i.test(name)) return hasRules ? "rules" : "kept";
  const kind = cadKindOfName(name);
  if (kind === "dxf") return hasRules ? "rules" : "explorer";
  return "kept";
}

function ExplorerValidate({ drawingId, revId, reloadKey, onLoaded }: { drawingId: string; revId: string; reloadKey: number; onLoaded: (has: boolean) => void }) {
  const base = `/api/drawings/${drawingId}/revisions/${revId}`;
  const proof = useProof(base, reloadKey);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (proof.loaded) onLoaded(proof.hasData); }, [proof.loaded, proof.hasData]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <ProofCard proof={proof} />
      {proof.hasData ? (
        <section className={s.group} data-guide="drawings.everything_read">
          <div className={s.groupHead}>
            <button type="button" className={s.toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
              <span className={s.chev} aria-hidden="true">&#9656;</span><span>Everything read</span>
            </button>
          </div>
          {open && <div style={{ padding: 12 }}><ExtractionExplorer drawingId={drawingId} revId={revId} reloadKey={reloadKey} /></div>}
        </section>
      ) : proof.loaded ? <EmptyState title="Nothing extracted yet" text="Press Extract again to read the file." /> : null}
    </div>
  );
}

export default function ExtractTab({ drawingId, revisions, canEdit, hasRules, hasOpen, pushHref, flow = false, fileFixed = false }: { drawingId: string; revisions: RevisionView[]; canEdit: boolean; hasRules: boolean; hasOpen: boolean; pushHref: string; /** The project flow: revisions are not released, and New revision sits in the header. */ flow?: boolean; /** An approval was asked or given for this file, so it stays (the server refuses a change too). */ fileFixed?: boolean }) {
  const router = useRouter();
  const feel = useFeel();
  const names = flow ? FLOW_REVISION_LABEL : STATUS_LABEL;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<"" | "new" | "file" | "extract">("");
  const [error, setError] = useState("");
  const [extracted, setExtracted] = useState(false);
  const [autoState, setAutoState] = useState<AutoReadView | null>(null);
  const rev = revisions.find((r) => r.id === pickedId) ?? pickRevision(revisions);
  const reload = () => setReloadKey((k) => k + 1);

  async function newRevision() {
    setBusy("new"); setError("");
    const res = await call(`/api/drawings/${drawingId}/revisions`, "POST", {});
    setBusy("");
    if (!res.ok) { setError(res.error); return; }
    feel.toast({ text: "Revision started", tone: "success" });
    router.refresh();
  }

  if (!rev) {
    return (
      <EmptyState title="No revision yet" text="Start a revision, then upload its file."
        action={canEdit ? <Button variant="primary" loading={busy === "new"} onClick={newRevision} data-guide="drawings.new_revision">New revision</Button> : undefined} />
    );
  }

  const base = `/api/drawings/${drawingId}/revisions/${rev.id}`;
  const mode = modeOf(rev.file_name, hasRules);
  const editable = canEdit && rev.status === "draft";

  async function onFile(f: File) {
    if (!rev) return;
    setBusy("file"); setError("");
    const res = await attachFile(drawingId, rev.id, f);
    if (!res.ok) { setBusy(""); setError(res.error); return; }
    feel.toast({ text: "File attached", tone: "success" });
    // A DXF in a workspace without reading rules has no background read: it is read now, so the proof is there when the file is.
    if (modeOf(f.name, hasRules) === "explorer") await call(`${base}/extraction`, "POST", { force: true });
    setBusy("");
    router.refresh();
    reload();
  }

  async function extractAgain() {
    setBusy("extract"); setError("");
    const res = mode === "explorer" ? await call(`${base}/extraction`, "POST", { force: true }) : await call(`${base}/proposal`, "POST", /\.pdf$/i.test(rev?.file_name ?? "") ? { ai: true, force: true } : { force: true });
    setBusy("");
    if (!res.ok) { setError(res.error); return; }
    feel.toast({ text: "Extracted", tone: "success" });
    reload();
  }

  const hasFile = !!rev.file_path;
  const steps: StepDef[] = [
    { id: "upload", label: "Upload", status: hasFile ? "done" : "current" },
    { id: "extract", label: "Extract", status: !hasFile ? "todo" : extracted ? "done" : "current" },
    { id: "validate", label: "Validate", status: extracted ? "current" : "todo" },
  ];
  const withFiles = revisions.filter((r) => r.file_path || r.status === "draft");

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }} data-guide="drawings.extract_tab">
      <div className={s.toolbar}>
        <StatusPill label={`${rev.rev_label} ${names[rev.status]}`} tone={STATUS_TONE[rev.status]} />
        {withFiles.length > 1 && (
          <Select aria-label="Revision" value={rev.id} onChange={(e) => { setPickedId(e.target.value); setExtracted(false); }} style={{ maxWidth: 240 }}>
            {[...withFiles].sort((a, b) => b.rev_no - a.rev_no).map((r) => <option key={r.id} value={r.id}>{r.rev_label} ({names[r.status]}) {r.file_name ?? ""}</option>)}
          </Select>
        )}
        {!flow && !hasOpen && canEdit && <Button size="sm" loading={busy === "new"} onClick={newRevision} data-guide="drawings.new_revision">New revision</Button>}
      </div>
      <div className={s.approval} style={{ padding: "4px 18px" }}><div style={{ flex: "1 1 auto", minWidth: 0 }}><StepBar steps={steps} label="Extract steps" /></div></div>

      {(() => {
        // One message at the top: what just failed, else why the automatic read did not read the file. It scrolls into view when it appears.
        const auto = error ? null : autoReadProblem(autoState);
        return <TopAlert message={error ? `${error.replace(/[.\s]+$/, "")}.` : auto?.text} tone={error ? "error" : auto?.tone} />;
      })()}

      <div className={s.approval} data-guide="drawings.upload">
        <div className={s.chips}>
          <strong>File</strong>
          <span>{rev.file_name ? `${rev.file_name} ${fmtBytes(rev.file_size) ? `(${fmtBytes(rev.file_size)})` : ""}` : <span className={s.quiet}>none yet</span>}</span>
          {hasFile && <Button size="sm" variant="quiet" href={`${base}/file`} data-guide="drawings.download">Download</Button>}
        </div>
        <div className={s.chips}>
          {hasFile && <AutoReadLine drawingId={drawingId} revId={rev.id} fileKey={rev.file_sha256} reloadKey={reloadKey} onSettled={reload} onState={setAutoState} />}
          {hasFile && editable && mode !== "kept" && (
            <>
              <Button size="sm" variant="primary" loading={busy === "extract"} onClick={extractAgain} data-guide="drawings.extract_again">Extract again</Button>
              <InfoTip label="Extract again">Reads the file again with AI and keeps the changes you made. A file is read once when you upload it.</InfoTip>
            </>
          )}
        </div>
      </div>

      {editable && !(fileFixed && hasFile) && (
        <FileDrop compact accept={ACCEPT_ATTR} maxBytes={MAX_FILE_BYTES} disabled={busy === "file"} guide="drawings.attach"
          title={hasFile ? "Replace the file" : "Upload the drawing"} prompt="drop it here or choose a file" ariaLabel={`${hasFile ? "Replace" : "Upload"} the file of revision ${rev.rev_label}`}
          onFiles={(f) => { void onFile(f[0]); }} />
      )}
      {!editable && !hasFile && <EmptyState title="No file on this revision" text={rev.status === "draft" ? "You can view drawings but not change them." : flow ? "This revision was replaced. Open the current one." : "A revision that left draft takes no new file. Start a new revision."} />}

      {hasFile && mode === "kept" && <EmptyState title={`${rev.file_name} is kept as it is`} text={/\.pdf$/i.test(rev.file_name ?? "") ? "Reading PDF sheets is not set up for this workspace." : EXPORT_INSTRUCTION} />}
      {hasFile && mode === "rules" && <SheetReview key={rev.id} drawingId={drawingId} revId={rev.id} reloadKey={reloadKey} pushHref={pushHref} onLoaded={setExtracted} />}
      {hasFile && mode === "explorer" && <ExplorerValidate key={rev.id} drawingId={drawingId} revId={rev.id} reloadKey={reloadKey} onLoaded={setExtracted} />}
    </div>
  );
}
