import { NAV, type TenantFeatures } from "@/lib/constants";
import { SETTINGS_GROUPS, SETTINGS_MENU, type SettingsGroupId } from "@/lib/settingsMenu";

// What the platform admin sees next to each module flag: where it belongs, what
// it switches on, and what it leans on. Nothing here is a new rule -- every
// dependency below is one the code already enforces or documents, with the
// place it lives named so it can be checked.

type Key = keyof TenantFeatures;

export type FeatureDependency = {
  key: Key;
  needs: Key;
  /** "hard": the module does not work without it. "partial": one part of it does not. */
  strength: "hard" | "partial";
  why: string;
};

export const FEATURE_DEPENDENCIES: FeatureDependency[] = [
  {
    key: "einvoicing_ksa", needs: "integration_middleware", strength: "partial",
    why: "Readiness, notes and the bilingual print work alone; connecting a seller to ZATCA, the queue and every call live on the Integration middleware page.",
  },
  {
    key: "wfm", needs: "business_roles", strength: "hard",
    why: "The employee master, Business Users and the automatic Workforce roles hang off Business Roles (tenant provisioning runbook section 0; the Tenant Studio turns it on for you).",
  },
  {
    key: "ai_assistant_web", needs: "ai_assistant", strength: "hard",
    why: "Web research is a tool inside the assistant chat and is metered against its allowance.",
  },
  {
    key: "wfm_projects", needs: "wfm", strength: "hard",
    why: "Project costing is a layer inside Workforce: hours come from attendance and the Projects screen sits under the Workforce nav.",
  },
  {
    key: "wfm_projects", needs: "invoices", strength: "partial",
    why: "Project billing in Workforce settings, and invoicing project hours, only appear with Invoices on.",
  },
  {
    key: "pricing_engine_quotes", needs: "pricing_engine", strength: "hard",
    why: "Both flags are required at every place a quote line pulls a live price.",
  },
  {
    key: "newsletter_studio", needs: "marketing", strength: "hard",
    why: "Newsletters are handed to a Marketing campaign to be sent, and use its audiences, unsubscribe and consent rules.",
  },
  {
    key: "buying_signals", needs: "marketing", strength: "hard",
    why: "Signals feed Marketing target groups and campaigns (buying stage and score are audience fields) and the Did it work? view reads campaign sends.",
  },
  {
    key: "marketing_forms", needs: "marketing", strength: "hard",
    why: "Forms feed Marketing: each submit records consent, creates the contact and files a lead.",
  },
  {
    key: "abm", needs: "marketing", strength: "hard",
    why: "Target lists are built from Marketing target groups, and ABM programs sit in the Marketing menu with its consent rules.",
  },
  {
    key: "journeys", needs: "marketing", strength: "hard",
    why: "Journeys follow people from Marketing audiences and respect its consent and unsubscribe rules.",
  },
  {
    key: "whatsapp_marketing", needs: "marketing", strength: "hard",
    why: "WhatsApp messages follow Marketing consent and topics, and sit in the Marketing menu.",
  },
  {
    key: "marketing_events", needs: "marketing", strength: "hard",
    why: "Events sit in the Marketing menu and follow its consent rules.",
  },
  {
    key: "marketing_events", needs: "marketing_forms", strength: "hard",
    why: "People register for an event through a Form, which records their consent.",
  },
  {
    key: "marketing_events", needs: "journeys", strength: "partial",
    why: "The follow-up for attendees or no-shows starts a journey; without Journeys the event works but nothing can be started.",
  },
  {
    key: "marketing_attribution", needs: "marketing", strength: "hard",
    why: "Attribution reads Marketing's campaign, form and journey activity and sits in the Marketing menu.",
  },
  {
    key: "marketing_attribution", needs: "pipeline", strength: "partial",
    why: "Revenue is read from deals; without Pipeline there are touches but nothing to credit.",
  },
  {
    key: "journeys", needs: "newsletter_studio", strength: "partial",
    why: "The Send newsletter step needs a newsletter from the Newsletter Studio; the other steps work without it.",
  },
  {
    key: "ai_assistant_actions", needs: "ai_assistant", strength: "hard",
    why: "The cards are shown by the assistant's chat and the create, change and tender-step tools are part of its loop.",
  },
  {
    key: "sales_orders", needs: "accounts", strength: "hard",
    why: "An order is for a customer account, picked or copied from a quote.",
  },
  {
    key: "sales_orders", needs: "standard_quotes", strength: "partial",
    why: "\"Create sales order\" on a quote needs the quote module; without it orders are made directly, from a quotation or from a deal.",
  },
  {
    key: "sales_orders", needs: "products", strength: "partial",
    why: "Master-data availability reads a line's product (lead time) and the stock matched to it; free-text lines have none.",
  },
  {
    key: "einvoicing_ksa", needs: "invoices", strength: "hard",
    why: "The e-invoice data, the readiness check and the bilingual print are parts of the invoice.",
  },
  {
    key: "gcc_tender", needs: "pipeline", strength: "hard",
    why: "A tender is a deal with a tender block; the Tenders tab, the board and the stage list are parts of the Pipeline.",
  },
  {
    key: "deal_room", needs: "gcc_tender", strength: "hard",
    why: "A room belongs to one tender deal, so it exists only inside GCC tender deals.",
  },
  {
    key: "contract_projects", needs: "gcc_tender", strength: "partial",
    why: "A project made from an accepted quote needs nothing else. Buy-out, the tender's costs and WBS, and the approvers chosen for tenders need the tender edition.",
  },
  {
    key: "contract_buildings", needs: "contract_projects", strength: "hard",
    why: "Buildings, element codes and the model comparison are parts of the project's WBS and budget, so they exist only inside Contract projects.",
  },
  {
    key: "drawing_register", needs: "gcc_tender", strength: "partial",
    why: "The register works on its own. Filing a drawing under a tender, its building, and the quantities that feed a tender's bill of quantities need the tender edition.",
  },
  {
    key: "site_receipts", needs: "contract_projects", strength: "hard",
    why: "A site receipt is recorded against a contract project and its buy-out packages, and it sits on the project's Receipts tab.",
  },
  {
    key: "site_expenses", needs: "contract_projects", strength: "hard",
    why: "A site expense is recorded against a contract project and one of its budget lines, and it sits on the project's Expenses tab.",
  },
  {
    key: "project_dashboards", needs: "contract_projects", strength: "hard",
    why: "The cost and profitability dashboards read a contract project's budget, variations, billing plan and buy-out.",
  },
  {
    key: "erp_insights", needs: "contract_projects", strength: "hard",
    why: "The read-back is tied to the contract projects linked to a Finance & Operations project id; the blocks and answers show those projects.",
  },
  {
    key: "production_visualize", needs: "erp_insights", strength: "hard",
    why: "The shop floor, list and by-project views are drawn from the production orders the D365 read-back keeps.",
  },
  {
    key: "production_plan", needs: "contract_projects", strength: "hard",
    why: "A planned element belongs to a contract project, and the project's Production plan tab reads from the board.",
  },
  {
    key: "crew_tender_watch", needs: "crew", strength: "hard",
    why: "Tender Watch is an agent of the AI automation workcenter, which exists only while that flag is on.",
  },
  {
    key: "crew_tender_watch", needs: "gcc_tender", strength: "hard",
    why: "Tender Watch reads tender deals, so it needs the GCC tender edition of the Pipeline.",
  },
  {
    key: "crew_attendance", needs: "crew", strength: "hard",
    why: "Attendance Anomalies is an agent of the AI automation workcenter, which exists only while that flag is on.",
  },
  {
    key: "crew_attendance", needs: "wfm", strength: "hard",
    why: "Attendance Anomalies reads Workforce attendance, so it needs the Workforce module.",
  },
  {
    key: "marketing_scoring", needs: "marketing", strength: "hard",
    why: "Scoring, consent and topics are settings of the Marketing module; its settings pages sit under Marketing campaigns being on.",
  },
];

