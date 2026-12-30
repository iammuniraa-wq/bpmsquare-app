import { NAV, type NavItem } from "@/lib/constants";
import { CREATE_ACTIONS } from "@/lib/createActions";
import { SETTINGS_GROUPS, SETTINGS_MENU } from "@/lib/settingsMenu";
import { DW_CATALOG, DW_OBJECT_IDS, type DwMode } from "@/lib/import/catalog";
import { featureForObject } from "@/lib/objectFeatureMap";
import type { ImportObjectId } from "@/lib/import/types";
import type { WorkcenterKey } from "@/lib/workcenters";
import { OBJECT_DEFS, type AssistantObjectType } from "./objects";

// Where the assistant may send a person. The list is GENERATED from the same tables the sidebar, the Settings
// menu and the ⌘K palette run on, filtered by the same gates (module flags, Business Role grants, admin-only,
// supervisor-only). The model picks an id from this list and nothing else: it cannot write a URL, and a target the
// caller cannot reach is not in the list at all. Pure and client-safe so the gating is unit-tested.

export type NavTargetKind = "nav" | "settings" | "create";
/** Pipeline > Tenders, the place a BOQ is uploaded from (open a tender, Bill of quantities tab). */
export const TENDER_BOQ_LIST_TARGET = "nav:/pipeline?tab=tenders";
/** One object of Data Workbench in one mode ("Import Accounts"): the deep link `?tab=<mode>&object=<id>` the page opens on. */
export const dataWorkbenchTarget = (mode: DwMode, object: ImportObjectId): string => `nav:/data-workbench?tab=${mode}&object=${object}`;
/** Prefix of the target for the tender that is open right now; built per ask by tenderBoqTarget. */
export const TENDER_BOQ_OPEN_PREFIX = "nav:/pipeline/";

export type NavTarget = { id: string; label: string; section: string; href: string; kind: NavTargetKind };

export type NavGateCtx = {
  features: Record<string, boolean | undefined>;
  /** Admin, or a member with no Business Role (unrestricted access). */
  isAdmin: boolean;
  /** The workspace role is admin. Only wording depends on it ("ask your administrator" is no help to the administrator). */
  isWorkspaceAdmin?: boolean;
  isWfmSupervisor: boolean;
  canView: (wc: WorkcenterKey) => boolean;
  canCreate: (wc: WorkcenterKey) => boolean;
  canEdit: (wc: WorkcenterKey) => boolean;
};

const ALIASES: Record<string, string[]> = {
  "nav:/quotations": ["quotes", "quotations", "quotation", "quote"],
  "nav:/": ["home", "dashboard"],
  "nav:/accounts": ["customers", "companies"],
  "nav:/cases": ["tickets", "service cases"],
  "nav:/reports": ["reports", "analytics"],
  "nav:/pipeline": ["deals", "opportunities", "pipeline"],
  [TENDER_BOQ_LIST_TARGET]: ["tenders", "tender list", "bill of quantities", "boq", "boq upload", "upload boq"],
  // Settings pages that were folded into tabs (batch S2) keep answering to their old names.
  "settings:company": ["company profile", "entities and tax", "currency", "tax", "number ranges"],
  "settings:appearance": ["theme", "theme and colours", "navigation visibility", "reset layout", "dashboard content"],
  "settings:products": ["product categories", "item types"],
  "settings:quotations": ["quote statuses", "quote types", "offer types", "text templates", "email templates", "asset print fields"],
  "settings:pricing": ["small scale pricing", "dynamic pricing"],
  "nav:/data-workbench": ["workbench", "data import", "bulk import", "import data", "export data"],
  "settings:workforce": ["attendance rules", "shifts", "sites", "leave types", "punching and verification", "kiosks", "reminders and notifications", "employment and billing"],
};

/** Words that justify offering a screen without being its name ("upload", "excel" point at Data Workbench). */
const EXTRA_TERMS: Record<string, string[]> = {
  "nav:/data-workbench": ["import", "export", "upload", "excel", "csv", "bulk", "template"],
};

/** What a person says for each mode; the first is the label's verb ("Import Accounts"). */
const DW_MODE_VERBS: Record<DwMode, string[]> = { import: ["Import", "Upload"], export: ["Export", "Download"], update: ["Update", "Bulk update"] };

export const norm = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)).join(" ");

// ── The full screen catalogue, gating included ─────────────────────────────────────────────────────────────────
// One table of EVERY screen the assistant knows by name, allowed or not, each with the gate that decides whether this
// caller reaches it and, when not, why. buildNavTargets is this table filtered by the gate, so the list the model may
// pick from and the honest "that is not switched on" answer can never disagree.

export type MissingReason = "not_enabled" | "no_access" | "admin_only" | "unavailable";

export type CatalogEntry = NavTarget & {
  /** What a person calls it: the label and its aliases. A message naming one of these names this screen. */
  names: string[];
  /** Everything that may justify offering it: the names, the section and search keywords. */
  terms: string[];
  /** null when this caller reaches the screen, otherwise the first reason that stops them. */
  gate: (ctx: NavGateCtx) => MissingReason | null;
};

