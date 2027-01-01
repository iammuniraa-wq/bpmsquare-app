"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFeel } from "@/components/FeelProvider";
import { c } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import { useSettings, ACCENT_PRESETS } from "@/lib/settings";
import Button from "@/components/ui/Button";
import MoreMenu from "@/components/ui/MoreMenu";
import StatusPill from "@/components/ui/StatusPill";
import SettingsPageHeader from "@/components/settings/SettingsPageHeader";
import { SettingsHeaderActions } from "@/components/settings/SettingsHeaderActions";
import { useTenant } from "@/lib/tenant-context";
import type { TenantFeatures } from "@/lib/constants";

type ObjectType = "account" | "contact" | "case" | "quote" | "work_order" | "asset" | "supplier" | "inventory" | "purchase_order" | "invoice" | "employee" | "product" | "project" | "opportunity" | "rfq" | "estimate" | "process_study" | "abm_program" | "abm_target" | "abm_member" | "standard_quote" | "sales_order" | "warehouse" | "goods_receipt" | "delivery" | "fin_journal" | "fin_account" | "fin_payment" | "supplier_bill";
type FieldType = "text" | "number" | "date" | "select" | "checkbox" | "textarea";

interface CustomField {
  id: string;
  object_type: ObjectType;
  field_key: string;
  field_label: string;
  field_type: FieldType;
  options: string[] | null;
  is_required: boolean;
  position: number;
}

// Each tab is tied to the module feature that owns the object, so a tenant
// only configures fields for objects they actually have (a Workforce-only
// tenant sees just Employee; a CRM tenant without WFM never sees it).
const OBJECTS: { key: ObjectType; label: string; icon: string; featureKey: keyof TenantFeatures }[] = [
  { key: "account",    label: "Account",    icon: "▣", featureKey: "accounts" },
  { key: "contact",    label: "Contact",    icon: "◉", featureKey: "contacts" },
  { key: "case",       label: "Case",       icon: "◉", featureKey: "cases" },
  { key: "quote",      label: "Quote",      icon: "₹", featureKey: "quotations" },
  { key: "standard_quote", label: "Standard Quote", icon: "≡", featureKey: "standard_quotes" },
  { key: "sales_order", label: "Sales Order", icon: "▣", featureKey: "sales_orders" },
  { key: "warehouse",   label: "Warehouse",   icon: "▥", featureKey: "logistics" },
  { key: "goods_receipt", label: "Goods receipt", icon: "↓", featureKey: "logistics" },
  { key: "delivery",    label: "Delivery",    icon: "↑", featureKey: "logistics" },
  { key: "fin_journal", label: "Journal",     icon: "≣", featureKey: "finance" },
  { key: "fin_account", label: "Ledger account", icon: "#", featureKey: "finance" },
  { key: "fin_payment", label: "Receipt / payment", icon: "⇄", featureKey: "finance" },
  { key: "supplier_bill", label: "Supplier bill", icon: "⎘", featureKey: "finance" },
  { key: "work_order", label: "Work Order", icon: "▤", featureKey: "work_orders" },
  { key: "asset",      label: "Asset",      icon: "◧", featureKey: "assets" },
  { key: "supplier",       label: "Supplier",        icon: "◫", featureKey: "suppliers" },
  { key: "product",        label: "Product",         icon: "▩", featureKey: "products" },
  { key: "inventory",      label: "Inventory",       icon: "▨", featureKey: "purchasing" },
  { key: "purchase_order", label: "Purchase Order",  icon: "⇱", featureKey: "purchasing" },
  { key: "invoice",        label: "Invoice",         icon: "⊟", featureKey: "invoices" },
  { key: "employee",       label: "Employee",        icon: "⚇", featureKey: "business_roles" },
  { key: "project",        label: "Project (workforce)", icon: "▦", featureKey: "wfm_projects" },
  { key: "opportunity",    label: "Deal (pipeline)",     icon: "◈", featureKey: "pipeline" },
  { key: "rfq",            label: "RFQ",                 icon: "⇄", featureKey: "rfq" },
  { key: "estimate",       label: "Estimate",            icon: "∑", featureKey: "estimator" },
  { key: "process_study",  label: "Study",               icon: "◇", featureKey: "process_studio" },
  { key: "abm_program",    label: "ABM program",         icon: "◎", featureKey: "abm" },
  { key: "abm_target",     label: "ABM target account",  icon: "◉", featureKey: "abm" },
  { key: "abm_member",     label: "ABM buying group member", icon: "☰", featureKey: "abm" },
];

const FIELD_TYPES: { key: FieldType; label: string }[] = [
  { key: "text",     label: "Text" },
  { key: "number",   label: "Number" },
  { key: "date",     label: "Date" },
  { key: "select",   label: "Dropdown (select)" },
  { key: "checkbox", label: "Checkbox (yes/no)" },
  { key: "textarea", label: "Long text" },
];

