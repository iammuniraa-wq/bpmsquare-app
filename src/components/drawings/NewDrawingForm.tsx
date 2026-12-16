"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import PageHeader from "@/components/PageHeader";
import FormFooter from "@/components/ui/FormFooter";
import FileDrop from "@/components/ui/FileDrop";
import { fmtSize } from "@/components/ui/fileDropFilter";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ACCEPT_ATTR, MAX_FILE_BYTES, extensionOf } from "@/lib/drawings/files";
import { DRAWING_TIPS } from "@/lib/drawings/tips";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import { pairSheets, titleFor, withRoleOverrides } from "@/lib/cad/pairing";
import { parseDrawingNumber } from "@/lib/cad/drawingNumbers";
import type { CadMappingConfig } from "@/lib/cad/config";
import { attachFile, call } from "./api";
import TopAlert from "./TopAlert";
import s from "./NewDrawing.module.css";

type Options = { types: { id: string; name: string; numbering_pattern: string | null }[]; tenders: { id: string; label: string }[]; projects: { id: string; label: string }[]; buildings: { id: string; label: string }[]; flow?: boolean; boq_lines?: { id: string; label: string }[]; sheetNumbers?: CadMappingConfig["numbers"] | null };

const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const LAST_PROJECT = "bpm.drawings.lastProject";
const kindOf = (f: File) => (extensionOf(f.name) || "file").toUpperCase();

// A drawing needs a number, a title, a type and (soon) a file; everything else defaults. The file goes up straight after the drawing is made,
// the same way it does for every later revision, so a failed upload never loses the drawing. The file comes first on screen: its name fills
// the number and title, and several files are paired into drawings by the number in their names.

