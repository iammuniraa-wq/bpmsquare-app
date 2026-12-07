"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ROUTES } from "@/lib/constants";
import ObjectFormPage from "@/components/page/ObjectFormPage";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ACCEPT_ATTR } from "@/lib/drawings/files";
import { DRAWING_TIPS } from "@/lib/drawings/tips";
import { pairSheets, titleFor } from "@/lib/cad/pairing";
import type { CadMappingConfig } from "@/lib/cad/config";
import StatusPill from "@/components/ui/StatusPill";
import { attachFile, call } from "./api";

type Options = { types: { id: string; name: string; numbering_pattern: string | null }[]; tenders: { id: string; label: string }[]; projects: { id: string; label: string }[]; buildings: { id: string; label: string }[]; sheetNumbers?: CadMappingConfig["numbers"] | null };

const ROLE_LABEL = { main: "Main sheet", rebar: "Rebar drawing", sheet: "Extra sheet" } as const;

// A drawing needs a number, a title, a type and (soon) a file; everything else defaults. The file goes up straight after the drawing is made,
// the same way it does for every later revision, so a failed upload never loses the drawing.

export default function NewDrawingForm() {
  const router = useRouter();
  const [opts, setOpts] = useState<Options | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [made, setMade] = useState<Set<string>>(new Set());
  const [form, setForm] = useState({ drawing_no: "", title: "", type_id: "", external_no: "", opportunity_id: "", project_id: "", wbs_item_id: "", notes: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    let live = true;
    call<Options>(`/api/drawings/options${form.opportunity_id ? `?opportunity_id=${form.opportunity_id}` : ""}`, "GET").then((r) => {
      if (!live) return;
      if (!r.ok) { setError(r.error); return; }
      setOpts(r.data);
      // Show the type the server would pick (the one called Drawing, else the first), so what the person sees is what is saved.
      const def = r.data.types.find((t) => t.name.trim().toLowerCase() === "drawing") ?? r.data.types[0];
      if (def) setForm((f) => (f.type_id ? f : { ...f, type_id: def.id }));
    });
    return () => { live = false; };
  }, [form.opportunity_id]);

  // Several files dropped at once are paired by the drawing number in their names; each becomes one drawing, shown before anything is saved.
  const pairing = useMemo(() => (opts?.sheetNumbers && files.length > 1 ? pairSheets(files.map((f) => f.name), opts.sheetNumbers) : null), [opts?.sheetNumbers, files]);
  const pending = pairing ? pairing.products.flatMap((p) => p.entries).filter((e) => !made.has(e.drawing_no)) : [];

  const pattern = opts?.types.find((t) => t.id === (form.type_id || opts.types[0]?.id))?.numbering_pattern ?? null;

  async function submitMany(e: React.FormEvent) {
    e.preventDefault();
    if (pending.length === 0) { setError("No file has a drawing number the workspace can read"); return; }
    setSaving(true); setError("");
    let first: string | null = null;
    const done = new Set(made);
    for (const entry of pending) {
      const r = await call<{ id: string; revision: { id: string } }>("/api/drawings", "POST", {
        drawing_no: entry.drawing_no, title: form.title.trim() || titleFor(entry), type_id: form.type_id || undefined, opportunity_id: form.opportunity_id || undefined,
        project_id: form.project_id || undefined, wbs_item_id: form.wbs_item_id || undefined, external_no: undefined, notes: form.notes,
      });
      if (!r.ok) { setMade(done); setSaving(false); setError(`${entry.drawing_no}: ${r.error}. The sheets above this one were saved; fix this and save again.`); return; }
      done.add(entry.drawing_no);
      first ??= r.data.id;
      const up = await attachFile(r.data.id, r.data.revision.id, files[entry.index]);
      if (!up.ok) { setMade(done); setSaving(false); setError(`${entry.drawing_no} was saved but its file could not be sent (${up.error}). Attach it from the drawing.`); return; }
    }
    router.push(first ? ROUTES.drawing(first) : ROUTES.drawings);
  }

  async function submit(e: React.FormEvent) {
    if (pairing) return submitMany(e);
    e.preventDefault();
    if (!form.drawing_no.trim()) { setError("A drawing number is needed"); return; }
    if (!form.title.trim()) { setError("A title is needed"); return; }
    setSaving(true); setError("");
    const made = await call<{ id: string; revision: { id: string } }>("/api/drawings", "POST", {
      ...form, type_id: form.type_id || undefined, opportunity_id: form.opportunity_id || undefined, project_id: form.project_id || undefined, wbs_item_id: form.wbs_item_id || undefined,
    });
    if (!made.ok) { setSaving(false); setError(made.error); return; }
    const file = fileRef.current?.files?.[0];
    if (file) {
      const up = await attachFile(made.data.id, made.data.revision.id, file);
      if (!up.ok) { setSaving(false); router.push(`${ROUTES.drawing(made.data.id)}?note=file`); return; }
    }
    router.push(ROUTES.drawing(made.data.id));
  }

  return (
    <ObjectFormPage backHref={ROUTES.drawings} backLabel="All drawings" title="New drawing" subtitle="A number, a title and the file" onSubmit={submit} saving={saving} saveLabel="Save" error={error}>
      <Card title="Drawing" padding={18}>
        <div className="fg2">
          <Field label="Drawing number" required={!pairing} info={pattern ? `${DRAWING_TIPS.drawingNo} Pattern: ${pattern}` : DRAWING_TIPS.drawingNo} guide="drawings.field.drawing_no">
            <Input value={form.drawing_no} onChange={set("drawing_no")} required={!pairing} disabled={!!pairing} placeholder={pattern ?? "e.g. PRJ1-ARC-001"} />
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
        <Field label="File" info={DRAWING_TIPS.file} guide="drawings.field.file">
          <input ref={fileRef} type="file" accept={ACCEPT_ATTR} multiple={!!opts?.sheetNumbers} onChange={(e) => { setFiles([...(e.target.files ?? [])]); setMade(new Set()); }} style={{ minHeight: 44 }} />
        </Field>
        {pairing && (
          <div role="region" aria-label="How the files are paired" data-guide="drawings.pairing" style={{ display: "grid", gap: 8 }}>
            {pairing.products.map((p) => (
              <div key={p.base} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 10 }}>
                <strong>{p.base}</strong>
                <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
                  {p.entries.map((en) => (
                    <li key={en.drawing_no} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", minHeight: 32 }}>
                      <StatusPill label={made.has(en.drawing_no) ? "Saved" : ROLE_LABEL[en.role]} tone={made.has(en.drawing_no) ? "green" : en.role === "main" ? "blue" : en.role === "rebar" ? "teal" : "purple"} />
                      <span>{en.drawing_no}</span><span style={{ color: "var(--hint)", overflowWrap: "anywhere" }}>{en.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {pairing.leftOut.length > 0 && (
              <div role="alert" style={{ color: "var(--redink)" }}>
                Left out:
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{pairing.leftOut.map((l) => <li key={l.index}>{l.name}: {l.reason}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </Card>
      <details style={{ marginTop: 12 }}>
        <summary style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", fontWeight: 600 }}>More: where it is filed</summary>
        <Card padding={18}>
          <div className="fg2">
            <Field label="Tender" info={DRAWING_TIPS.filedUnder}>
              <Select value={form.opportunity_id} onChange={(e) => setForm((f) => ({ ...f, opportunity_id: e.target.value, wbs_item_id: "" }))}>
                <option value="">None</option>
                {opts?.tenders.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Building">
              <Select value={form.wbs_item_id} onChange={set("wbs_item_id")} disabled={!form.opportunity_id}>
                <option value="">None</option>
                {opts?.buildings.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </Select>
            </Field>
          </div>
          <div className="fg2">
            <Field label="Project">
              <Select value={form.project_id} onChange={set("project_id")}>
                <option value="">None</option>
                {opts?.projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </Select>
            </Field>
            <Field label="External number" info={DRAWING_TIPS.externalNo}>
              <Input value={form.external_no} onChange={set("external_no")} />
            </Field>
          </div>
          <Field label="Note on the first revision" style={{ marginBottom: 0 }}>
            <Textarea value={form.notes} onChange={set("notes")} rows={3} />
          </Field>
        </Card>
      </details>
    </ObjectFormPage>
  );
}