/** The settings-menu group each module reads under in the tenant editor. */
export const FEATURE_GROUP: Partial<Record<Key, SettingsGroupId>> = {
  // Sales
  accounts: "sales", contacts: "sales", quotations: "sales", standard_quotes: "sales", sales_orders: "sales", einvoicing_ksa: "sales", gcc_tender: "sales", deal_room: "sales", contract_projects: "sales", contract_buildings: "sales", site_receipts: "sales", site_expenses: "sales", quote_lines_dw: "sales",
  pipeline: "sales", leads: "sales", invoices: "sales", partners: "sales", marketing: "sales", rfq: "sales", inbox: "sales",
  products: "sales", suppliers: "sales", purchasing: "sales", pricing_engine: "sales", pricing_engine_quotes: "sales",
  coverage_model: "sales", fence_projects: "sales", estimator: "sales", marketing_scoring: "marketing", process_studio: "sales", newsletter_studio: "marketing", buying_signals: "marketing", marketing_forms: "marketing", abm: "marketing", journeys: "marketing", whatsapp_marketing: "marketing", marketing_attribution: "marketing", marketing_events: "marketing",
  drawing_register: "sales",
  project_dashboards: "sales", erp_insights: "sales", production_visualize: "sales", production_plan: "sales", quality: "sales",
  // Service
  cases: "service", work_orders: "service", technicians: "service", assets: "service", amc: "service", dispatch: "service",
  // Workforce
  wfm: "workforce", wfm_projects: "workforce",
  // Users & access
  business_roles: "access", administration: "access",
  // Data
  reports: "data", data_workbench: "data", data_migration: "data", db_export: "data", change_history: "data",
  // Integrations
  outbound_email: "integrations", gmail_reply_threading: "integrations", ai_assistant: "integrations", ai_assistant_web: "integrations", ai_assistant_actions: "integrations", ai_reports: "integrations",
  // Appearance
  crew: "integrations", crew_tender_watch: "integrations", crew_attendance: "integrations",
  next_experience: "appearance", enterprise_theme: "appearance", spectacular_theme: "appearance",
};