let catalogMemo: CatalogEntry[] | null = null;

export function screenCatalog(): CatalogEntry[] {
  if (catalogMemo) return catalogMemo;
  const out = new Map<string, CatalogEntry>();
  const add = (e: Omit<CatalogEntry, "names" | "terms"> & { keywords?: string[]; displayNames?: string[] }) => {
    if (out.has(e.id)) return;
    const names = [...new Set([...(e.displayNames ?? [e.label]), ...(ALIASES[e.id] ?? [])])];
    const { keywords, displayNames: _d, ...rest } = e;
    out.set(e.id, { ...rest, names, terms: [...names, e.section, ...(keywords ?? []), ...(EXTRA_TERMS[e.id] ?? [])] });
  };

  const navGate = (item: NavItem) => (ctx: NavGateCtx): MissingReason | null =>
    item.featureKey && ctx.features[item.featureKey] !== true ? "not_enabled"
    : item.hiddenWhenFeature && ctx.features[item.hiddenWhenFeature] === true ? "not_enabled"
    : item.adminOnly && !ctx.isAdmin ? "admin_only"
    : item.workcenterKey && !ctx.canView(item.workcenterKey as WorkcenterKey) ? "no_access"
    : item.supervisorOnly && !ctx.isWfmSupervisor ? "no_access"
    : null;

  for (const group of NAV) {
    for (const item of group.items) {
      const children = item.children ?? [];
      if (children.length === 0) {
        add({ id: `nav:${item.href}`, label: item.label, section: group.group, href: item.href, kind: "nav", gate: navGate(item) });
        continue;
      }
      // A parent row only expands the sidebar; its children are the places.
      for (const child of children) add({ id: `nav:${child.href}`, label: child.label, section: item.label, href: child.href, kind: "nav", gate: navGate(child) });
    }
  }

  // The Tenders tab is a tab of Pipeline, not a sidebar row, so the NAV walk above cannot offer it.
  add({
    id: TENDER_BOQ_LIST_TARGET, label: "Tenders", section: "Pipeline", href: "/pipeline?tab=tenders", kind: "nav",
    gate: (ctx) => (ctx.features.gcc_tender !== true || ctx.features.pipeline !== true ? "not_enabled" : !ctx.canView("pipeline") ? "no_access" : null),
  });

  // Data Workbench objects are generated from the catalog, one target per object and mode it has: the page gate first (the module
  // and the Business Role), then the module that owns the object, then the extra flags the catalog names. An object the
  // workspace lacks keeps its entry, so asking for it gets the honest "not switched on" answer instead of a different screen.
  const workbench = NAV.flatMap((g) => g.items.flatMap((i) => [i, ...(i.children ?? [])])).find((i) => i.href === "/data-workbench");
  if (workbench) {
    const pageGate = navGate(workbench);
    for (const id of DW_OBJECT_IDS) {
      const cat = DW_CATALOG[id];
      const feature = featureForObject(id);
      const objectGate = (ctx: NavGateCtx): MissingReason | null =>
        (feature !== null && ctx.features[feature] !== true) || (cat.alsoNeeds ?? []).some((k) => ctx.features[k] !== true) ? "not_enabled" : null;
      for (const mode of cat.modes) {
        const verbs = DW_MODE_VERBS[mode];
        const nouns = [cat.label, ...cat.keywords];
        add({
          id: dataWorkbenchTarget(mode, id), label: `${verbs[0]} ${cat.label}`, section: "Data Workbench", href: `/data-workbench?tab=${mode}&object=${id}`, kind: "nav",
          displayNames: verbs.flatMap((v) => nouns.map((n) => `${v} ${n}`)),
          gate: (ctx) => pageGate(ctx) ?? objectGate(ctx),
        });
      }
    }
  }

  for (const g of SETTINGS_GROUPS) {
    for (const m of SETTINGS_MENU.filter((x) => x.group === g.id)) {
      add({
        id: `settings:${m.id}`, label: `Settings: ${m.label}`, section: `Settings · ${g.label}`, href: m.href, kind: "settings",
        displayNames: [m.label, `Settings: ${m.label}`], keywords: m.keywords,
        gate: (ctx) =>
          (m.featureKey && ctx.features[m.featureKey] !== true) || (m.featureAnyOf && !m.featureAnyOf.some((k) => ctx.features[k] === true)) ? "not_enabled"
          : m.hiddenWhenFeature && ctx.features[m.hiddenWhenFeature] === true ? "unavailable"
          : m.adminOnly && !ctx.isAdmin && !(m.relatedWorkcenter && ctx.canEdit(m.relatedWorkcenter)) ? "admin_only"
          : null,
      });
    }
  }

  for (const a of CREATE_ACTIONS) {
    add({
      id: `create:${a.href}`, label: a.label, section: "Create", href: a.href, kind: "create",
      gate: (ctx) => (ctx.features[a.featureKey] !== true ? "not_enabled" : a.workcenterKey && !ctx.canCreate(a.workcenterKey) ? "no_access" : null),
    });
  }

  catalogMemo = [...out.values()];
  return catalogMemo;
}

