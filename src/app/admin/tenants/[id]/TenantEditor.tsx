"use client";

import CrewAdminPanel from "./CrewAdminPanel";
import { useState, useTransition } from "react";
import Pager from "@/components/Pager";
import { paginate, clampPage, DEFAULT_PAGE_SIZE } from "@/lib/paginate";
import { CURRENCIES, resolveCurrency, type CurrencyCode } from "@/lib/currency";
import { useRouter } from "next/navigation";
import type { Tenant, TenantFeatures } from "@/lib/tenant";
import { c } from "@/lib/theme";
import { SETTINGS_GROUPS } from "@/lib/settingsMenu";
import { dependantsOn, featureUnlocks, groupLabelForFeature, unmetDependencies } from "@/lib/moduleDependencies";
import type { AccessInput } from "@/lib/accessView";
import WhoSeesWhat from "./WhoSeesWhat";

type Props = {
  tenant: Tenant;
  users: { id: string; role: string; created_at: string; user_id: string; email: string | null; confirmed: boolean }[];
  /** What each member's login resolves to (read-only, for "Who sees what"). */
  access: Record<string, AccessInput>;
};

// Shown in collapsible sections instead of one long wall of ~30 toggles (owner
// request 2026-08-19). The `group` on each row is the older Core / add-ons /
// Platform / Programs split; the editor now groups by the Settings menu groups
// (lib/moduleDependencies.ts FEATURE_GROUP) so a module reads under the same
// heading as the pages that configure it.
const FEATURE_LABELS: { key: keyof TenantFeatures; label: string; premium?: boolean; group: string }[] = [
  // Core modules (0067). Every existing tenant was backfilled to true, so
  // switching one OFF here is what removes it from that client's navigation
  // -- for a Workforce-only client, turn all of these off except the ones
  // they bought.
  { key: "accounts",       label: "Accounts",           group: "Core modules" },
  { key: "contacts",       label: "Contacts",           group: "Core modules" },
  { key: "quotations",     label: "Quotations",         group: "Core modules" },
  { key: "cases",          label: "Cases",              group: "Core modules" },
  { key: "work_orders",    label: "Work Orders",        group: "Core modules" },
  { key: "technicians",    label: "Technicians",        group: "Core modules" },
  { key: "assets",         label: "Assets",             group: "Core modules" },
  { key: "suppliers",      label: "Suppliers",          group: "Core modules" },
  { key: "products",       label: "Products (catalog)", group: "Core modules" },
  { key: "reports",        label: "Analytics",          group: "Core modules" },
  { key: "data_workbench", label: "Data Workbench",     group: "Core modules" },
  { key: "administration", label: "Administration hub", group: "Core modules" },
  { key: "wfm",            label: "Workforce (Attendance & Leave)", group: "Core modules" },
  { key: "wfm_projects",   label: "Workforce — Project Costing", group: "Core modules" },
  { key: "leads",        label: "Leads",                  group: "Sales & Service add-ons" },
  { key: "pipeline",     label: "Pipeline",               group: "Sales & Service add-ons" },
  { key: "amc",          label: "AMC Contracts",          group: "Sales & Service add-ons" },
  { key: "dispatch",     label: "Dispatch",               group: "Sales & Service add-ons" },
  { key: "invoices",     label: "Invoices",               group: "Sales & Service add-ons" },
  { key: "partners",     label: "Partners",               group: "Sales & Service add-ons" },
  { key: "marketing",    label: "Marketing campaigns",    group: "Sales & Service add-ons" },
  { key: "purchasing",   label: "Inventory & Purchasing", group: "Sales & Service add-ons" },
  { key: "rfq",          label: "RFQ (supplier quotations)", group: "Sales & Service add-ons" },
  { key: "estimator",    label: "Project Estimator (templates, bill of materials, work breakdown)", group: "Sales & Service add-ons" },
  { key: "standard_quotes", label: "Standard Quotes",     group: "Sales & Service add-ons" },
  { key: "quote_lines_dw",  label: "Quote Lines (Data Workbench)", group: "Sales & Service add-ons" },
  { key: "coverage_model",  label: "Coverage (rule-based teams/segments, auto-ownership, ERP routing)", premium: true, group: "Sales & Service add-ons" },
  { key: "ai_assistant",   label: "AI Assistant", premium: true, group: "Platform & automation" },
  { key: "ai_assistant_web", label: "AI Assistant: web research (asks the person first, then searches the web on our key and answers with sources; needs AI Assistant)", premium: true, group: "Platform & automation" },
  { key: "ai_reports",     label: "AI Report Builder (talk to data)", premium: true, group: "Platform & automation" },
  { key: "db_export",      label: "DB Export",    premium: true, group: "Platform & automation" },
  { key: "change_history",        label: "Change History",         group: "Platform & automation" },
  { key: "outbound_email",        label: "Outbound Emails",        group: "Platform & automation" },
  { key: "business_roles",        label: "Business Roles",         group: "Platform & automation" },
  { key: "gmail_reply_threading", label: "Gmail reply-threading",  group: "Platform & automation" },
  { key: "pricing_engine",        label: "Pricing Engine (dynamic pricing)", group: "Platform & automation" },
  { key: "pricing_engine_quotes", label: "Pricing Engine → live on Quote lines", premium: true, group: "Platform & automation" },
  { key: "marketing_scoring", label: "Consent, lead scoring and hand-over (consent topics, scored leads, hand-over to sales — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "newsletter_studio", label: "Newsletter Studio (multilingual newsletter designs, templates and AI drafts — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "buying_signals", label: "Buying signals (who is in market, scored from your own quotes, cases and campaigns — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "marketing_forms", label: "Forms & preference centre (forms on your own domain and website that record consent and file a lead — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "abm", label: "ABM programs (account-based marketing: programs, target accounts, buying groups — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "journeys", label: "Journeys (automated follow-ups that start from an event — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "whatsapp_marketing", label: "WhatsApp marketing (approved templates, consent-gated sends, inbound replies and a journey step — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "marketing_attribution", label: "Revenue by source (which campaigns, newsletters, forms and events started or touched the deals and revenue — needs Marketing campaigns)", premium: true, group: "Programs" },
  { key: "marketing_events", label: "Marketing events (webinars, shows and visits with registration through a Form, check-in and a follow-up journey — needs Marketing campaigns and Forms)", premium: true, group: "Programs" },
  { key: "process_studio", label: "Process Design Studio (describe a business, get a cited fit report and a plan)", premium: true, group: "Programs" },
  { key: "integration_middleware", label: "Integration middleware (one page for connections, what goes out on award or rejection, mapping, message monitor, resync)", premium: true, group: "Platform & automation" },
  { key: "webhooks_library", label: "Webhooks library (one list for every webhook: change-feed events and calls fired by a quote award, a record button or a Coverage route)", premium: true, group: "Platform & automation" },
  { key: "sales_orders", label: "Sales Orders (orders made from accepted quotes and won deals, with order types, availability, PDF, email and files; ERP replication comes later)", premium: true, group: "Sales & Service add-ons" },
  { key: "ai_assistant_actions", label: "Assistant actions (the AI assistant proposes a new record, a change or a tender step as a card; nothing happens until the person presses it — needs AI Assistant)", premium: true, group: "Platform & automation" },
  { key: "einvoicing_ksa", label: "Saudi e-invoicing, data readiness (seller and buyer tax identity, VAT category per line, document types, credit notes, a per-seller counter and a bilingual Arabic/English invoice; nothing is sent to ZATCA yet — needs Invoices)", premium: true, group: "Sales & Service add-ons" },
  { key: "gcc_tender", label: "GCC tender deals (a Tenders tab on the Pipeline with tender stages, bid-end-date countdown and reminders, a recorded bid decision, a bid-guarantee block and Create deal from an Inbox email; standard deals are untouched — needs Pipeline)", premium: true, group: "Sales & Service add-ons" },
  { key: "deal_room", label: "Deal Room (a Room tab on each tender deal where the internal team discusses the bid: messages, questions, decisions, files — needs GCC tender deals)", premium: true, group: "Sales & Service add-ons" },
  { key: "contract_projects", label: "Contract projects (the project a won tender or an accepted quote becomes: a cost budget by resource and cost code, numbered revisions with a reason, a manager-approved baseline and an Excel handover — Buy-out and tender costs need GCC tender deals)", premium: true, group: "Sales & Service add-ons" },
  { key: "contract_buildings", label: "Buildings and element codes (buildings as top-level WBS items, an element type and a unique element code on each contract line, client and model quantities and a model comparison — needs Contract projects)", premium: true, group: "Sales & Service add-ons" },
  { key: "drawing_register", label: "Drawing register (numbered drawings with revisions A, B, C, a release by named approvers, element schedules and a comparison when a new revision arrives; only a released revision feeds the BOQ, estimate and handover)", premium: true, group: "Sales & Service add-ons" },
  { key: "site_receipts", label: "Site receipts (a phone flow on site: pick the delivery, count what arrived, record short, damaged or rejected pieces with a reason and photos; no cost is created; needs Contract projects)", premium: true, group: "Sales & Service add-ons" },
  { key: "site_expenses", label: "Site expenses (photo first on a phone: a cost claim a project manager approves, counted as recorded cost on its budget line; offline capture; daily Excel register for the ERP; needs Contract projects)", premium: true, group: "Sales & Service add-ons" },
  { key: "project_dashboards", label: "Project cost and profitability dashboards (a Health card and a Forecast tab on each contract project, four KPI tiles and dashboard blocks, and a Reports table: planned margin, buy-out saving, margin bridge and the three lights. Cost read from the ERP shows Not connected until the read-back is built. Cost and margin are internal — needs Contract projects)", premium: true, group: "Sales & Service add-ons" },
  { key: "erp_insights", label: "D365 insights (production orders and project item requirements read back from Finance & Operations, read-only: six dashboard blocks, a Talk to data source and a refresh on the Integration middleware page. Nothing is written to the ERP — needs Contract projects and a connected Finance & Operations)", premium: true, group: "Sales & Service add-ons" },
  { key: "production_plan", label: "Production plan (the plant board: moulds against working days, elements planned onto them, released to Finance & Operations as production orders; needs contract projects, and the drawing register for the elements)", premium: true, group: "Sales & Service add-ons" },
  { key: "quality", label: "Quality (checklist templates, quality checks with photos and sign-offs, customer inspection requests, concrete test samples, NCRs with approvals, and the quality state of each piece)", premium: true, group: "Sales & Service add-ons" },
  { key: "production_visualize", label: "Visualize production orders (a 3D shop floor, an orders list and a by-project view of the production orders read from Finance & Operations, with route, BOM and resources; read-only, first draft — needs D365 insights)", premium: true, group: "Sales & Service add-ons" },
  { key: "inbox", label: "Shared Inbox (customer mail on a forwarding address or the company mailbox, read and answered by a team, turned into a Quote, Project, Case, Lead or Estimate with its drawings)", premium: true, group: "Sales & Service add-ons" },
  { key: "data_migration", label: "Migration (moves data from an old Dynamics system into Dynamics 365)", premium: true, group: "Platform & automation" },
  { key: "crew", label: "AI automation (the workcenter of pre-built agents: page, runner and the allowance meter; each agent has its own flag)", premium: true, group: "Platform & automation" },
  { key: "crew_tender_watch", label: "AI automation: Tender Watch (reads tender deals, flags bids at risk and drafts a nudge a person approves — needs AI automation and GCC tender deals)", premium: true, group: "Platform & automation" },
  { key: "crew_attendance", label: "AI automation: Attendance Anomalies (aliased attendance patterns for supervisors; keep OFF for a real workspace until the owner has the written acceptance — needs AI automation and Workforce)", premium: true, group: "Platform & automation" },
  { key: "next_experience", label: "Nova — the Business OS experience (also offers the Rich theme)", premium: true, group: "Programs" },
  { key: "enterprise_theme", label: "Enterprise theme (dark rail + light workspace)", premium: true, group: "Programs" },
  { key: "spectacular_theme", label: "Spectacular theme (navy or lilac palette)", premium: true, group: "Programs" },
];

const FEATURE_GROUPS = [...SETTINGS_GROUPS.map((g) => g.label), "Other"].filter((label) => FEATURE_LABELS.some((f) => groupLabelForFeature(f.key) === label));

/** Every ui_theme the product renders, and the feature flag each experimental
 *  one is ALSO gated on. Setting the theme alone does nothing for those four:
 *  useIsSpectacular(), useIsEnterpriseSidebar() and useIsNextgen3Layer() each
 *  require the value AND the flag, which is bpmsquarecore.md §10 rule 1 -- a
 *  stored theme can never render on its own, so a stale value is harmless.
 *  That double gate is also why this screen warns rather than quietly doing
 *  half the job. */
const THEME_VALUES = ["classic", "modern", "nextgen", "nextgen2", "enterprise", "spectacular", "spectacular_purple"] as const;
type UiThemeValue = typeof THEME_VALUES[number];
const THEME_FLAG: Partial<Record<UiThemeValue, keyof TenantFeatures>> = {
  nextgen2: "next_experience",
  enterprise: "enterprise_theme",
  spectacular: "spectacular_theme",
  spectacular_purple: "spectacular_theme",
};

const inputStyle: React.CSSProperties = {
  height: 38, border: "1px solid #d1d5db", borderRadius: 8,
  padding: "0 10px", fontSize: 13, width: "100%", boxSizing: "border-box",
  color: "#111827",
};

export default function TenantEditor({ tenant, users, access, aiTokensUsed = null }: Props & { aiTokensUsed?: number | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [name, setName]               = useState(tenant.name);
  const [slug, setSlug]               = useState(tenant.slug);
  const [customDomain, setCustomDomain] = useState(tenant.custom_domain ?? "");
  const [accentColor, setAccentColor] = useState(tenant.accent_color);
  const [logoUrl, setLogoUrl]         = useState(tenant.logo_url ?? "");
  const [status, setStatus]           = useState(tenant.status);
  const [plan, setPlan]               = useState(tenant.plan);
  const [features, setFeatures]       = useState<TenantFeatures>({ ...tenant.features });
  // Retired directions ("modern2" Lightning-blue, "modern3" Fluent) may still
  // be stored on an older tenant's config (as an arbitrary string, hence the
  // cast -- the type itself no longer allows those values) -- degrade to
  // "modern" here rather than defaulting the radio group to a value it no
  // longer offers.
  const storedTheme = tenant.config?.appearance?.ui_theme as string | undefined;
  // Anything the product actually renders is kept as-is. Enterprise and both
  // Spectacular palettes were missing from this list (owner, 2026-09-22:
  // "why don't I see theme spectacular to make it default for some
  // clients?"), and their absence was not only a gap: this editor writes
  // ui_theme on EVERY save and the old initialiser fell through to
  // "classic", so opening a tenant already on spectacular_purple and saving
  // an unrelated change -- a feature flag, the currency -- silently reset
  // their theme to Classic.
  const [uiTheme, setUiTheme]         = useState<UiThemeValue>(
    THEME_VALUES.includes(storedTheme as UiThemeValue) ? (storedTheme as UiThemeValue)
      // The retired directions ("modern2" Lightning-blue, "modern3" Fluent)
      // may still be stored on an older tenant; they degrade to modern
      // rather than leaving the radio group on a value it cannot show.
      : storedTheme === "modern2" || storedTheme === "modern3" ? "modern"
      : "classic"
  );
  const [currency, setCurrency]       = useState<CurrencyCode>(resolveCurrency(tenant.config).code);
  const [apiKey, setApiKey]           = useState(tenant.api_key ?? "");
  // Process Design Studio allowance (src/lib/studio/caps.ts). Blank = the default.
  const [nlBudget, setNlBudget]       = useState(tenant.config?.newsletter_studio?.monthly_token_budget != null ? String(tenant.config.newsletter_studio.monthly_token_budget) : "");
  const [aiBudget, setAiBudget]       = useState(tenant.config?.process_studio?.monthly_token_budget != null ? String(tenant.config.process_studio.monthly_token_budget) : "");
  const [aiMaxMessages, setAiMaxMessages] = useState(tenant.config?.process_studio?.max_messages_per_study != null ? String(tenant.config.process_studio.max_messages_per_study) : "");
  const [saved, setSaved]             = useState(false);
  const [error, setError]             = useState("");
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [resendResult, setResendResult] = useState<Record<string, string>>({});
  const [inviteEmail, setInviteEmail]       = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteRole, setInviteRole]         = useState<"admin" | "member">("admin");
  const [inviting, setInviting]             = useState(false);
  // A WFM tenant's members are its whole workforce -- BIM has 96, and every
  // one of them rendered at once with no way to find a particular person.
  const [userQuery, setUserQuery] = useState("");
  const [userPage, setUserPage]   = useState(1);
  const uq = userQuery.trim().toLowerCase();
  const visibleUsers = uq
    ? users.filter((u) => (u.email ?? "").toLowerCase().includes(uq) || u.role.toLowerCase().includes(uq))
    : users;
  const pagedUsers = paginate(visibleUsers, clampPage(userPage, visibleUsers.length, DEFAULT_PAGE_SIZE), DEFAULT_PAGE_SIZE);
  const [inviteMsg, setInviteMsg]           = useState("");
  const [importing, setImporting]           = useState(false);
  const [importMsg, setImportMsg]           = useState("");

  function toggleFeature(key: keyof TenantFeatures) {
    setFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
    setSaved(false);
  }

  async function resendInvite(userId: string, email: string) {
    setResendingId(userId);
    setResendResult((prev) => ({ ...prev, [userId]: "" }));
    try {
      const res = await fetch(`/api/admin/tenants/${tenant.id}/resend-invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = await res.json().catch(() => ({}));
      setResendResult((prev) => ({ ...prev, [userId]: res.ok ? "Invite resent ✓" : (json.error ?? "Failed to resend") }));
    } catch {
      setResendResult((prev) => ({ ...prev, [userId]: "Failed to resend" }));
    } finally {
      setResendingId(null);
    }
  }

  async function inviteMember() {
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setInviteMsg("");
    try {
      const res = await fetch(`/api/admin/tenants/${tenant.id}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail.trim(), password: invitePassword.trim() || undefined, role: inviteRole }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setInviteMsg(json.passwordSet ? "Account created. Share the initial password; they choose their own at first login ✓" : "Invite sent ✓");
        setInviteEmail("");
        setInvitePassword("");
        router.refresh();
      } else {
        setInviteMsg(json.error ?? "Failed to invite");
      }
    } catch {
      setInviteMsg("Failed to invite");
    } finally {
      setInviting(false);
    }
  }

  async function save() {
    setError("");
    setSaved(false);
    startTransition(async () => {
      const res = await fetch(`/api/admin/tenants/${tenant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, slug, accent_color: accentColor, logo_url: logoUrl || null, status, plan, features,
          custom_domain: customDomain || null, api_key: apiKey || null,
          config: {
            ...tenant.config, appearance: { ...tenant.config?.appearance, ui_theme: uiTheme }, currency,
            newsletter_studio: nlBudget.trim() !== "" && Number.isFinite(Number(nlBudget)) ? { monthly_token_budget: Number(nlBudget) } : undefined,
            process_studio: (() => {
              const budget = aiBudget.trim() === "" ? undefined : Number(aiBudget);
              const msgs = aiMaxMessages.trim() === "" ? undefined : Number(aiMaxMessages);
              return budget === undefined && msgs === undefined ? undefined : {
                ...(budget !== undefined && Number.isFinite(budget) ? { monthly_token_budget: budget } : {}),
                ...(msgs !== undefined && Number.isFinite(msgs) ? { max_messages_per_study: msgs } : {}),
              };
            })(),
          },
        }),
      });
      if (res.ok) {
        setSaved(true);
        router.refresh();
      } else {
        const json = await res.json().catch(() => ({}));
        setError(json.error ?? "Save failed");
      }
    });
  }

  return (
    <div style={{ maxWidth: 640 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
        <button
          onClick={() => router.push("/admin/tenants")}
          style={{ background: "none", border: "none", cursor: "pointer", color: "#6b7280", fontSize: 13 }}
        >
          ← Tenants
        </button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#111827" }}>{tenant.name}</h1>
      </div>

      {/* Identity */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Identity</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Name</label>
            <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Slug (URL key)</label>
            <input style={inputStyle} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
          </div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>
            Custom domain <span style={{ color: "#9ca3af" }}>(optional — dedicated URL for this tenant)</span>
          </label>
          <input
            style={inputStyle}
            value={customDomain}
            placeholder="vikas.bpmsquare.com"
            onChange={(e) => { setCustomDomain(e.target.value.trim().toLowerCase()); setSaved(false); }}
          />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Logo URL</label>
            <input style={inputStyle} value={logoUrl} placeholder="https://…" onChange={(e) => setLogoUrl(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Accent colour</label>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)}
                style={{ width: 38, height: 38, border: "1px solid #d1d5db", borderRadius: 8, cursor: "pointer", padding: 2 }} />
              <input style={{ ...inputStyle, flex: 1 }} value={accentColor} onChange={(e) => setAccentColor(e.target.value)} />
            </div>
          </div>
        </div>
      </section>

      {/* Status & plan */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Status & Business size</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Status</label>
            <select style={{ ...inputStyle }} value={status} onChange={(e) => setStatus(e.target.value as Tenant["status"])}>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Business size</label>
            <select style={{ ...inputStyle }} value={plan} onChange={(e) => setPlan(e.target.value as Tenant["plan"])}>
              <option value="personal">Personal</option>
              <option value="small_business">Small business</option>
              <option value="enterprise">Enterprise</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Currency</label>
            <select style={{ ...inputStyle }} value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
              {Object.values(CURRENCIES).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
            </select>
          </div>
        </div>
      </section>

      {features.process_studio === true && (
        <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 600, color: "#374151" }}>AI allowance (Process Design Studio)</h2>
          <p style={{ margin: "0 0 12px", fontSize: 12, color: "#6b7280" }}>
            Tokens used this month: {aiTokensUsed === null ? "not available" : aiTokensUsed.toLocaleString("en-GB")}. Leave a box empty for the default. A monthly budget of 0 switches the studio&apos;s AI off for this workspace.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Monthly token budget</label>
              <input style={inputStyle} inputMode="numeric" value={aiBudget} placeholder="1500000" onChange={(e) => setAiBudget(e.target.value.replace(/[^0-9]/g, ""))} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Messages per study</label>
              <input style={inputStyle} inputMode="numeric" value={aiMaxMessages} placeholder="40" onChange={(e) => setAiMaxMessages(e.target.value.replace(/[^0-9]/g, ""))} />
            </div>
          </div>
        </section>
      )}

      {features.crew === true && <CrewAdminPanel tenantId={tenant.id} />}

      {features.newsletter_studio === true && (
        <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 600, color: "#374151" }}>AI allowance (Newsletter Studio)</h2>
          <p style={{ margin: "0 0 12px", fontSize: 12, color: "#6b7280" }}>
            Drafts, rewrites and translations are metered. Tokens used this month, across every AI feature of this workspace: {aiTokensUsed === null ? "not available" : aiTokensUsed.toLocaleString("en-GB")}. Leave empty for the default. A budget of 0 switches the studio&apos;s AI off; writing and sending still work.
          </p>
          <div>
            <label style={{ fontSize: 12, color: "#6b7280", display: "block", marginBottom: 4 }}>Monthly token budget</label>
            <input style={{ ...inputStyle, maxWidth: 240 }} inputMode="numeric" value={nlBudget} placeholder="1500000" onChange={(e) => setNlBudget(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
        </section>
      )}

      {/* Feature flags */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 16px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Feature flags</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {FEATURE_GROUPS.map((group) => {
            const items = FEATURE_LABELS.filter((f) => groupLabelForFeature(f.key) === group);
            const onCount = items.filter((f) => features[f.key]).length;
            return (
              <details key={group} style={{ border: "1px solid #e5e7eb", borderRadius: 10, background: "#fafafa" }}>
                <summary style={{
                  cursor: "pointer", padding: "11px 14px", fontSize: 13, fontWeight: 600, color: "#374151",
                  display: "flex", alignItems: "center", gap: 8, listStyle: "none",
                }}>
                  <span style={{ flex: 1 }}>{group}</span>
                  <span style={{
                    fontSize: 11, fontWeight: 600, padding: "2px 9px", borderRadius: 10,
                    background: onCount > 0 ? "#eff6ff" : "#f3f4f6",
                    color: onCount > 0 ? "#1d4ed8" : "#9ca3af",
                    border: `1px solid ${onCount > 0 ? "#bfdbfe" : "#e5e7eb"}`,
                  }}>
                    {onCount} of {items.length} on
                  </span>
                </summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "4px 12px 12px" }}>
                  {items.map(({ key, label, premium }) => (
                    <label key={key} style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      padding: "10px 14px", borderRadius: 8,
                      background: features[key] ? "#eff6ff" : "#fff",
                      border: `1px solid ${features[key] ? "#bfdbfe" : "#e5e7eb"}`,
                      cursor: "pointer",
                    }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 13, fontWeight: 500, color: "#374151" }}>{label}</span>
                          {premium && (
                            <span style={{ fontSize: 10, background: "#faf5ff", color: "#7e22ce", border: "1px solid #e9d5ff", borderRadius: 10, padding: "1px 7px" }}>
                              Premium
                            </span>
                          )}
                        </div>
                        {(() => {
                          const unlocks = featureUnlocks(key);
                          const shown = [...unlocks.nav, ...unlocks.settings.map((x) => `${x} (settings)`)];
                          const unmet = unmetDependencies(features, key);
                          const strands = features[key] ? dependantsOn(features, key) : [];
                          return (
                            <>
                              {shown.length > 0 && (
                                <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>
                                  Unlocks: {shown.slice(0, 4).join(", ")}{shown.length > 4 ? ` +${shown.length - 4} more` : ""}
                                </div>
                              )}
                              {unmet.map((d) => (
                                <div key={d.needs} title={d.why} style={{ fontSize: 11, color: features[key] ? "#b45309" : "#9ca3af", marginTop: 2 }}>
                                  {d.strength === "hard" ? "Needs" : "Partly needs"} {FEATURE_LABELS.find((f) => f.key === d.needs)?.label ?? d.needs} — currently off
                                </div>
                              ))}
                              {strands.map((d) => (
                                <div key={d.key} style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>
                                  {FEATURE_LABELS.find((f) => f.key === d.key)?.label ?? d.key} {d.strength === "hard" ? "needs this" : "partly needs this"}
                                </div>
                              ))}
                            </>
                          );
                        })()}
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
              </details>
            );
          })}
        </div>
      </section>

      {/* Who sees what: read-only explanation of the four hiding layers */}
      <WhoSeesWhat
        users={users}
        access={access}
        features={features}
        hiddenHrefs={tenant.config?.nav_hidden_hrefs ?? []}
      />

      {/* Appearance / theme direction */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Starting theme</h2>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>
          Sets what this tenant sees on day one. Their own workspace admin can change it anytime from Settings → Appearance — this is just the provisioning default, not a lock.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {([
            { value: "classic" as const, label: "Classic", desc: "The original look — dark navy sidebar, no card shadows." },
            { value: "modern" as const, label: "Modern — default for new tenants", desc: "Structured-Enterprise direction: denser cards, sharper borders, navy sidebar, no card hairline, AI assistant dock." },
            { value: "nextgen" as const, label: "Next-gen", desc: "Attio/Linear-class direction: flat neutral canvas, hairline borders, real SVG nav icons, no tab bar, AI daily brief on the dashboard, sparkline KPIs, dark mode." },
            { value: "nextgen2" as const, label: "Nova", desc: "BPMSquare Nova — the Business OS experience: command palette, engagement layer, identity in the top bar." },
            { value: "enterprise" as const, label: "Enterprise", desc: "Next-gen's light content with a dark navy rail, styled after clean enterprise SaaS. Light only." },
            { value: "spectacular" as const, label: "Spectacular — navy", desc: "Navy band across the top, colour-filled KPI cards, white rail. Light only." },
            { value: "spectacular_purple" as const, label: "Spectacular — purple", desc: "One violet shell with the page as a white sheet inside it: labelled Spaces rail, pill tabs, ⌘K palette, curated dashboard, tenant-chosen colours. Light only." },
          ]).map((opt) => (
            <label key={opt.value} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "10px 14px", borderRadius: 8,
              background: uiTheme === opt.value ? "#eff6ff" : "#f9fafb",
              border: `1px solid ${uiTheme === opt.value ? "#bfdbfe" : "#e5e7eb"}`,
              cursor: "pointer",
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 500, color: "#374151" }}>{opt.label}</div>
                <div style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 2 }}>{opt.desc}</div>
              </div>
              <input
                type="radio"
                name="ui_theme"
                checked={uiTheme === opt.value}
                onChange={() => { setUiTheme(opt.value); setSaved(false); }}
                style={{ width: 16, height: 16, cursor: "pointer", accentColor: c.accent, flexShrink: 0 }}
              />
            </label>
          ))}
        </div>
        {(() => {
          // The double gate, made visible. Picking Spectacular or Nova here
          // and leaving its flag off renders plain nextgen -- correct
          // behaviour (a stale theme value must never render on its own) and
          // baffling if nobody says so. The flag is in the Features section
          // of this same form, so both can be set in one save.
          const flag = THEME_FLAG[uiTheme];
          if (!flag || features[flag] === true) return null;
          const flagLabel = FEATURE_LABELS.find((f) => f.key === flag)?.label ?? flag;
          return (
            <div style={{
              marginTop: 12, padding: "10px 13px", borderRadius: 8,
              background: "#fffbeb", border: "1px solid #f0a93b",
              fontSize: 12, color: "#92400e", lineHeight: 1.6,
            }}>
              <b>This theme needs its feature flag too.</b> Tick <b>{flagLabel}</b> in
              Features below, or the tenant falls back to Next-gen — the theme value alone
              never renders. Both save together.
            </div>
          );
        })()}
      </section>

      {/* External API key */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 600, color: "#374151" }}>External API key</h2>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>
          Bearer token for this tenant's read-only <code>/api/v1</code> routes (inventory, purchase orders) — used by MCP tools and external integrations.
        </p>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            style={{ ...inputStyle, flex: 1, fontFamily: "monospace", fontSize: 12.5 }}
            value={apiKey}
            placeholder="No key generated yet"
            readOnly
          />
          <button
            type="button"
            onClick={() => { setApiKey(crypto.randomUUID().replace(/-/g, "")); setSaved(false); }}
            style={{
              height: 38, padding: "0 16px", whiteSpace: "nowrap",
              background: "#f1f5f9", color: "#374151",
              border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 13, fontWeight: 500, cursor: "pointer",
            }}
          >
            Generate new key
          </button>
        </div>
        <p style={{ margin: "8px 0 0", fontSize: 11, color: "#9ca3af" }}>
          Generating a new key replaces the old one once saved — update any integration using the previous key.
        </p>
      </section>

      {/* Users */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 14px", fontSize: 14, fontWeight: 600, color: "#374151" }}>
          Users ({users.length})
        </h2>

        {/* Invite a member */}
        <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
          <input
            style={{ ...inputStyle, flex: 1 }}
            type="email"
            placeholder="email@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <select
            style={{ ...inputStyle, width: 110 }}
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as "admin" | "member")}
          >
            <option value="admin">Admin</option>
            <option value="member">Member</option>
          </select>
          <button
            type="button"
            disabled={inviting || !inviteEmail.trim()}
            onClick={inviteMember}
            style={{
              height: 38, padding: "0 16px", whiteSpace: "nowrap",
              background: inviting ? "#93c5fd" : c.accent, color: "#fff",
              border: "none", borderRadius: 8, fontSize: 13, fontWeight: 500,
              cursor: inviting || !inviteEmail.trim() ? "not-allowed" : "pointer",
            }}
          >
            {inviting ? "Adding…" : "Invite"}
          </button>
        </div>
        <div style={{ marginBottom: 14 }}>
          <input
            style={{ ...inputStyle, maxWidth: 320 }}
            type="text"
            placeholder="Initial password (optional — leave blank to email an invite)"
            value={invitePassword}
            onChange={(e) => setInvitePassword(e.target.value)}
          />
          <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 4 }}>
            First admin of a new workspace. Everyone else is added inside the workspace in Settings &gt; People.
          </div>
          <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>
            If an existing user's email is entered, they're linked to this tenant directly (password ignored).
          </div>
        </div>
        {inviteMsg && (
          <div style={{ fontSize: 12, marginBottom: 14, color: inviteMsg.includes("✓") ? "#16a34a" : "#dc2626" }}>
            {inviteMsg}
          </div>
        )}

        {users.length > DEFAULT_PAGE_SIZE && (
          <input
            value={userQuery}
            onChange={(e) => { setUserQuery(e.target.value); setUserPage(1); }}
            placeholder="Search by email or role…"
            style={{
              width: "100%", padding: "8px 12px", marginBottom: 8, fontSize: 12,
              border: "1px solid #e5e7eb", borderRadius: 8, outline: "none",
            }}
          />
        )}

        {visibleUsers.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {pagedUsers.map((u) => (
              <div key={u.id} style={{
                display: "flex", flexDirection: "column", gap: 4,
                padding: "8px 12px", background: "#f9fafb", borderRadius: 8,
                fontSize: 12,
              }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ color: "#374151", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {u.email ?? `${u.user_id.slice(0, 16)}…`}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                    <span style={{
                      background: u.confirmed ? "#f0fdf4" : "#fffbeb",
                      color: u.confirmed ? "#166534" : "#92400e",
                      borderRadius: 10, padding: "2px 8px", fontWeight: 600,
                    }}>
                      {u.confirmed ? "Active" : "Pending"}
                    </span>
                    <span style={{
                      background: u.role === "admin" ? "#dbeafe" : "#f1f5f9",
                      color: u.role === "admin" ? "#1e40af" : "#475569",
                      borderRadius: 10, padding: "2px 8px", fontWeight: 600,
                    }}>
                      {u.role}
                    </span>
                    {!u.confirmed && u.email && (
                      <button
                        type="button"
                        disabled={resendingId === u.user_id}
                        onClick={() => resendInvite(u.user_id, u.email!)}
                        style={{
                          background: "none", border: `1px solid ${c.accent}`, color: c.accent,
                          borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600,
                          cursor: resendingId === u.user_id ? "not-allowed" : "pointer",
                        }}
                      >
                        {resendingId === u.user_id ? "Sending…" : "Resend invite"}
                      </button>
                    )}
                  </div>
                </div>
                {resendResult[u.user_id] && (
                  <span style={{ fontSize: 11, color: resendResult[u.user_id].includes("✓") ? "#16a34a" : "#dc2626" }}>
                    {resendResult[u.user_id]}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {uq && visibleUsers.length === 0 && (
          <div style={{ fontSize: 12, color: "#6b7280", padding: "8px 2px" }}>No user matches “{userQuery}”.</div>
        )}

        <Pager
          page={clampPage(userPage, visibleUsers.length, DEFAULT_PAGE_SIZE)}
          total={visibleUsers.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPage={setUserPage}
        />
      </section>

      {/* Export */}
      <section style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Data export</h2>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>
          Download all tenant data across every table. Use for support, migration, or backup.
        </p>
        <div style={{ display: "flex", gap: 8 }}>
          <a
            href={`/api/admin/tenants/${tenant.id}/export?format=json`}
            download
            style={{
              height: 36, padding: "0 16px", display: "inline-flex", alignItems: "center",
              background: "#f1f5f9", color: "#374151",
              border: "1px solid #e2e8f0", borderRadius: 8,
              textDecoration: "none", fontSize: 12, fontWeight: 500, gap: 6,
            }}
          >
            ⬇ JSON
          </a>
          <a
            href={`/api/admin/tenants/${tenant.id}/export?format=csv`}
            download
            style={{
              height: 36, padding: "0 16px", display: "inline-flex", alignItems: "center",
              background: "#f1f5f9", color: "#374151",
              border: "1px solid #e2e8f0", borderRadius: 8,
              textDecoration: "none", fontSize: 12, fontWeight: 500, gap: 6,
            }}
          >
            ⬇ CSV
          </a>
        </div>

        <h2 style={{ margin: "20px 0 6px", fontSize: 14, fontWeight: 600, color: "#374151" }}>Data import</h2>
        <p style={{ margin: "0 0 10px", fontSize: 12, color: "#6b7280" }}>
          Upload a JSON export from another tenant/environment to clone its data into <b>this</b> tenant.
          Row ids are preserved, so this is meant for an <b>empty</b> tenant (staging dev, a fresh demo) —
          re-running the same file is a safe no-op.
        </p>
        <label style={{
          height: 36, padding: "0 16px", display: "inline-flex", alignItems: "center",
          background: importing ? "#e0e7ff" : "#eef2ff", color: "#3730a3",
          border: "1px solid #c7d2fe", borderRadius: 8,
          fontSize: 12, fontWeight: 600, gap: 6, cursor: importing ? "wait" : "pointer",
        }}>
          {importing ? "Importing…" : "⬆ Import JSON"}
          <input
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            disabled={importing}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setImporting(true);
              setImportMsg("");
              try {
                const text = await file.text();
                const res = await fetch(`/api/admin/tenants/${tenant.id}/import`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: text,
                });
                const json = await res.json().catch(() => ({}));
                if (!res.ok) {
                  setImportMsg(json.error ?? `Import failed (${res.status})`);
                } else if (json.ok) {
                  const dropped = Object.entries(json.droppedColumns ?? {})
                    .map(([t, cs]) => `${t}.${(cs as string[]).join("/")}`).join(", ");
                  setImportMsg(`Imported ${json.totalRows} rows${dropped ? ` (skipped unknown columns: ${dropped})` : ""} ✓`);
                  router.refresh();
                } else {
                  const errs = Object.entries(json.errors ?? {}).map(([t, m]) => `${t}: ${m}`).join(" · ");
                  setImportMsg(`Imported ${json.totalRows} rows, with errors — ${errs}`);
                }
              } catch {
                setImportMsg("Import failed — could not read/parse the file");
              } finally {
                setImporting(false);
              }
            }}
          />
        </label>
        {importMsg && (
          <div style={{ fontSize: 12, color: importMsg.endsWith("✓") ? "#15803d" : "#b91c1c", marginTop: 8 }}>
            {importMsg}
          </div>
        )}
      </section>

      {/* Save */}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          onClick={save}
          disabled={pending}
          style={{
            height: 40, padding: "0 24px",
            background: pending ? "#93c5fd" : c.accent,
            color: "#fff", border: "none", borderRadius: 9,
            fontSize: 13, fontWeight: 500, cursor: pending ? "not-allowed" : "pointer",
          }}
        >
          {pending ? "Saving…" : "Save changes"}
        </button>
        {saved && <span style={{ fontSize: 12, color: "#16a34a" }}>✓ Saved</span>}
        {error && <span style={{ fontSize: 12, color: "#dc2626" }}>{error}</span>}
      </div>
    </div>
  );
}