export function groupLabelForFeature(key: Key): string {
  const id = FEATURE_GROUP[key];
  return SETTINGS_GROUPS.find((g) => g.id === id)?.label ?? "Other";
}

/** Dependencies of `key` that the given flag set does not satisfy. */
export function unmetDependencies(features: Partial<TenantFeatures>, key: Key): FeatureDependency[] {
  return FEATURE_DEPENDENCIES.filter((d) => d.key === key && features[d.needs] !== true);
}

/** Flags that are ON and lean on `key`: switching it off would strand them. */
export function dependantsOn(features: Partial<TenantFeatures>, key: Key): FeatureDependency[] {
  return FEATURE_DEPENDENCIES.filter((d) => d.needs === key && features[d.key] === true);
}

/** Sidebar entries and settings pages that exist only while `key` is on. */
export function featureUnlocks(key: Key): { nav: string[]; settings: string[] } {
  const nav: string[] = [];
  for (const g of NAV) {
    for (const item of g.items) {
      if (!item.children?.length && item.featureKey === key) nav.push(item.label);
      for (const ch of item.children ?? []) if (ch.featureKey === key) nav.push(ch.label);
    }
  }
  const settings = SETTINGS_MENU.filter((m) => m.featureKey === key).map((m) => m.label);
  return { nav: [...new Set(nav)], settings };
}

/**
 * What a NEW workspace starts with (owner decision 2026-11-22): web research comes on together with the AI assistant it hangs
 * off, so the assistant can research a company from the day it is switched on. A platform admin can still switch it off.
 *
 * Only the two ways of creating a workspace call this (the new-tenant form and the tenant studio's plan). Nothing reads an
 * existing workspace through it, so no stored feature is ever changed by it. `webOptOut` is a plan that said no on purpose.
 */
export function withNewWorkspaceDefaults<T extends Partial<TenantFeatures>>(features: T, webOptOut = false): T & Pick<Partial<TenantFeatures>, "ai_assistant_web"> {
  const out: T & Pick<Partial<TenantFeatures>, "ai_assistant_web"> = { ...features };
  if (out.ai_assistant === true) {
    out.ai_assistant_web = webOptOut ? false : out.ai_assistant_web !== false;
  } else if (out.ai_assistant_web !== undefined) {
    // The dependency is hard: a workspace without the assistant cannot have its web research.
    out.ai_assistant_web = false;
  }
  return out;
}
