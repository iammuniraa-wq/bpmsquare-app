"use client";

import { useState, useTransition } from "react";
import { CURRENCIES, DEFAULT_CURRENCY, type CurrencyCode } from "@/lib/currency";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import type { TenantFeatures } from "@/lib/tenant";
import { withNewWorkspaceDefaults } from "@/lib/moduleDependencies";

const FEATURE_LABELS: { key: keyof TenantFeatures; label: string; premium?: boolean }[] = [
  { key: "leads",        label: "Leads" },
  { key: "pipeline",     label: "Pipeline" },
  { key: "amc",          label: "AMC Contracts" },
  { key: "dispatch",     label: "Dispatch" },
  { key: "invoices",     label: "Invoices" },
  { key: "partners",     label: "Partners" },
  { key: "purchasing",   label: "Inventory & Purchasing" },
  { key: "marketing",    label: "Marketing campaigns" },
  { key: "ai_assistant", label: "AI Assistant", premium: true },
  { key: "db_export",    label: "DB Export",    premium: true },
  { key: "data_migration", label: "Migration (moves data from an old Dynamics system into Dynamics 365)", premium: true },
  { key: "change_history",         label: "Change History" },
  { key: "outbound_email",         label: "Outbound Emails" },
  { key: "business_roles",         label: "Business Roles" },
  { key: "standard_quotes",        label: "Standard Quotes" },
  { key: "sales_orders",           label: "Sales Orders" },
  { key: "einvoicing_ksa",         label: "Saudi e-invoicing (data readiness)" },
  { key: "gcc_tender",             label: "GCC tender deals" },
  { key: "deal_room",              label: "Deal Room (reserved, no effect yet)" },
  { key: "contract_projects",      label: "Contract projects" },
  { key: "contract_buildings",     label: "Buildings and element codes" },
  { key: "drawing_register",       label: "Drawing register" },
  { key: "site_receipts",          label: "Site receipts" },
  { key: "site_expenses",          label: "Site expenses" },
  { key: "project_dashboards",     label: "Project cost and profitability dashboards (needs Contract projects)" },
  { key: "erp_insights",           label: "D365 insights: production read-back (needs Contract projects and Finance & Operations)" },
  { key: "production_visualize",  label: "Visualize production orders (needs D365 insights)" },
  { key: "production_plan",       label: "Production plan (plant board and release to D365)" },
  { key: "quality",               label: "Quality (checks, tests and NCRs)" },
  { key: "gmail_reply_threading",  label: "Gmail reply-threading" },
  { key: "quote_lines_dw",         label: "Quote Lines (Data Workbench)" },
  { key: "wfm",                    label: "Workforce (Attendance & Leave)" },
  { key: "wfm_projects",           label: "Workforce — Project Costing" },
  { key: "accounts",       label: "Accounts" },
  { key: "contacts",       label: "Contacts" },
  { key: "quotations",     label: "Quotations" },
  { key: "cases",          label: "Cases" },
  { key: "work_orders",    label: "Work Orders" },
  { key: "technicians",    label: "Technicians" },
  { key: "assets",         label: "Assets" },
  { key: "suppliers",      label: "Suppliers" },
  { key: "reports",        label: "Analytics" },
  { key: "data_workbench", label: "Data Workbench" },
  { key: "administration", label: "Administration hub" },
];

const DEFAULT_FEATURES: TenantFeatures = {
  leads: false, pipeline: false, amc: false, dispatch: false,
  // Web research starts on and takes effect only when the AI Assistant is ticked (withNewWorkspaceDefaults on submit).
  invoices: false, partners: false, ai_assistant: false, ai_assistant_web: true, db_export: false,
  purchasing: false, marketing: false, products: false,
  project_dashboards: false, erp_insights: false, production_visualize: false, production_plan: false, quality: false,
  change_history: false, outbound_email: false, business_roles: false,
  standard_quotes: false, gmail_reply_threading: false, quote_lines_dw: false,
  wfm: false, wfm_projects: false, pricing_engine: false, pricing_engine_quotes: false, next_experience: false, enterprise_theme: false, spectacular_theme: false,
  coverage_model: false, ai_reports: false, fence_projects: false, rfq: false, estimator: false, marketing_scoring: false, process_studio: false, newsletter_studio: false, buying_signals: false, marketing_forms: false, abm: false, journeys: false, whatsapp_marketing: false, marketing_attribution: false, marketing_events: false, integration_middleware: false, webhooks_library: false, ai_assistant_actions: false, inbox: false, sales_orders: false, einvoicing_ksa: false, gcc_tender: false, deal_room: false, contract_projects: false, contract_buildings: false, site_receipts: false,site_expenses: false, crew: false, crew_tender_watch: false, crew_attendance: false,
  drawing_register: false, data_migration: false,
  // Core modules default ON: a brand-new tenant with these off would open to
  // a workspace containing nothing but a Dashboard. Untick what the client
  // didn't buy -- e.g. a Workforce-only client gets all of these off.
  accounts: true, contacts: true, quotations: true, cases: true,
  work_orders: true, technicians: true, assets: true, suppliers: true,
  reports: true, data_workbench: true, administration: true,
};

const inputStyle: React.CSSProperties = {
  height: 38, border: "1px solid #d1d5db", borderRadius: 8,
  padding: "0 10px", fontSize: 13, width: "100%", boxSizing: "border-box",
  color: "#111827",
};