export function buildNavTargets(ctx: NavGateCtx): NavTarget[] {
  return screenCatalog()
    .filter((e) => e.gate(ctx) === null)
    .map(({ id, label, section, href, kind }) => ({ id, label, section, href, kind }));
}

/** The NAVIGATION block of the assistant's system prompt. One definition, used by the product and by scripts/assistant-nav-eval.ts. */
export function navigationPromptBlock(targets: readonly NavTarget[]): string {
  if (targets.length === 0) return "";
  return (
    "\n\nNAVIGATION (id | label | section) -- the ONLY places navigate can open:\n" + targets.map((t) => `${t.id} | ${t.label} | ${t.section}`).join("\n") +
    "\nIf the screen the person named is not in this NAVIGATION list, call navigate with target none and asked_for set to the name they used. Never pick a different screen as a substitute, and never say a screen exists that is not in the list."
  );
}

/** The Bill of quantities tab of the tender that is open now. The caller has checked that the deal is a tender of this workspace. */
export function tenderBoqTarget(opportunityId: string): NavTarget {
  return { id: `${TENDER_BOQ_OPEN_PREFIX}${opportunityId}?tab=boq`, label: "This tender: Bill of quantities", section: "Pipeline", href: `/pipeline/${opportunityId}?tab=boq`, kind: "nav" };
}

/** A path the dock may navigate to: internal, no scheme, no `//`, none of the characters that break out of a string. */
export function isInternalPath(href: unknown): href is string {
  return typeof href === "string" && /^\/(?!\/)[A-Za-z0-9/_\-.?=&%]*$/.test(href);
}

// ── Plain-words navigation, answered without a model call ───────────────────────────────────────────────────

const OPEN_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:open|go to|goto|take me to|show me|navigate to|jump to|show)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:page|screen|list))?[\s.!?]*$/i;
const CREATE_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:(?:create|add|start|make|open)\s+)?(?:a\s+|an\s+)?(new\s+.+?)[\s.!?]*$/i;

const NAV_VERB_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:open|go to|goto|take me to|navigate to|jump to)\b/i;

/** The message starts like a request to go somewhere ("open ...", "take me to ..."). "Show me" is left out: it is usually a data question. */
export const isNavigationRequest = (message: string): boolean => NAV_VERB_RE.test(message);

const KIND_ORDER: Record<NavTargetKind, number> = { nav: 0, create: 1, settings: 2 };

/**
 * "open quotations", "go to settings: currency", "new quotation": the one target the message names exactly, or
 * null. Anything that is not the bare name of a place (a question, a filter, a breakdown) is left to the model.
 */
export function matchNavigation(message: string, targets: readonly NavTarget[]): NavTarget | null {
  const text = message.trim();
  if (!text || text.length > 80) return null;
  const queries: string[] = [];
  const open = OPEN_RE.exec(text);
  if (open) queries.push(norm(open[1]));
  const create = CREATE_RE.exec(text);
  if (create) queries.push(norm(create[1]));
  if (queries.length === 0) return null;

  const hits = targets.filter((t) => {
    const names = [t.label, t.label.replace(/^Settings:\s*/, ""), ...(ALIASES[t.id] ?? [])].map(norm);
    return queries.some((q) => names.includes(q));
  });
  if (hits.length === 0) return null;
  const best = Math.min(...hits.map((h) => KIND_ORDER[h.kind]));
  const top = hits.filter((h) => KIND_ORDER[h.kind] === best);
  return top.length === 1 ? top[0] : null;
}

const RECORD_WORDS: [RegExp, AssistantObjectType][] = [
  [/standard quotes?/, "standard_quote"], [/sales orders?/, "sales_order"], [/quotations?|quotes?/, "quote"], [/deals?|opportunit(?:y|ies)/, "opportunity"],
  [/estimates?/, "estimate"], [/cases?/, "case"], [/invoices?/, "invoice"], [/rfqs?/, "rfq"],
  [/work orders?/, "work_order"], [/products?/, "product"], [/assets?/, "asset"], [/suppliers?/, "supplier"],
];
const RECORD_OPEN_RE = /^\s*(?:please\s+)?(?:open|go to|show me|show|find)\s+(?:the\s+)?([a-z ]+?)\s+([A-Za-z0-9][A-Za-z0-9._/-]*\d[A-Za-z0-9._/-]*)[\s.!?]*$/i;

/** "open quote SQ-2026-0012": the object and the reference named, or null. Resolution happens on the server. */
export function matchRecordOpen(message: string): { objectType: AssistantObjectType; ref: string } | null {
  const m = RECORD_OPEN_RE.exec(message.trim());
  if (!m) return null;
  const word = m[1].toLowerCase().trim();
  for (const [re, type] of RECORD_WORDS) {
    if (new RegExp(`^${re.source}$`).test(word)) return { objectType: type, ref: m[2].replace(/[./-]+$/, "") };
  }
  return null;
}

/** The detail path for a record of an object type. */
export function recordHref(type: AssistantObjectType, id: string): string {
  return OBJECT_DEFS.find((d) => d.type === type)!.detail(id);
}
