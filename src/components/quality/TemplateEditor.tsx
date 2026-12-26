"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import TabTitle from "@/components/TabTitle";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { HeaderSave } from "@/components/ui/HeaderActions";
import { useSettingsDirty } from "@/components/settings/useSettingsDirty";
import { ROUTES } from "@/lib/constants";
import { defaultRequired, isRequired, parseTemplateDef, slugId } from "@/lib/quality/template";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { groupLabel, groupValue, KIND_LABEL, PRODUCT_GROUPS, STAGE_LABEL } from "@/lib/quality/words";
import { ITEM_KINDS, QUALITY_STAGES, type Bound, type ItemKind, type QualityStage, type TemplateDef, type TemplateItem, type TemplateSection } from "@/lib/quality/types";
import type { QualityTemplate } from "@/lib/types";
import { ArrowIcon, CrossIcon, Fold, send } from "./shared";
import css from "./Quality.module.css";

type Head = { name: string; code: string; stage: QualityStage; product_group: string; active: boolean };
const BLANK: TemplateDef = { sections: [{ id: "section_1", title: "Section 1", items: [] }], signoffs: [] };

const move = <T,>(list: T[], i: number, by: number): T[] => {
  const to = i + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[i], next[to]] = [next[to], next[i]];
  return next;
};

function Moves({ label, onUp, onDown, onRemove }: { label: string; onUp: () => void; onDown: () => void; onRemove: () => void }) {
  return (
    <span className={css.tri}>
      <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md bpm-btn-icon" aria-label={`Move ${label} up`} onClick={onUp}><ArrowIcon up /></button>
      <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md bpm-btn-icon" aria-label={`Move ${label} down`} onClick={onDown}><ArrowIcon /></button>
      <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md bpm-btn-icon" aria-label={`Remove ${label}`} onClick={onRemove}><CrossIcon /></button>
    </span>
  );
}