export default function NewTenantForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [name, setName]               = useState("");
  const [slug, setSlug]               = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [accentColor, setAccentColor] = useState("#3b82f6");
  const [logoUrl, setLogoUrl]         = useState("");
  const [plan, setPlan]               = useState<"personal" | "small_business" | "enterprise">("personal");
  const [currency, setCurrency]       = useState<CurrencyCode>(DEFAULT_CURRENCY);
  const [adminEmail, setAdminEmail]   = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [features, setFeatures]       = useState<TenantFeatures>({ ...DEFAULT_FEATURES });
  const [error, setError]             = useState("");

  function toSlug(val: string) {
    return val.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
  }

  function toggleFeature(key: keyof TenantFeatures) {
    setFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!customDomain.trim()) {
      setError("A custom domain is required — it's the address this tenant's users sign in at (e.g. acme.bpmsquare.com).");
      return;
    }
    startTransition(async () => {
      const res = await fetch("/api/admin/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, slug, accent_color: accentColor,
          logo_url: logoUrl || null, plan, features: withNewWorkspaceDefaults(features),
          admin_email: adminEmail || null,
          admin_password: adminPassword || null,
          custom_domain: customDomain || null,
          currency,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Failed to create tenant"); return; }
      router.push(`/admin/tenants/${json.id}`);
    });
  }

  return (
    <form onSubmit={handleSubmit} style={{ maxWidth: 640 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
        <button
          type="button"
          onClick={() => router.push("/admin/tenants")}
          style={{ background: "none", border: "none", cursor: "pointer", color: "#6b7280", fontSize: 13 }}
        >
          ← Tenants
        </button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#111827" }}>New tenant</h1>
      </div>

      {/* Identity */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Identity</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Company name *</label>
            <input
              required
              style={inputStyle}
              value={name}
              placeholder="Vikas Pioneers"
              onChange={(e) => {
                setName(e.target.value);
                if (!slug) setSlug(toSlug(e.target.value));
              }}
            />
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Slug (URL key) *</label>
            <input
              required
              style={inputStyle}
              value={slug}
              placeholder="vikas"
              onChange={(e) => setSlug(toSlug(e.target.value))}
            />
          </div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>
            Custom domain <span style={{ color: "#9ca3af" }}>(required — the address this tenant&apos;s users sign in at)</span>
          </label>
          <input
            style={inputStyle}
            value={customDomain}
            placeholder="acme.bpmsquare.com"
            required
            onChange={(e) => setCustomDomain(e.target.value.trim().toLowerCase())}
          />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Logo URL</label>
            <input
              style={inputStyle}
              value={logoUrl}
              placeholder="https://…"
              onChange={(e) => setLogoUrl(e.target.value)}
            />
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Accent colour</label>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                style={{ width: 38, height: 38, border: "1px solid #d1d5db", borderRadius: 8, cursor: "pointer", padding: 2 }}
              />
              <input
                style={{ ...inputStyle, flex: 1 }}
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Plan + first admin */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Business size & first admin</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Currency <span style={{ color: "#9ca3af" }}>(how every amount is shown)</span></label>
            <select style={inputStyle} value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
              {Object.values(CURRENCIES).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Business size</label>
            <select style={inputStyle} value={plan} onChange={(e) => setPlan(e.target.value as typeof plan)}>
              <option value="personal">Personal</option>
              <option value="small_business">Small business</option>
              <option value="enterprise">Enterprise</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>
              Admin email <span style={{ color: "#9ca3af" }}>(sends invite, or links an existing account)</span>
            </label>
            <input
              type="email"
              style={inputStyle}
              value={adminEmail}
              placeholder="admin@company.com"
              onChange={(e) => setAdminEmail(e.target.value)}
            />
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>
            Initial password <span style={{ color: "#9ca3af" }}>(optional — leave blank to email an invite instead)</span>
          </label>
          <input
            type="text"
            style={{ ...inputStyle, maxWidth: 320 }}
            value={adminPassword}
            placeholder="Set a password the admin can log in with immediately"
            onChange={(e) => setAdminPassword(e.target.value)}
          />
        </div>
      </section>

      {/* Feature flags */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Feature flags</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {FEATURE_LABELS.map(({ key, label, premium }) => (
            <label key={key} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "10px 14px", borderRadius: 8,
              background: features[key] ? "#eff6ff" : "#f9fafb",
              border: `1px solid ${features[key] ? "#bfdbfe" : "#e5e7eb"}`,
              cursor: "pointer",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: "#374151" }}>{label}</span>
                {premium && (
                  <span style={{ fontSize: 10, background: "#faf5ff", color: "#7e22ce", border: "1px solid #e9d5ff", borderRadius: 10, padding: "1px 7px" }}>
                    Premium
                  </span>
                )}
              </div>
              <input
                type="checkbox"
                checked={features[key]}
                onChange={() => toggleFeature(key)}
                style={{ width: 16, height: 16, cursor: "pointer", accentColor: c.accent }}
              />
            </label>
          ))}
        </div>
      </section>

      {error && (
        <div style={{ fontSize: 12, color: "#dc2626", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "10px 14px", marginBottom: 14 }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", gap: 10 }}>
        <button
          type="submit"
          disabled={pending}
          style={{
            height: 40, padding: "0 28px",
            background: pending ? "#93c5fd" : c.accent,
            color: "#fff", border: "none", borderRadius: 9,
            fontSize: 13, fontWeight: 500, cursor: pending ? "not-allowed" : "pointer",
          }}
        >
          {pending ? "Creating…" : "Create tenant"}
        </button>
        <button
          type="button"
          onClick={() => router.push("/admin/tenants")}
          style={{
            height: 40, padding: "0 20px",
            background: "#f1f5f9", color: "#475569",
            border: "none", borderRadius: 9, fontSize: 13, cursor: "pointer",
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