const FIELD_TYPE_ICON: Record<FieldType, string> = {
  text: "T",
  number: "#",
  date: "📅",
  select: "▾",
  checkbox: "☑",
  textarea: "¶",
};

function toKey(label: string): string {
  const raw = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return `cf_${raw}`;
}

// ── Empty add-form state ──────────────────────────────────────────────────────

function emptyForm() {
  return { field_label: "", field_type: "text" as FieldType, is_required: false, options_raw: "" };
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function CustomFieldsPage() {
  const { settings } = useSettings();
  const accent = ACCENT_PRESETS[settings.accentPreset].color;
  const tenant = useTenant();
  const visibleObjects = OBJECTS.filter((o) => tenant?.features?.[o.featureKey] === true);

  const [activeObj, setActiveObj] = useState<ObjectType>("account");
  const [fields, setFields]       = useState<CustomField[]>([]);
  const [loading, setLoading]     = useState(false);
  const [saving, setSaving]       = useState(false);
  const [error, setError]         = useState<string | null>(null);

  const [form, setForm]           = useState(emptyForm());
  const [showForm, setShowForm]   = useState(false);

  const [editId, setEditId]       = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");

  const [deleting, setDeleting]   = useState<string | null>(null);

  // Drag-to-reorder
  const dragId    = useRef<string | null>(null);
  const dragOver  = useRef<string | null>(null);
  const [dragActive, setDragActive] = useState<string | null>(null);

  const fetchFields = useCallback(async (obj: ObjectType) => {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/settings/custom-fields?object=${obj}`);
    const json = await res.json();
    setLoading(false);
    if (!res.ok) { setError(json.error); return; }
    setFields(json);
  }, []);

  useEffect(() => { fetchFields(activeObj); }, [activeObj, fetchFields]);

  // The "account" default may be a hidden tab (e.g. a Workforce-only
  // tenant) -- snap to the first visible object once features are known.
  useEffect(() => {
    if (visibleObjects.length > 0 && !visibleObjects.some((o) => o.key === activeObj)) {
      setActiveObj(visibleObjects[0].key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant, activeObj]);

  const switchObject = (obj: ObjectType) => {
    setActiveObj(obj);
    setShowForm(false);
    setEditId(null);
    setForm(emptyForm());
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.field_label.trim()) return;
    setSaving(true);
    setError(null);

    const options =
      form.field_type === "select"
        ? form.options_raw.split(",").map((s) => s.trim()).filter(Boolean)
        : null;

    const res = await fetch("/api/settings/custom-fields", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        object_type: activeObj,
        field_label: form.field_label.trim(),
        field_type:  form.field_type,
        is_required: form.is_required,
        options,
      }),
    });
    const json = await res.json();
    setSaving(false);
    if (!res.ok) { setError(json.error); return; }
    setFields((prev) => [...prev, json]);
    setForm(emptyForm());
    setShowForm(false);
  };

  const startEdit = (f: CustomField) => {
    setEditId(f.id);
    setEditLabel(f.field_label);
  };

  const saveEdit = async (f: CustomField) => {
    if (!editLabel.trim() || editLabel === f.field_label) { setEditId(null); return; }
    const res = await fetch(`/api/settings/custom-fields/${f.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field_label: editLabel.trim() }),
    });
    const json = await res.json();
    if (!res.ok) { setError(json.error); return; }
    setFields((prev) => prev.map((x) => x.id === f.id ? json : x));
    setEditId(null);
  };

  const { confirm } = useFeel();
  const deleteField = async (id: string) => {
    if (!(await confirm({ title: "Delete this custom field?", body: "Every value already captured in it is lost, on every record.", tone: "danger" }))) return;
    setDeleting(id);
    const res = await fetch(`/api/settings/custom-fields/${id}`, { method: "DELETE" });
    setDeleting(null);
    if (!res.ok) { const j = await res.json(); setError(j.error); return; }
    setFields((prev) => prev.filter((f) => f.id !== id));
  };

  const handleDragEnd = async () => {
    setDragActive(null);
    if (!dragId.current || !dragOver.current || dragId.current === dragOver.current) return;

    const from = fields.findIndex((f) => f.id === dragId.current);
    const to   = fields.findIndex((f) => f.id === dragOver.current);
    if (from === -1 || to === -1) return;

    const reordered = [...fields];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    const withPositions = reordered.map((f, i) => ({ ...f, position: i }));
    setFields(withPositions);

    // Persist all new positions
    await Promise.all(
      withPositions.map((f) =>
        fetch(`/api/settings/custom-fields/${f.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ position: f.position }),
        })
      )
    );

    dragId.current   = null;
    dragOver.current = null;
  };

  const toggleRequired = async (f: CustomField) => {
    const res = await fetch(`/api/settings/custom-fields/${f.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_required: !f.is_required }),
    });
    const json = await res.json();
    if (!res.ok) { setError(json.error); return; }
    setFields((prev) => prev.map((x) => x.id === f.id ? json : x));
  };

  const generatedKey = toKey(form.field_label);

  return (
    <div style={{ maxWidth: 720 }}>

      <SettingsPageHeader title="Custom fields" subtitle="Add fields to any object — they are automatically included in the API and MCP" />
      <SettingsHeaderActions>
        <Button variant="primary" onClick={() => { setShowForm((v) => !v); setEditId(null); setForm(emptyForm()); }} aria-expanded={showForm}>
          {showForm ? "Cancel" : "+ New field"}
        </Button>
      </SettingsHeaderActions>

      {error && (
        <div style={{ marginBottom: 14, padding: "10px 14px", background: "var(--redbg)", color: "var(--redink)", borderRadius: 8, fontSize: 13, border: "1px solid var(--err-line)" }}>
          {error}
        </div>
      )}

      {/* Object tab bar */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
        {visibleObjects.map((obj) => {
          const active = activeObj === obj.key;
          return (
            <button
              key={obj.key}
              onClick={() => switchObject(obj.key)}
              style={{
                display: "flex", alignItems: "center", gap: 6,
                padding: "7px 14px", borderRadius: 8, fontSize: 12.5, fontWeight: active ? 600 : 400,
                border: active ? `2px solid ${accent}` : `1px solid ${c.line}`,
                background: active ? `${accent}18` : "var(--panel)",
                color: active ? accent : c.muted,
                cursor: "pointer", transition: "all 0.12s",
              }}
            >
              <span style={{ fontSize: 14 }}>{obj.icon}</span>
              {obj.label}
            </button>
          );
        })}
      </div>

      {/* Field list */}
      <div style={{ ...cardStyle, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          <div>
            <div className="bpm-t-section">
              {OBJECTS.find((o) => o.key === activeObj)?.label} fields
            </div>
            <div className="bpm-t-help" style={{ marginTop: 2 }}>
              {fields.length === 0 ? "No custom fields yet" : `${fields.length} field${fields.length !== 1 ? "s" : ""}`}
            </div>
          </div>
        </div>

        {/* Add form */}
        {showForm && (
          <form onSubmit={handleAdd} style={{ background: c.panel2, borderRadius: 10, padding: 14, marginBottom: 14, border: `1px solid ${c.line}` }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
              <div>
                <label className="bpm-t-label" style={{ display: "block", marginBottom: 4 }}>
                  Field label *
                </label>
                <input
                  value={form.field_label}
                  onChange={(e) => setForm((f) => ({ ...f, field_label: e.target.value }))}
                  placeholder="e.g. Machine serial number"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: `1px solid ${c.line}`, fontSize: 13, color: c.ink, boxSizing: "border-box", outline: "none" }}
                />
                {form.field_label && (
                  <div style={{ fontSize: 10.5, color: c.hint, marginTop: 3 }}>
                    API key: <code style={{ fontFamily: "monospace" }}>{generatedKey}</code>
                  </div>
                )}
              </div>
              <div>
                <label className="bpm-t-label" style={{ display: "block", marginBottom: 4 }}>
                  Field type *
                </label>
                <select
                  value={form.field_type}
                  onChange={(e) => setForm((f) => ({ ...f, field_type: e.target.value as FieldType }))}
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: `1px solid ${c.line}`, fontSize: 13, color: c.ink, background: "var(--panel)", boxSizing: "border-box" }}
                >
                  {FIELD_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </div>
            </div>

            {form.field_type === "select" && (
              <div style={{ marginBottom: 10 }}>
                <label className="bpm-t-label" style={{ display: "block", marginBottom: 4 }}>
                  Options (comma-separated) *
                </label>
                <input
                  value={form.options_raw}
                  onChange={(e) => setForm((f) => ({ ...f, options_raw: e.target.value }))}
                  placeholder="e.g. Low, Medium, High"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: `1px solid ${c.line}`, fontSize: 13, color: c.ink, boxSizing: "border-box", outline: "none" }}
                />
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: c.ink }}>
                <input
                  type="checkbox"
                  checked={form.is_required}
                  onChange={(e) => setForm((f) => ({ ...f, is_required: e.target.checked }))}
                  style={{ width: 15, height: 15, accentColor: accent }}
                />
                Required field
              </label>
              <Button type="submit" variant="primary" loading={saving} disabled={!form.field_label.trim()}>
                {saving ? "Saving…" : "Add field"}
              </Button>
            </div>
          </form>
        )}

        {/* Field rows */}
        {loading ? (
          <div style={{ textAlign: "center", padding: "24px 0", color: c.muted, fontSize: 13 }}>Loading…</div>
        ) : fields.length === 0 ? (
          <div style={{ textAlign: "center", padding: "28px 0", color: c.hint, fontSize: 13 }}>
            No custom fields for {OBJECTS.find((o) => o.key === activeObj)?.label} yet.
            <br />
            <span style={{ fontSize: 12 }}>Use &quot;+ New field&quot; to create the first one.</span>
          </div>
        ) : (
          <div>
            {fields.map((field, idx) => (
              <div
                key={field.id}
                draggable
                onDragStart={() => { dragId.current = field.id; setDragActive(field.id); }}
                onDragEnter={() => { dragOver.current = field.id; }}
                onDragOver={(e) => e.preventDefault()}
                onDragEnd={handleDragEnd}
                style={{
                  display: "flex", alignItems: "center", gap: 12,
                  padding: "11px 0",
                  borderTop: idx > 0 ? `1px solid ${c.line}` : undefined,
                  opacity: dragActive === field.id ? 0.35 : 1,
                  transition: "opacity 0.12s",
                  cursor: "default",
                }}
              >
                {/* Drag handle */}
                <div style={{ color: c.hint, fontSize: 16, flexShrink: 0, cursor: "grab", lineHeight: 1, userSelect: "none" }} title="Drag to reorder">⠿</div>

                {/* Type badge */}
                <div style={{ width: 30, height: 30, borderRadius: 7, background: `${accent}18`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontSize: 13, fontWeight: 700, color: accent }}>
                  {FIELD_TYPE_ICON[field.field_type]}
                </div>

                {/* Label + meta */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  {editId === field.id ? (
                    <input
                      autoFocus
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      onBlur={() => saveEdit(field)}
                      onKeyDown={(e) => { if (e.key === "Enter") saveEdit(field); if (e.key === "Escape") setEditId(null); }}
                      style={{ padding: "4px 8px", borderRadius: 6, border: `1px solid ${accent}`, fontSize: 13, color: c.ink, width: "100%", outline: "none" }}
                    />
                  ) : (
                    <div style={{ fontSize: 13, fontWeight: 500, color: c.ink }}>
                      {field.field_label}
                    </div>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
                    <code style={{ fontSize: 10.5, color: c.hint, fontFamily: "monospace" }}>{field.field_key}</code>
                    <span style={{ fontSize: 10.5, color: c.hint }}>·</span>
                    <span style={{ fontSize: 10.5, color: c.hint }}>{FIELD_TYPES.find((t) => t.key === field.field_type)?.label}</span>
                    {field.options && (
                      <>
                        <span style={{ fontSize: 10.5, color: c.hint }}>·</span>
                        <span style={{ fontSize: 10.5, color: c.hint }}>{field.options.join(", ")}</span>
                      </>
                    )}
                  </div>
                </div>

                <StatusPill label={field.is_required ? "Required" : "Optional"} tone={field.is_required ? "amber" : "blue"} />

                <MoreMenu
                  label={`Actions for ${field.field_label}`}
                  items={[
                    { label: "Rename", onSelect: () => startEdit(field) },
                    { label: field.is_required ? "Make optional" : "Make required", onSelect: () => { void toggleRequired(field); } },
                    { label: "Delete", onSelect: () => { void deleteField(field.id); }, danger: true },
                  ]}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Info callout */}
      <div style={{ ...cardStyle, background: `${accent}0c`, border: `1px solid ${accent}30` }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: accent, marginBottom: 6 }}>How custom fields work</div>
        <ul style={{ margin: 0, padding: "0 0 0 18px", fontSize: 12.5, color: c.muted, lineHeight: 1.8 }}>
          <li>Fields use a <code style={{ fontFamily: "monospace", background: c.panel2, padding: "1px 5px", borderRadius: 4 }}>cf_</code> prefix to mark them as tenant-specific</li>
          <li>Values are stored in a <code style={{ fontFamily: "monospace", background: c.panel2, padding: "1px 5px", borderRadius: 4 }}>custom_data</code> column on each object record</li>
          <li>Custom fields appear automatically in <strong>/api/v1</strong> responses under the <code style={{ fontFamily: "monospace", background: c.panel2, padding: "1px 5px", borderRadius: 4 }}>custom_data</code> key</li>
          <li>MCP tools include field definitions so AI assistants know what data exists</li>
          <li>Renaming a label is safe — the API key (<code style={{ fontFamily: "monospace" }}>cf_*</code>) never changes after creation</li>
        </ul>
      </div>
    </div>
  );
}