export default function TemplateEditor({ template, canEdit }: { template: QualityTemplate | null; canEdit: boolean }) {
  const router = useRouter();
  const [head, setHead] = useState<Head>({
    name: template?.name ?? "", code: template?.code ?? "", stage: template?.stage ?? "pre_pour",
    product_group: template?.product_group ?? "", active: template?.active ?? true,
  });
  const [def, setDef] = useState<TemplateDef>(template?.definition ?? BLANK);
  const [open, setOpen] = useState<string>(def.sections[0]?.id ?? "");
  const [editing, setEditing] = useState<{ s: number; i: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const { dirty, markSaved } = useSettingsDirty({ head, def });
  useEffect(() => { if (dirty) setSaved(false); }, [dirty]);

  const ids = () => new Set(def.sections.flatMap((s) => s.items.map((i) => i.id)));
  const setSection = (s: number, patch: Partial<TemplateSection>) => setDef((d) => ({ ...d, sections: d.sections.map((x, n) => (n === s ? { ...x, ...patch } : x)) }));
  const setItems = (s: number, items: TemplateItem[]) => setSection(s, { items });

  function addSection() {
    const id = slugId(`section ${def.sections.length + 1}`, new Set(def.sections.map((s) => s.id)));
    setDef({ ...def, sections: [...def.sections, { id, title: `Section ${def.sections.length + 1}`, items: [] }] });
    setOpen(id);
  }
  function addItem(s: number) {
    const item: TemplateItem = { id: slugId("item", ids()), label: "New item", kind: "ok" };
    setItems(s, [...def.sections[s].items, item]);
    setEditing({ s, i: def.sections[s].items.length });
  }

  async function save() {
    const checked = parseTemplateDef(def);
    if (!checked.ok) { setProblem(checked.error); return; }
    if (!head.name.trim()) { setProblem("Give the template a name"); return; }
    setSaving(true); setProblem("");
    const body = { ...head, code: head.code || null, product_group: head.product_group || null, definition: checked.value };
    const r = await send<{ template: QualityTemplate }>(template ? `/api/quality/templates/${template.id}` : "/api/quality/templates", template ? "PATCH" : "POST", body);
    setSaving(false);
    if (!r.ok) { setProblem(r.error); return; }
    markSaved({ head, def });
    setSaved(true);
    if (!template) router.replace(ROUTES.qualityTemplate(r.data.template.id));
    else router.refresh();
  }

  const section = editing ? def.sections[editing.s] : null;
  const item = editing && section ? section.items[editing.i] : null;

  return (
    <div className={css.stack}>
      <TabTitle title={template?.name ?? "New template"} />
      <TopAlert message={problem} />
      {canEdit && <HeaderSave dirty={dirty} saving={saving} saved={saved} onSave={() => void save()} />}
      {canEdit && template && <div className={css.hint}>Checks already started keep the version they were made with. <InfoTip label="Version">{QUALITY_TIPS.templateVersion}</InfoTip></div>}
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className={css.editor}>
          <div className={css.stack}>
            <div className={css.card}>
              <Field label="Name" required keyField><input className={`bpm-input ${css.input}`} value={head.name} maxLength={120} onChange={(e) => setHead({ ...head, name: e.target.value })} data-guide="quality.template.name" /></Field>
              <Field label="Code"><input className={`bpm-input ${css.input}`} value={head.code} maxLength={40} onChange={(e) => setHead({ ...head, code: e.target.value })} data-guide="quality.template.code" /></Field>
              <Field label="Stage">
                <select className={`bpm-input ${css.input}`} value={head.stage} onChange={(e) => setHead({ ...head, stage: e.target.value as QualityStage })} data-guide="quality.template.stage">
                  {QUALITY_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                </select>
              </Field>
              <Field label="Product group">
                <input className={`bpm-input ${css.input}`} list="quality-groups" value={groupLabel(head.product_group)} maxLength={40} onChange={(e) => setHead({ ...head, product_group: groupValue(e.target.value) })} data-guide="quality.template.group" />
              </Field>
              <datalist id="quality-groups">{PRODUCT_GROUPS.map((g) => <option key={g} value={g} />)}</datalist>
              <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
                <input type="checkbox" checked={head.active} onChange={(e) => setHead({ ...head, active: e.target.checked })} style={{ width: 20, height: 20 }} data-guide="quality.template.active" /> Active
              </label>
            </div>
            <div className={css.card}>
              <div className={css.itemLabel}>Sign-off roles <InfoTip label="Sign-off roles">{QUALITY_TIPS.signoff}</InfoTip></div>
              {def.signoffs.map((r, i) => (
                <div key={r.id} className={css.listRow}>
                  <input className={`bpm-input ${css.grow} ${css.input}`} aria-label="Role name" value={r.label} maxLength={80} onChange={(e) => setDef({ ...def, signoffs: def.signoffs.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)) })} />
                  <label className={css.row} style={{ minHeight: 44 }}>
                    <input type="checkbox" checked={!!r.external} onChange={(e) => setDef({ ...def, signoffs: def.signoffs.map((x, n) => (n === i ? { ...x, external: e.target.checked || undefined } : x)) })} style={{ width: 20, height: 20 }} /> Outside person
                  </label>
                  <Moves label={r.label} onUp={() => setDef({ ...def, signoffs: move(def.signoffs, i, -1) })} onDown={() => setDef({ ...def, signoffs: move(def.signoffs, i, 1) })} onRemove={() => setDef({ ...def, signoffs: def.signoffs.filter((_, n) => n !== i) })} />
                </div>
              ))}
              {def.signoffs.length < 6 && (
                <Button variant="quiet" onClick={() => setDef({ ...def, signoffs: [...def.signoffs, { id: slugId("role", new Set(def.signoffs.map((r) => r.id))), label: "New role" }] })} data-guide="quality.template.add_role">Add role</Button>
              )}
            </div>
          </div>
          <div className={css.stack}>
            {def.sections.map((s, si) => (
              <Fold key={s.id} id={`template.${s.id}`} title={s.title || "Section"} count={s.items.length} open={open === s.id} onToggle={() => setOpen(open === s.id ? "" : s.id)}>
                <div className={css.row} style={{ margin: "8px 0" }}>
                  <input className={`bpm-input ${css.grow} ${css.input}`} aria-label="Section title" value={s.title} maxLength={120} onChange={(e) => setSection(si, { title: e.target.value })} data-guide="quality.template.section_title" />
                  <Moves label="section" onUp={() => setDef({ ...def, sections: move(def.sections, si, -1) })} onDown={() => setDef({ ...def, sections: move(def.sections, si, 1) })} onRemove={() => { if (window.confirm(`Remove "${s.title}" and its items?`)) setDef({ ...def, sections: def.sections.filter((_, n) => n !== si) }); }} />
                </div>
                <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
                  <input type="checkbox" checked={!!s.repeat} style={{ width: 20, height: 20 }} data-guide="quality.template.repeating"
                    onChange={(e) => setSection(si, e.target.checked ? { repeat: { label: "Row", min: 1, max: 20, start: 1 } } : { repeat: undefined, rules: undefined })} />
                  Repeating rows <InfoTip label="Repeating rows">{QUALITY_TIPS.repeating}</InfoTip>
                </label>
                {s.repeat && (
                  <div className={css.row}>
                    <input className={`bpm-input ${css.input}`} style={{ width: 140 }} aria-label="What each row is" value={s.repeat.label} onChange={(e) => setSection(si, { repeat: { ...s.repeat!, label: e.target.value } })} />
                    <label className={css.hint}>Start <input type="number" min={0} max={60} className={`bpm-input ${css.number}`} style={{ width: 80 }} value={s.repeat.start} onChange={(e) => setSection(si, { repeat: { ...s.repeat!, start: Number(e.target.value) } })} /></label>
                    <label className={css.hint}>Max <input type="number" min={1} max={60} className={`bpm-input ${css.number}`} style={{ width: 80 }} value={s.repeat.max} onChange={(e) => setSection(si, { repeat: { ...s.repeat!, max: Number(e.target.value) } })} /></label>
                  </div>
                )}
                <table className={css.table}>
                  <thead><tr><th>Label</th><th>Kind</th>{!s.repeat && <th>Per piece <InfoTip label="Per piece">{QUALITY_TIPS.perPiece}</InfoTip></th>}<th>Required</th><th>Order</th></tr></thead>
                  <tbody>
                    {s.items.map((it, ii) => (
                      <tr key={it.id}>
                        <td><button type="button" className={css.open} onClick={() => setEditing({ s: si, i: ii })} data-guide="quality.template.item">{it.label}</button></td>
                        <td data-label="Kind">{KIND_LABEL[it.kind]}</td>
                        {!s.repeat && <td data-label="Per piece">{it.per === "subject" ? "Yes" : "No"}</td>}
                        <td data-label="Required">{isRequired(it) ? "Yes" : "No"}</td>
                        <td><Moves label={it.label} onUp={() => setItems(si, move(s.items, ii, -1))} onDown={() => setItems(si, move(s.items, ii, 1))} onRemove={() => setItems(si, s.items.filter((_, n) => n !== ii))} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Button variant="quiet" onClick={() => addItem(si)} data-guide="quality.template.add_item">Add item</Button>
                {s.repeat && <MeanRule section={s} all={def} onChange={(rules) => setSection(si, { rules })} />}
              </Fold>
            ))}
            {def.sections.length < 20 && <div><Button onClick={addSection} data-guide="quality.template.add_section">Add section</Button></div>}
          </div>
        </div>
      </fieldset>
      {editing && section && item && (
        <ItemPanel
          item={item} section={section} def={def} readOnly={!canEdit}
          onClose={() => setEditing(null)}
          onChange={(next) => setItems(editing.s, section.items.map((x, n) => (n === editing.i ? next : x)))}
        />
      )}
    </div>
  );
}

/** The numbers an item may be compared with: check-level ones and, in a table, the row's own. */
function sources(def: TemplateDef, section: TemplateSection, self?: string): TemplateItem[] {
  const numeric = (i: TemplateItem) => (i.kind === "number" || i.kind === "measure") && i.id !== self;
  const flat = def.sections.filter((s) => !s.repeat).flatMap((s) => s.items.filter((i) => numeric(i) && i.per !== "subject"));
  return section.repeat ? [...section.items.filter(numeric), ...flat] : flat;
}

function MeanRule({ section, all, onChange }: { section: TemplateSection; all: TemplateDef; onChange: (rules: TemplateSection["rules"]) => void }) {
  const rule = section.rules?.[0];
  const rows = section.items.filter((i) => i.kind === "number" || i.kind === "measure");
  const from = sources(all, section, rule?.item);
  if (!rows.length || !from.length) return null;
  return (
    <div className={css.item}>
      <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
        <input type="checkbox" checked={!!rule} style={{ width: 20, height: 20 }}
          onChange={(e) => onChange(e.target.checked ? [{ kind: "mean_within", item: rows[0].id, nominalFrom: from.find((i) => i.id !== rows[0].id)?.id ?? from[0].id, pct: 5 }] : undefined)} />
        Mean rule <InfoTip label="Mean rule">{QUALITY_TIPS.meanRule}</InfoTip>
      </label>
      {rule && (
        <div className={css.row}>
          <span className={css.muted}>Mean of</span>
          <select className={`bpm-input ${css.input}`} aria-label="Mean of" value={rule.item} onChange={(e) => onChange([{ ...rule, item: e.target.value }])}>{rows.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select>
          <span className={css.muted}>within ±</span>
          <input type="number" min={0} max={100} className={`bpm-input ${css.number}`} style={{ width: 80 }} aria-label="Percent" value={rule.pct} onChange={(e) => onChange([{ ...rule, pct: Number(e.target.value) }])} />
          <span className={css.muted}>% of</span>
          <select className={`bpm-input ${css.input}`} aria-label="Required value" value={rule.nominalFrom} onChange={(e) => onChange([{ ...rule, nominalFrom: e.target.value }])}>{sources(all, section, rule.item).map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select>
        </div>
      )}
    </div>
  );
}

const asNumber = (v: string): number | undefined => (v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

function ItemPanel({ item, section, def, readOnly, onChange, onClose }: { item: TemplateItem; section: TemplateSection; def: TemplateDef; readOnly: boolean; onChange: (i: TemplateItem) => void; onClose: () => void }) {
  const from = sources(def, section, item.id);
  const set = (patch: Partial<TemplateItem>) => onChange({ ...item, ...patch });
  const bound: Bound = item.bound ?? { mode: "range" };
  const setKind = (kind: ItemKind) => set({
    kind,
    bound: kind === "measure" ? item.bound ?? { mode: "range", min: 0 } : undefined,
    options: kind === "choice" ? item.options ?? ["Yes", "No"] : undefined,
    na: undefined,
  });
  const source = (label: string, value: string | undefined, onPick: (v: string | undefined) => void) => (
    <Field label={label}>
      <select className={`bpm-input ${css.input}`} value={value ?? ""} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">Typed value</option>
        {from.map((i) => <option key={i.id} value={i.id}>From: {i.label}</option>)}
      </select>
    </Field>
  );
  const numberField = (label: string, value: number | undefined, onPick: (v: number | undefined) => void) => (
    <Field label={label}><input type="number" step="any" className={`bpm-input ${css.input}`} value={value ?? ""} onChange={(e) => onPick(asNumber(e.target.value))} /></Field>
  );

  return (
    <SidePanel title="Item" onClose={onClose}>
      <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
        <Field label="Label" required><input className={`bpm-input ${css.input}`} value={item.label} maxLength={120} onChange={(e) => set({ label: e.target.value })} data-guide="quality.item.label" /></Field>
        <Field label="Kind">
          <select className={`bpm-input ${css.input}`} value={item.kind} onChange={(e) => setKind(e.target.value as ItemKind)} data-guide="quality.item.kind">
            {ITEM_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <div className={css.row}>
          {!section.repeat && (
            <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}><input type="checkbox" checked={item.per === "subject"} onChange={(e) => set({ per: e.target.checked ? "subject" : undefined })} style={{ width: 20, height: 20 }} /> Per piece</label>
          )}
          <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}><input type="checkbox" checked={isRequired(item)} onChange={(e) => set({ required: e.target.checked === defaultRequired(item.kind) ? undefined : e.target.checked })} style={{ width: 20, height: 20 }} /> Required</label>
          {item.kind === "ok" && (
            <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}><input type="checkbox" checked={item.na !== false} onChange={(e) => set({ na: e.target.checked ? undefined : false })} style={{ width: 20, height: 20 }} /> Offer N/A</label>
          )}
        </div>
        {(item.kind === "measure" || item.kind === "number") && (
          <Field label="Unit"><input className={`bpm-input ${css.input}`} value={item.unit ?? ""} maxLength={12} onChange={(e) => set({ unit: e.target.value || undefined })} /></Field>
        )}
        {item.kind === "measure" && (
          <>
            <Field label="Compare with" info={QUALITY_TIPS.tolerance}>
              <select className={`bpm-input ${css.input}`} value={bound.mode} onChange={(e) => set({ bound: e.target.value === "nominal" ? { mode: "nominal", nominal: 0, tol: 0, tolKind: "abs" } : { mode: "range", min: 0 } })}>
                <option value="range">A fixed range</option>
                <option value="nominal">A required value ± tolerance</option>
              </select>
            </Field>
            {bound.mode === "range" ? (
              <div className={css.grid2}>
                {bound.minFrom ? source("Lowest", bound.minFrom, (v) => set({ bound: { ...bound, minFrom: v } })) : numberField("Lowest", bound.min, (v) => set({ bound: { ...bound, min: v } }))}
                {bound.maxFrom ? source("Highest", bound.maxFrom, (v) => set({ bound: { ...bound, maxFrom: v } })) : numberField("Highest", bound.max, (v) => set({ bound: { ...bound, max: v } }))}
                {from.length > 0 && source("Lowest taken from", bound.minFrom, (v) => set({ bound: { ...bound, minFrom: v, min: undefined } }))}
                {from.length > 0 && source("Highest taken from", bound.maxFrom, (v) => set({ bound: { ...bound, maxFrom: v, max: undefined } }))}
              </div>
            ) : (
              <div className={css.grid2}>
                {from.length > 0 && source("Required value", bound.nominalFrom, (v) => set({ bound: { ...bound, nominalFrom: v, nominal: v ? undefined : 0 } }))}
                {!bound.nominalFrom && numberField("Value", bound.nominal, (v) => set({ bound: { ...bound, nominal: v } }))}
                {numberField("Tolerance ±", bound.tol, (v) => set({ bound: { ...bound, tol: v ?? 0 } }))}
                <Field label="Tolerance in">
                  <select className={`bpm-input ${css.input}`} value={bound.tolKind} onChange={(e) => set({ bound: { ...bound, tolKind: e.target.value === "pct" ? "pct" : "abs" } })}>
                    <option value="abs">{item.unit || "Units"}</option>
                    <option value="pct">%</option>
                  </select>
                </Field>
              </div>
            )}
          </>
        )}
        {item.kind === "choice" && (
          <Field label="Choices" hint="One per line">
            <textarea className="bpm-input" rows={4} value={(item.options ?? []).join("\n")} onChange={(e) => set({ options: e.target.value.split("\n") })} />
          </Field>
        )}
        <Field label="Hint"><input className={`bpm-input ${css.input}`} value={item.hint ?? ""} maxLength={160} onChange={(e) => set({ hint: e.target.value || undefined })} /></Field>
      </fieldset>
    </SidePanel>
  );
}