export default function NewDrawingForm({ projectId = null, dealId = null, boqLineId = null }: { projectId?: string | null; dealId?: string | null; boqLineId?: string | null } = {}) {
  const router = useRouter();
  const [opts, setOpts] = useState<Options | null>(null);
  // The project is only offered on the first load: a person who cleared it is not given it back.
  const first = useRef(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [made, setMade] = useState<Set<string>>(new Set());
  const [roles, setRoles] = useState<Record<string, "main" | "rebar">>({});
  const [more, setMore] = useState(!!dealId);
  // Number and title that came from the file name: replaced when the file is, left alone once the person typed over them.
  const auto = useRef({ no: false, title: false });
  const [filled, setFilled] = useState(false);
  const [form, setForm] = useState({ drawing_no: "", title: "", type_id: "", external_no: "", opportunity_id: dealId ?? "", project_id: projectId ?? "", wbs_item_id: "", boq_line_id: boqLineId ?? "", notes: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    if (k === "drawing_no" || k === "title") { auto.current[k === "drawing_no" ? "no" : "title"] = false; setFilled(auto.current.no || auto.current.title); }
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  const optionsQuery = form.opportunity_id || form.project_id ? `?${new URLSearchParams({ ...(form.opportunity_id ? { opportunity_id: form.opportunity_id } : {}), ...(form.project_id ? { project_id: form.project_id } : {}) })}` : "";
  useEffect(() => {
    let live = true;
    call<Options>(`/api/drawings/options${optionsQuery}`, "GET").then((r) => {
      if (!live) return;
      if (!r.ok) { setError(r.error); return; }
      setOpts(r.data);
      // Show the type the server would pick (the one called Drawing, else the first), so what the person sees is what is saved.
      const def = r.data.types.find((t) => t.name.trim().toLowerCase() === "drawing") ?? r.data.types[0];
      // The project last used is offered again, so a batch of drawings is not filed under nothing by forgetting it.
      let last = "";
      try { last = localStorage.getItem(LAST_PROJECT) ?? ""; } catch { /* storage may be unavailable */ }
      const want = projectId && r.data.projects.some((p) => p.id === projectId) ? projectId : dealId ? "" : last;
      const proj = r.data.projects.some((p) => p.id === want) ? want : "";
      setForm((f) => ({ ...f, type_id: f.type_id || def?.id || "", project_id: first.current ? (r.data.projects.some((p) => p.id === f.project_id) ? f.project_id : proj) : f.project_id, boq_line_id: (r.data.boq_lines ?? []).some((l) => l.id === f.boq_line_id) || (first.current && !f.project_id) ? f.boq_line_id : "" }));
      first.current = false;
    });
    return () => { live = false; };
  }, [optionsQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  // Several files dropped at once are paired by the drawing number in their names; each becomes one drawing, shown before anything is saved.
  const pairing = useMemo(() => {
    if (!opts?.sheetNumbers || files.length < 2) return null;
    const overrides: Record<number, "main" | "rebar"> = {};
    files.forEach((f, i) => { const r = roles[fileKey(f)]; if (r) overrides[i] = r; });
    return withRoleOverrides(pairSheets(files.map((f) => f.name), opts.sheetNumbers), overrides, opts.sheetNumbers);
  }, [opts?.sheetNumbers, files, roles]);
  // The main sheet is saved last: its automatic read looks for the rebar drawing and extra sheets of the product, so they must exist (with their files) by then.
  const pending = pairing ? pairing.products.flatMap((p) => [...p.entries].sort((a, b) => Number(a.role === "main") - Number(b.role === "main"))).filter((e) => !made.has(e.drawing_no)) : [];
  const entryOf = useMemo(() => new Map((pairing?.products ?? []).flatMap((p) => p.entries).map((e) => [e.index, e])), [pairing]);
  const leftOutOf = useMemo(() => new Map((pairing?.leftOut ?? []).map((l) => [l.index, l.reason])), [pairing]);
  const roleCount = (r: "main" | "rebar" | "sheet") => [...entryOf.values()].filter((e) => e.role === r).length;
  const paired = roleCount("main") > 0 && roleCount("rebar") > 0;
  const single = opts?.sheetNumbers && files.length === 1 ? parseDrawingNumber(files[0].name, opts.sheetNumbers, null) : null;

  // On the project flow a drawing may belong to a deal that has no project yet, so either one is enough.
  const needsProject = (opts?.projects.length ?? 0) > 0 && !(opts?.flow && form.opportunity_id);
  const pattern = opts?.types.find((t) => t.id === (form.type_id || opts.types[0]?.id))?.numbering_pattern ?? null;

  function changeFiles(next: File[]) {
    setFiles(next);
    if (next.length === 0) setMade(new Set());
    const parsed = opts?.sheetNumbers && next.length === 1 ? parseDrawingNumber(next[0].name, opts.sheetNumbers, null) : null;
    setForm((f) => {
      const out = { ...f };
      if (parsed) {
        const no = `${parsed.base}${parsed.suffix ?? ""}`;
        if (!f.drawing_no.trim() || auto.current.no) { out.drawing_no = no; auto.current.no = true; }
        if (!f.title.trim() || auto.current.title) { out.title = titleFor({ drawing_no: no, tail: parsed.tail }); auto.current.title = true; }
      } else {
        if (auto.current.no) { out.drawing_no = ""; auto.current.no = false; }
        if (auto.current.title) { out.title = ""; auto.current.title = false; }
      }
      return out;
    });
    setFilled(auto.current.no || auto.current.title);
  }
  function addFiles(added: File[]) {
    if (!opts?.sheetNumbers) { changeFiles(added.slice(0, 1)); return; }
    const seen = new Set(files.map(fileKey));
    changeFiles([...files, ...added.filter((f) => !seen.has(fileKey(f)))]);
  }

  function rememberProject() { try { if (form.project_id) localStorage.setItem(LAST_PROJECT, form.project_id); } catch { /* storage may be unavailable */ } }

  async function submitMany(e: React.FormEvent) {
    e.preventDefault();
    if (pending.length === 0) { setError("Every file in the list is already saved. Open the drawings from the register, or add another file."); return; }
    setSaving(true); setError("");
    let firstId: string | null = null;
    let firstMain: string | null = null;
    let problem = "";
    const done = new Set(made);
    // Every drawing is made first and the files follow, the main sheet's last: a rebar or extra sheet is read as part of its main drawing only
    // when that drawing is already in the register, and the main sheet's read picks up the files of its sheets.
    const created: { entry: (typeof pending)[number]; id: string; revId: string }[] = [];
    for (const entry of pending) {
      const r = await call<{ id: string; revision: { id: string } }>("/api/drawings", "POST", {
        drawing_no: entry.drawing_no, title: form.title.trim() || titleFor(entry), type_id: form.type_id || undefined, opportunity_id: form.opportunity_id || undefined,
        project_id: form.project_id || undefined, wbs_item_id: form.wbs_item_id || undefined, boq_line_id: (form.project_id && form.boq_line_id) || undefined, external_no: undefined, notes: form.notes,
      });
      if (!r.ok) { problem = `${entry.drawing_no} could not be saved: ${r.error}. Fix it and press Save again; the other drawings are kept.`; break; }
      done.add(entry.drawing_no);
      firstId ??= r.data.id;
      if (entry.role === "main") firstMain ??= r.data.id;
      created.push({ entry, id: r.data.id, revId: r.data.revision.id });
    }
    for (const c of created) {
      const up = await attachFile(c.id, c.revId, files[c.entry.index]);
      if (!up.ok && !problem) problem = `${c.entry.drawing_no} was saved but its file could not be sent (${up.error}). Open the drawing and upload the file again on its Extract tab.`;
    }
    if (problem) { setMade(done); setSaving(false); setError(problem); return; }
    const open = firstMain ?? firstId;
    rememberProject();
    router.push(open ? ROUTES.drawing(open) : ROUTES.drawings);
  }

  async function submit(e: React.FormEvent) {
    if (pairing) return submitMany(e);
    e.preventDefault();
    if (!form.drawing_no.trim()) { setError("A drawing number is needed. Type it under Drawing, or drop a file whose name carries it."); return; }
    if (!form.title.trim()) { setError("A title is needed. Type it under Drawing."); return; }
    setSaving(true); setError("");
    const made = await call<{ id: string; revision: { id: string } }>("/api/drawings", "POST", {
      ...form, type_id: form.type_id || undefined, opportunity_id: form.opportunity_id || undefined, project_id: form.project_id || undefined, wbs_item_id: form.wbs_item_id || undefined, boq_line_id: (form.project_id && form.boq_line_id) || undefined,
    });
    if (!made.ok) { setSaving(false); setError(made.error); return; }
    const file = files[0];
    if (file) {
      const up = await attachFile(made.data.id, made.data.revision.id, file);
      if (!up.ok) { setSaving(false); rememberProject(); router.push(`${ROUTES.drawing(made.data.id)}?note=file`); return; }
    }
    rememberProject();
    router.push(ROUTES.drawing(made.data.id));
  }

  // What is known about the sheet before anything is saved: only what the file name and the workspace's number rule can say.
  const firstEntry = pairing?.products[0]?.entries[0] ?? null;
  const numberRead = pairing ? (pairing.products.length > 1 ? `${pairing.products.length} drawings` : pairing.products[0]?.base) : single ? `${single.base}${single.suffix ?? ""}` : null;
  const revRead = pairing ? firstEntry?.rev : single?.rev;
  const typeRead = single?.typeCode ?? (firstEntry && opts?.sheetNumbers ? parseDrawingNumber(firstEntry.name, opts.sheetNumbers, null)?.typeCode : null);
  const sheetsRead = pairing ? [roleCount("main") ? "main" : "", roleCount("rebar") ? "rebar" : "", roleCount("sheet") ? "extra" : ""].filter(Boolean).join(" + ") : "";
  const figures = ([["Number", numberRead], ["Revision", revRead], ["Element", typeRead], ["Sheets", sheetsRead]] as [string, string | null | undefined][]).filter((x): x is [string, string] => !!x[1]);
  const summary = files.length === 0 ? "No files yet" : `${files.length} ${files.length === 1 ? "file" : "files"} · ${fmtSize(files.reduce((a, f) => a + f.size, 0))}`;
  const pick = (f: File, role: "main" | "rebar") => setRoles((r) => ({ ...r, [fileKey(f)]: role }));

  return (
    <div className={s.root}>
      <div style={{ marginBottom: 8 }}><Link href={ROUTES.drawings} className="bpm-backlink">← All drawings</Link></div>
      <PageHeader title="New drawing" />
      <form onSubmit={submit} className="bpm-form-page">
        <TopAlert message={error} />
        <div className={s.cols}>
          <div className={s.stack}>
            <Card title="Files" info={DRAWING_TIPS.file} padding={18} action={<span className={s.limit}>PDF, DXF, DWG · up to 50 MB each</span>}>
              <FileDrop onFiles={addFiles} accept={ACCEPT_ATTR} maxBytes={MAX_FILE_BYTES} multiple={!!opts?.sheetNumbers} formats={["PDF", "DXF", "DWG"]}
                title="Drop the drawing here" prompt={opts?.sheetNumbers ? "or choose files" : "or choose a file"} ariaLabel="Add drawing files" guide="drawings.field.file" />
              {files.length > 0 && (
                <ul className={s.list} style={{ listStyle: "none", padding: 0, marginBottom: 0 }} aria-label="Files to save" data-guide="drawings.pairing">
                  {files.map((f, i) => {
                    const en = entryOf.get(i);
                    const bad = leftOutOf.get(i);
                    const saved = en ? made.has(en.drawing_no) : false;
                    return (
                      <li key={fileKey(f)} className={s.chip}>
                        <span className={s.badge} aria-hidden="true">{kindOf(f)}</span>
                        <span className={s.fname}>
                          <b>{f.name}</b>
                          <span className={s.fmeta}>{kindOf(f)} · {fmtSize(f.size)}{en ? ` · ${saved ? "Saved" : "Saves"} as ${en.drawing_no}` : ""}</span>
                          {bad && <span className={s.fbad} role="alert">{bad}</span>}
                        </span>
                        {en && en.role !== "sheet" && (
                          <span className={s.seg} role="group" aria-label={`Role of ${f.name}`}>
                            <button type="button" aria-pressed={en.role === "main"} disabled={saving || saved} onClick={() => pick(f, "main")}>Main sheet</button>
                            <button type="button" aria-pressed={en.role === "rebar"} disabled={saving || saved} onClick={() => pick(f, "rebar")}>Rebar sheet</button>
                          </span>
                        )}
                        {en?.role === "sheet" && <span className={s.role}>Extra sheet</span>}
                        <button type="button" className={s.x} aria-label={`Remove ${f.name}`} disabled={saving} onClick={() => changeFiles(files.filter((_, j) => j !== i))}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {paired && (
                <div className={s.paired} role="status">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></svg>
                  <div><b>Paired.</b> The rebar sheet is saved as its own drawing and read together with the main sheet.</div>
                </div>
              )}
            </Card>

            <Card title="Drawing" padding={18} action={filled || pairing ? <span className={s.filled}>{pairing ? "Filled from the file names" : "Filled from the file"}</span> : undefined}>
              <div className={s.fg2}>
                <Field label="Drawing number" required={!pairing} info={pattern ? `${DRAWING_TIPS.drawingNo} Pattern: ${pattern}` : DRAWING_TIPS.drawingNo} guide="drawings.field.drawing_no">
                  <Input value={form.drawing_no} onChange={set("drawing_no")} required={!pairing} disabled={!!pairing} placeholder={pairing ? "From each file name" : (pattern ?? "e.g. PRJ1-ARC-001")} />
                </Field>
                <Field label="Type" info={DRAWING_TIPS.type} guide="drawings.field.type">
                  <Select value={form.type_id} onChange={set("type_id")}>
                    {opts?.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label="Title" required={!pairing} guide="drawings.field.title">
                <Input value={form.title} onChange={set("title")} required={!pairing} placeholder={pairing ? "From each file name" : "e.g. Ground floor slab layout"} />
              </Field>
              <div className={s.fg2}>
                <Field label="Project" required={needsProject} info={`${DRAWING_TIPS.filedUnder} Sheets are only paired with a rebar drawing of the same project.`} guide="drawings.field.project">
                  <Select value={form.project_id} onChange={set("project_id")} aria-invalid={!form.project_id && needsProject ? true : undefined}>
                    <option value="">{needsProject ? "Choose a project" : "None"}</option>
                    {opts?.projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </Select>
                </Field>
                {opts?.flow ? (
                  <Field label="BOQ line" info={FLOW_TIPS.boqLine} guide="drawings.field.boq_line">
                    <Select value={form.boq_line_id} onChange={set("boq_line_id")} disabled={!form.project_id}>
                      <option value="">{form.project_id ? "None" : "Pick a project first"}</option>
                      {opts.boq_lines?.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                    </Select>
                  </Field>
                ) : (
                <Field label="Building" info="A building comes from the tender's work breakdown, so pick the tender first (under More).">
                  <Select value={form.wbs_item_id} onChange={set("wbs_item_id")} disabled={!form.opportunity_id}>
                    <option value="">{form.opportunity_id ? "None" : "Pick a tender first"}</option>
                    {opts?.buildings.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </Select>
                </Field>
                )}
              </div>
              <button type="button" className={s.more} aria-expanded={more} aria-controls="newdrawing-more" onClick={() => setMore((m) => !m)}>
                {more ? "Fewer options" : opts?.flow ? "More: external number, deal, note" : "More: external number, tender, note"}
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {more && (
                <div id="newdrawing-more" style={{ marginTop: 8 }}>
                  <div className={s.fg2}>
                    <Field label={opts?.flow ? "Deal" : "Tender"} info={DRAWING_TIPS.filedUnder}>
                      <Select value={form.opportunity_id} onChange={(e) => setForm((f) => ({ ...f, opportunity_id: e.target.value, wbs_item_id: "" }))}>
                        <option value="">None</option>
                        {opts?.tenders.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </Select>
                    </Field>
                    <Field label="External number" info={DRAWING_TIPS.externalNo}>
                      <Input value={form.external_no} onChange={set("external_no")} />
                    </Field>
                  </div>
                  <Field label="Note on the first revision" style={{ marginBottom: 0 }}>
                    <Textarea value={form.notes} onChange={set("notes")} rows={3} />
                  </Field>
                </div>
              )}
            </Card>
          </div>

          <div className={s.stack}>
            <Card title="What we read" info="After saving, the sheet is read into elements, BOM lines and rebar. You review before anything goes to Dynamics 365." padding={18}>
              {files[0] ? (
                <>
                  <div className={s.preview}>
                    <span className={s.badge} aria-hidden="true">{kindOf(files[0])}</span>
                    <span className={s.fname}><b>{files[0].name}</b><span className={s.fmeta}>{fmtSize(files[0].size)}</span></span>
                  </div>
                  {figures.length > 0 && (
                    <dl className={s.read}>{figures.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                  )}
                </>
              ) : (
                <div className={s.empty}><b>Nothing read yet</b><span>Add a drawing and its number, revision and quantities show here.</span></div>
              )}
            </Card>
          </div>
        </div>

        <FormFooter cancelHref={ROUTES.drawings} saving={saving} saveLabel={files.length > 0 ? "Save and read the sheet" : "Save"} left={<span>{summary}</span>} />
      </form>
    </div>
  );
}
