/**
 * Extension point interface — the "BAdI definitions" for the standard product.
 *
 * Each method is an optional hook. The standard product calls these at defined
 * points in the UI/business logic. _base/ provides no-op defaults; tenant
 * folders override only what they need.
 *
 * Adding a new extension point: add it here (optional) + add a no-op in _base/.
 * Existing tenant extensions are unaffected — TypeScript optional fields ensure
 * this is safe to extend without breaking anything.
 */

import type { ReactNode } from "react";
import type { Account, Contact, Asset } from "@/lib/types";
import type { CustomFieldDef } from "@/lib/constants";
import type { ItemPushOverride } from "@/lib/connectors/d365/itemPush/types";
import type { ProjectCreateOverride } from "@/lib/contractProjects/d365Create";
import type { ElementItemConfig } from "@/lib/elementItems/types";
import type { CadMappingConfig } from "@/lib/cad/config";
import type { StarterTemplate } from "@/lib/estimator/starterTemplates";

// ─── Quote print extension points ──────────────────────────────────────────

export type QuotePrintContext = {
  /** The company (tenant) whose quote this is */
  companyName: string;
  /** The customer account */
  accountName: string | null;
};

// ─── Field extension points ─────────────────────────────────────────────────

export type ObjectType = "account" | "contact" | "asset" | "case" | "work_order" | "lead";

// ─── Business logic hooks ───────────────────────────────────────────────────

export type SaveResult = { ok: true } | { ok: false; error: string };

// ─── The full extension interface ───────────────────────────────────────────

export interface TenantExtension {
  /**
   * Extra custom field definitions injected into an object form,
   * on top of whatever is in tenants.config.custom_fields.
   * Return [] to add nothing.
   */
  extraCustomFields?(objectType: ObjectType): CustomFieldDef[];

  /**
   * Renders inside the quote print left signature box,
   * between the "For {company}" label and the "Authorised Signatory" line.
   * Return null to render nothing (standard spacer used).
   */
  quoteSignatureSlot?(ctx: QuotePrintContext): ReactNode;

  /**
   * Renders an additional section appended after the standard quote body
   * (before the footer). Return null to add nothing.
   */
  quoteExtraSection?(ctx: QuotePrintContext): ReactNode;

  /**
   * Formats the quote print "Subject:" line from the quote's short name.
   * Standard default just echoes the name verbatim -- tenants whose business
   * needs a fixed subject template (e.g. "Quotation for the Rewinding of X")
   * override this instead of that wording living in the standard print doc.
   */
  quoteSubject?(quoteName: string): string;

  /**
   * The rule set a workspace starts from for "Create items and BOM" (a released drawing element -> a finished item with its components
   * and a route proposal). A workspace edits and saves its own copy (tenants.config.element_items); without an override and without this
   * hook the Items tab does not appear. Return null to offer nothing.
   */
  elementItemDefaults?(): ElementItemConfig | null;

  /**
   * Clause items of a framed Standard Quote that print a list taken from the record instead of typed text, found by their heading:
   * "drawings" = the drawing register of the quote's deal, "products" = the quote's own lines. Return [] to add nothing.
   */
  quoteAutoSections?(): { heading: string; kind: "drawings" | "products" }[];

  /**
   * How a workspace's shop-drawing sheets (PDF) become a product with a proposed bill of materials: the drawing-number pattern, the types that
   * are not products, the mix, rebar and accessory item tables. Without it the Review view of the Extraction tab does not appear.
   */
  cadMappingDefaults?(): CadMappingConfig | null;

  /**
   * Called before an account is saved (create or update).
   * Return { ok: false, error } to block the save with a validation message.
   */
  beforeSaveAccount?(data: Partial<Account>): SaveResult | Promise<SaveResult>;

  /**
   * Called before a contact is saved.
   */
  beforeSaveContact?(data: Partial<Contact>): SaveResult | Promise<SaveResult>;

  /**
   * Called before an asset is saved.
   */
  beforeSaveAsset?(data: Partial<Asset>): SaveResult | Promise<SaveResult>;

  /**
   * The company's own values for pushing items, bills of materials and routes to its ERP (item model group,
   * storage group, production site, units ...), as data layered over the generic Finance & Operations default.
   * A saved connection setting overrides it. Return null to add nothing.
   */
  erpItemPushDefaults?(): ItemPushOverride | null;

  /**
   * The company's own values for creating a contract project in its ERP (project group and type, tax group, customer group). Data only.
   * Return null (the default) and "Create in D365" is not offered; linking an existing project always is.
   */
  erpProjectCreateDefaults?(): ProjectCreateOverride | null;

  /**
   * The starting values of the Production plan: the days the plant works (0 = Sunday ... 6 = Saturday) and the element type codes cast on a
   * hollow-core line. The workspace changes them on the board's Plant panel. Return null for the product default, Monday to Friday.
   */
  productionPlanDefaults?(): { workingDays: number[]; hollowCoreTypes?: string[] } | null;

  /**
   * Estimate templates this workspace can start from, on top of the product's own starters. Data only (inputs, rates, rule lines);
   * the picker, the install route and the Settings list read them through here, so a trade's own method never enters standard code.
   */
  estimateStarters?(): readonly StarterTemplate[];
}
