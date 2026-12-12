"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import { applyRules } from "@/lib/fieldRegistry";
import { useEffectiveFieldConfig } from "./useEffectiveFieldConfig";
import FieldWidget from "./FieldWidget";
import { Pencil, CheckIcon } from "@/components/Icons";
import { useRecordEdit } from "@/components/page/RecordEditContext";

export type FormHelpers = {
  setValue: (key: string, value: unknown) => void;
  setValues: (patch: Record<string, unknown>) => void;
};

type Props = {
  objectType: string;
  record: Record<string, unknown>;
  patchUrl: string;
  onSaved?: () => void;
  /** Escape hatch for bespoke per-section UI (e.g. Contact's "Copy from account" button). */
  sectionExtras?: Record<string, (helpers: FormHelpers) => React.ReactNode>;
  /** Field keys already rendered by a dedicated header/card elsewhere on the
   * page (mirrors CreateExtraFields' same-named prop) -- without this, a
   * field shown in a hand-built header (e.g. an asset's make/model/serial)
   * renders a second time here, since this component otherwise shows every
   * field the registry knows about. */
  exclude?: string[];
};

/**
 * Every standard + custom field for a record, grouped into sections, shown
 * read-only -- with a single "Edit" toggle that turns the *same* fields, in
 * the *same* layout, into inputs in place. There is exactly one rendering of
 * the fields at any time (never a read-only block plus a separate edit form
 * elsewhere on the page).
 */
export default function ObjectSections({ objectType, record, patchUrl, onSaved, sectionExtras, exclude = [] }: Props) {
  const router = useRouter();
  const { sections: allSections, rules, loading } = useEffectiveFieldConfig(objectType);
  const excludeSet = new Set(exclude);
  const sections = allSections.map((section) => ({
    ...section,
    fields: section.fields.filter((f) => !excludeSet.has(f.field_key)),
  })).filter((section) => section.fields.length > 0);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const customData = (record.custom_data as Record<string, unknown> | null) ?? {};
  const baseValues: Record<string, unknown> = { ...record, ...customData };
  const displayValues = editing ? values : baseValues;

  function startEdit() {
    setValues(baseValues);
    setError("");
    setSaved(false);
    setEditing(true);
  }
  function cancelEdit() {
    setEditing(false);
    setError("");
  }

  // On a template record page the Edit control lives in the header's "⋯"
  // menu; this picks up its request once the field config has loaded.
  const recordEdit = useRecordEdit();
  useEffect(() => {
    if (!recordEdit?.pending || loading) return;
    if (sections.length > 0 && !editing) startEdit();
    recordEdit.consume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordEdit?.pending, loading]);

  function fieldState(f: { field_key: string; hidden: boolean; required: boolean }) {
    return applyRules(rules, f.field_key, f.hidden, f.required, displayValues);
  }

  const helpers: FormHelpers = {
    setValue: (key, value) => setValues((old) => ({ ...old, [key]: value })),
    setValues: (patch) => setValues((old) => ({ ...old, ...patch })),
  };

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    for (const section of sections) {
      for (const f of section.fields) {
        if (f.editable === false) continue;
        const { hidden, required } = fieldState(f);
        if (hidden || !required) continue;
        const v = values[f.field_key];
        if (v === null || v === undefined || v === "") {
          setError(`${f.label} is required`);
          return;
        }
      }
    }

    const body: Record<string, unknown> = {};
    const customDataPatch: Record<string, unknown> = { ...customData };
    for (const section of sections) {
      for (const f of section.fields) {
        if (f.editable === false) continue;
        const v = values[f.field_key];
        if (f.kind === "custom") customDataPatch[f.field_key] = v;
        else body[f.field_key] = v;
      }
    }
    body.custom_data = customDataPatch;

    startTransition(async () => {
      const res = await fetch(patchUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setEditing(false);
        setSaved(true);
        onSaved?.();
        router.refresh();
      } else {
        const j = await res.json();
        setError(j.error ?? "Failed to save");
      }
    });
  }

  if (loading || sections.length === 0) return null;

  const visibleSections = sections
    .map((section) => ({
      label: section.label,
      // Key fields lead their section; the sort is stable, so everything else keeps its configured order.
      fields: section.fields.filter((f) => !fieldState(f).hidden).sort((a, b) => Number(!!b.keyField) - Number(!!a.keyField)),
    }))
    .filter((s) => s.fields.length > 0);

  if (visibleSections.length === 0) return null;

  return (
    <section style={cardStyle}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.5 }}>
          Details
        </div>
        {!editing && recordEdit ? (
          saved ? (
            <span style={{ fontSize: 12, color: c.muted, display: "inline-flex", alignItems: "center", gap: 5 }}>
              <CheckIcon size={12} color={c.muted} /> Saved
            </span>
          ) : null
        ) : !editing ? (
          <button
            type="button"
            data-guide="record.edit_details"
            onClick={startEdit}
            style={{
              fontSize: 12, fontWeight: 600, color: saved ? c.muted : c.accent,
              background: saved ? "none" : c.accentbg, border: `1px solid ${saved ? c.line : c.accent + "40"}`,
              borderRadius: 6, padding: "5px 12px", cursor: "pointer",
              display: "inline-flex", alignItems: "center", gap: 5,
            }}
          >
            {saved ? <><CheckIcon size={12} color={c.muted} /> Saved</> : <><Pencil size={12} color={c.accent} /> Edit</>}
          </button>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {error && <span style={{ fontSize: 11.5, color: "var(--err-ink)" }}>{error}</span>}
            <button type="button" onClick={cancelEdit} disabled={pending} style={{
              padding: "5px 12px", borderRadius: 6, border: `1px solid ${c.line}`,
              background: "none", color: c.muted, fontWeight: 500, fontSize: 12, cursor: "pointer",
            }}>
              Cancel
            </button>
            <button type="button" data-guide="record.save_details" onClick={handleSave} disabled={pending} style={{
              padding: "5px 14px", borderRadius: 6, border: "none",
              background: `var(--modern-accent, ${c.accent})`, color: "#fff", fontWeight: 600, fontSize: 12, cursor: "pointer",
            }}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        )}
      </div>

      {visibleSections.map((section, i) => {
        const extras = editing ? sectionExtras?.[section.label]?.(helpers) : undefined;
        return (
          <div key={section.label} style={{ marginTop: i === 0 ? 0 : 14, paddingTop: i === 0 ? 0 : 14, borderTop: i === 0 ? "none" : `1px solid ${c.line}` }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.5 }}>
                {section.label}
              </div>
              {extras}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "10px 20px" }}>
              {section.fields.map((f) => {
                const isEditable = editing && f.editable !== false;
                const { required } = fieldState(f);
                return (
                  <div key={f.field_key} data-guide={`${objectType}.field.${f.field_key}`} className={f.keyField ? "bpm-field-key" : undefined}>
                    <div data-field-label="" style={{ fontSize: 10, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: isEditable ? 4 : 2 }}>
                      {f.label}{isEditable && required && <span className="bpm-req" aria-hidden="true"> *</span>}
                    </div>
                    <div style={{ fontSize: 13, color: c.ink }}>
                      <FieldWidget
                        field={f}
                        mode={isEditable ? "edit" : "view"}
                        value={displayValues[f.field_key]}
                        onChange={isEditable ? (v) => helpers.setValue(f.field_key, v) : undefined}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
