import "server-only";
import { unstable_cache } from "next/cache";
import { loadQuoteLayout } from "@/lib/standardQuoteLayout";
import { createAdminSupabase, resolveViewerTenantId, getAuthUser } from "@/lib/supabase-server";
import { decryptAccount, decryptContact, decrypt } from "@/lib/encryption";
import { sanitizeRichText } from "@/lib/sanitizeHtml";
import { getAccountNews, getBusinessNews, DEFAULT_NEWS_TOPICS, type AccountNewsItem } from "@/lib/data/news";
import { getTenant } from "@/lib/tenant";
import { getWfmLiveBoardSnapshot, requireWfm } from "@/lib/wfm/server";
import { projectHoursReport } from "@/lib/wfm/projectHoursServer";
import { UNASSIGNED } from "@/lib/wfm/projectHours";
import { resolveWfmScope } from "@/lib/wfm/scope";
import type { CompanyInfo } from "@/lib/tenant";
import { DEFAULT_QUOTE_STATUSES, ROUTES } from "@/lib/constants";
import type { TenantConfig, TenantFeatures } from "@/lib/constants";
import { marketingScoringOn } from "@/lib/marketing/config";
import { filtersUseLeadSignals, loadLeadSignals, type LeadSignals } from "@/lib/marketing/leads/segmentSignals";
import type {
  Invoice, Lead, Account, Contact, Asset, ServiceCase, Quote, WorkOrder,
  Contract, Activity, QuoteLine, QuoteRevision, Technician, TechnicianLeave,
  VisitLog, PricingItem, TextFragment, CaseStatus, CasePhoto, InspectionReport,
  Supplier, InventoryItem, PurchaseOrder, PurchaseOrderLine, InvoiceLine, InvoicePayment,
  MarketingCampaign, MarketingCampaignRecipient, MarketingTargetGroup, AccountType,
  StandardQuote, StandardQuoteLine, StandardQuoteTemplate,
} from "@/lib/types";
import { sortBySlNo } from "@/lib/lineOrder";
import { getSegmentField, matchesAllFilters, type SegmentFilter } from "@/lib/marketingSegmentation";
import { loadAudienceValues, QUIET_VALUES } from "@/lib/signals/audience";
import { ABM_SEGMENT_KEYS, computeAbmSignalsBulk } from "@/lib/abm/signals";
import { EMPTY_ACCOUNT_SIGNALS, filtersNeedSignals } from "@/lib/accountSignals";
import { loadAccountSignals } from "@/lib/coverage/signals";
import type { SearchObjectType, SearchResult } from "@/lib/globalSearch";
import { formatMoney, resolveCurrency, type CurrencyDef } from "@/lib/currency";
import { tenantOwnsObject } from "@/lib/objectFeatures";
import { customerFigures } from "@/lib/estimator/quoteLines";
import { searchInboxMail } from "@/lib/inbox/search";
import { getInboxAnalytics, NO_INBOX_ANALYTICS, type InboxAnalytics } from "@/lib/inbox/analytics";
import { getTenderDeskData } from "@/lib/tenderDesk/server";
import type { TenderDeskData } from "@/lib/tenderDesk/types";
import type { ProjectFinanceAnalytics } from "@/lib/projectFinance/portfolio";
import { projectFinanceForAnalytics } from "@/lib/projectFinance/analytics";
import { erpInsightsForAnalytics } from "@/lib/erpInsights/dashboard";
import type { ErpInsightsAnalytics } from "@/lib/erpInsights/types";

import { readAllPages } from "@/lib/pagedRead";
import { notInList, reportExcludedIds } from "@/lib/wfm/reportExclusion";
/**
 * Every read helper below scopes to this tenant explicitly (service-role client
 * + .eq("tenant_id", ...)) rather than relying on RLS/the session JWT's baked-in
 * tenant_id claim. That claim is set once at login and has no concept of which
 * tenant's dedicated domain the request is actually for, so it can't support a
 * platform admin viewing different tenants across different custom domains
 * (see resolveViewerTenantId / resolveTenantIdForPlatformAdmin in supabase-server.ts).
 * Returns null if the viewer isn't signed in or has no resolvable tenant.
 */
async function currentTenantId(): Promise<string | null> {
  const user = await getAuthUser();
  if (!user) return null;
  return resolveViewerTenantId(user.id);
}

// ── Estimates on an account (0131) ────────────────────────────────────────────

export type AccountEstimateRow = {
  id: string; ref: string | null; name: string; status: string; currency: string | null;
  template_name: string | null; standard_quote_id: string | null;
  /** The price quoted to the customer, before and after tax (never a cost). */
  price: number | null; price_incl_vat: number | null; updated_at: string;
};

/** The account page's Estimates tab. Empty when the workspace does not own the
 *  estimator or the table is not there yet (0131 pending). Customer-facing
 *  figures only: the price is read through two json paths, so cost and margin
 *  never leave the database for this query. */
export async function estimatesForAccount(accountId: string): Promise<AccountEstimateRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  if (!(await tenantOwnsObject(tenantId, "estimates"))) return [];
  const { data, error } = await createAdminSupabase()
    .from("estimates")
    .select("id, ref, name, status, currency, standard_quote_id, updated_at, price:totals->price, vat_pct:totals->vat_pct, estimate_templates(name)")
    .eq("tenant_id", tenantId)
    .eq("account_id", accountId)
    .order("updated_at", { ascending: false });
  if (error) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => {
    const figures = typeof r.price === "number" ? customerFigures(r.price, Number(r.vat_pct ?? 0)) : null;
    return {
      id: r.id, ref: r.ref ?? null, name: r.name, status: r.status, currency: r.currency ?? null,
      template_name: (Array.isArray(r.estimate_templates) ? r.estimate_templates[0]?.name : r.estimate_templates?.name) ?? null,
      standard_quote_id: r.standard_quote_id ?? null,
      price: figures?.price ?? null,
      price_incl_vat: figures?.total ?? null,
      updated_at: r.updated_at,
    };
  });
}

// ── Invoices ──────────────────────────────────────────────────────────────────

export type InvoiceRow = Invoice & { account_name: string };

export async function listInvoices(): Promise<InvoiceRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("invoices")
    .select("*, accounts(name)")
    .eq("tenant_id", tenantId)
    .order("issued_at", { ascending: false });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    ...(r as Invoice),
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? "—",
  }));
}

// ── Standard Quotes ──────────────────────────────────────────────────────────

export type StandardQuoteRow = StandardQuote & { account_name: string };

export async function listStandardQuotes(): Promise<StandardQuoteRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("standard_quotes")
    .select("*, accounts(name)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    ...(r as StandardQuote),
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? "—",
  }));
}

export async function listStandardQuoteTemplates(): Promise<StandardQuoteTemplate[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("standard_quote_templates")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("name");
  return (data ?? []) as StandardQuoteTemplate[];
}

export async function getStandardQuoteLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  const { data: quote } = await supabase
    .from("standard_quotes")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!quote) return null;

  const [{ data: lines }, { data: account }, { data: contact }, { data: template }] = await Promise.all([
    supabase.from("standard_quote_lines").select("*").eq("standard_quote_id", id).order("sl_no"),
    supabase.from("accounts").select("*").eq("id", quote.account_id).maybeSingle(),
    quote.contact_id
      ? supabase.from("contacts").select("*").eq("id", quote.contact_id).maybeSingle()
      : Promise.resolve({ data: null }),
    loadQuoteLayout(supabase, tenantId, quote.template_id).then((data) => ({ data })),
  ]);

  const decryptedAccount = account ? decryptAccount(account as Account) : null;
  const decryptedContact = contact ? decryptContact(contact as Contact) : null;

  return {
    quote: quote as StandardQuote,
    // sl_no is text, so the database sorts "10" before "2"; a client's own numbers (1.10, 2.3) need the natural order.
    lines: [...((lines ?? []) as StandardQuoteLine[])].sort((a, b) => (a.sl_no ?? "").localeCompare(b.sl_no ?? "", undefined, { numeric: true })),
    account: decryptedAccount,
    contact: decryptedContact,
    template: (template as StandardQuoteTemplate | null) ?? null,
  };
}

// ── Leads ─────────────────────────────────────────────────────────────────────

export type LeadRow = Lead & { account_name: string; campaign_name: string | null };

export async function listLeadsLive(): Promise<LeadRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("leads")
    .select("*, accounts(name), marketing_campaigns(name)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    ...(r as Lead),
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? "—",
    campaign_name: (Array.isArray(r.marketing_campaigns) ? r.marketing_campaigns[0]?.name : r.marketing_campaigns?.name) ?? null,
  }));
}

/** How many leads a campaign has generated via its "I'm interested"
 * click-through link -- shown on the campaign detail page. */
export async function countLeadsForCampaignLive(campaignId: string, tenantId: string): Promise<number> {
  const { count } = await createAdminSupabase()
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("source_campaign_id", campaignId)
    .eq("tenant_id", tenantId);
  return count ?? 0;
}

/** Looks up the campaign + account behind a click-through interest link --
 * no session involved, reached via a signed link exactly like
 * getUnsubscribeAccountInfoLive. Returns null if either side doesn't
 * resolve, or if the account isn't actually the tenant that owns the
 * campaign (defence in depth against a tampered but still-valid-looking URL). */
export async function getCampaignInterestInfoLive(campaignId: string, accountId: string): Promise<{ campaignName: string; accountName: string; tenantName: string } | null> {
  const supabase = createAdminSupabase();
  const { data: campaign } = await supabase.from("marketing_campaigns").select("name, tenant_id").eq("id", campaignId).maybeSingle();
  if (!campaign) return null;
  const { data: account } = await supabase.from("accounts").select("name, tenant_id").eq("id", accountId).eq("tenant_id", campaign.tenant_id).maybeSingle();
  if (!account) return null;
  const { data: tenant } = await supabase.from("tenants").select("name").eq("id", campaign.tenant_id).maybeSingle();
  return { campaignName: campaign.name as string, accountName: account.name as string, tenantName: (tenant?.name as string) ?? "this company" };
}

/** Creates the lead a campaign's "I'm interested" click generates.
 * Deduped: a repeat click on the same link (mail-client link prefetch, a
 * recipient clicking twice) reuses the existing lead instead of spawning a
 * new one every time. */
export async function createCampaignInterestLeadLive(campaignId: string, accountId: string): Promise<boolean> {
  const supabase = createAdminSupabase();
  const { data: campaign } = await supabase.from("marketing_campaigns").select("id, name, tenant_id").eq("id", campaignId).maybeSingle();
  if (!campaign) return false;
  const { data: account } = await supabase.from("accounts").select("id").eq("id", accountId).eq("tenant_id", campaign.tenant_id).maybeSingle();
  if (!account) return false;

  const { data: existing } = await supabase
    .from("leads")
    .select("id")
    .eq("account_id", accountId)
    .eq("source_campaign_id", campaignId)
    .maybeSingle();
  if (existing) return true;

  const { error } = await supabase.from("leads").insert({
    tenant_id: campaign.tenant_id,
    account_id: accountId,
    title: `Interest from campaign: ${campaign.name}`,
    source: "campaign",
    source_campaign_id: campaignId,
    status: "new",
  });
  // 23505 = unique_violation on leads_account_campaign_unique_idx -- a
  // concurrent request (double-click, mail-scanner link prefetch) already
  // created this exact lead between our check above and this insert; that's
  // success, not a failure.
  if (error && error.code === "23505") return true;
  return !error;
}

// ── Contracts / AMC ───────────────────────────────────────────────────────────

export type ContractRow = {
  id: string;
  ref: string;
  status: "active" | "expired" | "draft";
  start_date: string | null;
  end_date: string | null;
  value: number | null;
  account_name: string;
};

export async function listContracts(): Promise<ContractRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("contracts")
    .select("id, ref, status, start_date, end_date, value, accounts(name)")
    .eq("tenant_id", tenantId)
    .order("end_date", { ascending: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    id: r.id as string,
    ref: r.ref as string,
    status: r.status as ContractRow["status"],
    start_date: r.start_date as string | null,
    end_date: r.end_date as string | null,
    value: r.value as number | null,
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? "—",
  }));
}

// ── Dispatch ──────────────────────────────────────────────────────────────────

export type DispatchRow = {
  id: string;
  ref: string;
  status: string;
  scheduled_for: string | null;
  description: string | null;
  account_name: string;
  technician_id: string | null;
  technician_name: string | null;
  case_ref: string | null;
};

export async function listDispatch(): Promise<DispatchRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("work_orders")
    .select("id, ref, status, scheduled_for, description, technician_id, accounts(name), technicians(name), service_cases(ref)")
    .eq("tenant_id", tenantId)
    .in("status", ["scheduled", "in_progress"])
    .order("scheduled_for", { ascending: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    id: r.id as string,
    ref: r.ref as string,
    status: r.status as string,
    scheduled_for: r.scheduled_for as string | null,
    description: r.description as string | null,
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? "—",
    technician_id: r.technician_id as string | null,
    technician_name: (Array.isArray(r.technicians) ? r.technicians[0]?.name : r.technicians?.name) ?? null,
    case_ref: (Array.isArray(r.service_cases) ? r.service_cases[0]?.ref : r.service_cases?.ref) ?? null,
  }));
}

// ── Accounts ──────────────────────────────────────────────────────────────────

export type AccountSummary = {
  account: Account;
  referredBy: Account | null;
  counts: {
    contacts: number;
    cases: number;
    assets: number;
    contracts: number;
    quotes: number;
    workOrders: number;
    invoices: number;
  };
};

async function _listAccountsImpl(tenantId: string): Promise<AccountSummary[]> {
  const supabase = createAdminSupabase();

  const { data: accounts } = await supabase
    .from("accounts")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });

  if (!accounts || accounts.length === 0) return [];

  const ids = accounts.map((a: Account) => a.id);
  const referredByIds = accounts
    .map((a: Account) => a.referred_by_account_id)
    .filter((id: string | null): id is string => Boolean(id));

  const [
    { data: contacts },
    { data: cases },
    { data: assets },
    { data: contracts },
    { data: quotes },
    { data: workOrders },
    { data: invoices },
    { data: referredByAccounts },
  ] = await Promise.all([
    supabase.from("contacts").select("id, account_id").in("account_id", ids),
    supabase.from("service_cases").select("id, account_id").in("account_id", ids),
    supabase.from("assets").select("id, account_id").in("account_id", ids),
    supabase.from("contracts").select("id, account_id").in("account_id", ids),
    supabase.from("quotes").select("id, account_id").in("account_id", ids),
    supabase.from("work_orders").select("id, account_id").in("account_id", ids),
    supabase.from("invoices").select("id, account_id").in("account_id", ids),
    referredByIds.length > 0
      ? supabase.from("accounts").select("id, name").in("id", referredByIds)
      : Promise.resolve({ data: [] }),
  ]);

  const refMap = new Map((referredByAccounts ?? []).map((a) => [a.id, a as Account]));

  const count = (rows: { account_id: string }[] | null, id: string) =>
    (rows ?? []).filter((r) => r.account_id === id).length;

  return (accounts as Account[]).map((account) => ({
    account,
    referredBy: account.referred_by_account_id
      ? (refMap.get(account.referred_by_account_id) ?? null) as Account | null
      : null,
    counts: {
      contacts:   count(contacts   as { account_id: string }[], account.id),
      cases:      count(cases      as { account_id: string }[], account.id),
      assets:     count(assets     as { account_id: string }[], account.id),
      contracts:  count(contracts  as { account_id: string }[], account.id),
      quotes:     count(quotes     as { account_id: string }[], account.id),
      workOrders: count(workOrders as { account_id: string }[], account.id),
      invoices:   count(invoices   as { account_id: string }[], account.id),
    },
  }));
}

const _listAccountsCached = unstable_cache(
  _listAccountsImpl,
  ["list-accounts"],
  { revalidate: 30, tags: ["accounts"] }
);

export async function listAccountsLive(): Promise<AccountSummary[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  return listAccountsForTenant(tenantId);
}

/** Shared by listAccountsLive (session-derived tenantId) and the v1 API
 * (bearer-key-resolved tenantId, no session) -- same tenant-scoped query either way. */
export async function listAccountsForTenant(tenantId: string): Promise<AccountSummary[]> {
  const rows = await _listAccountsCached(tenantId);
  return rows.map((s) => ({ ...s, account: decryptAccount(s.account) }));
}

export async function getAccountHubLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  return getAccountHubForTenant(id, tenantId);
}

/** Shared by getAccountHubLive (session-derived tenantId) and the v1 API
 * (bearer-key-resolved tenantId, no session) -- same tenant-scoped query either way. */
export async function getAccountHubForTenant(id: string, tenantId: string) {
  const supabase = createAdminSupabase();

  const { data: account } = await supabase
    .from("accounts")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!account) return null;

  const [
    { data: contacts },
    { data: assets },
    { data: contracts },
    { data: cases },
    { data: quotes },
    { data: workOrders },
    { data: invoices },
    { data: referredByRow },
  ] = await Promise.all([
    supabase.from("contacts").select("*").eq("account_id", id),
    supabase.from("assets").select("*").eq("account_id", id),
    supabase.from("contracts").select("*").eq("account_id", id),
    supabase.from("service_cases").select("*").eq("account_id", id),
    supabase.from("quotes").select("*").eq("account_id", id),
    supabase
      .from("work_orders")
      .select("*, assets(name, kind, rating, serial), technicians(name)")
      .eq("account_id", id),
    supabase.from("invoices").select("*").eq("account_id", id).eq("tenant_id", tenantId),
    account.referred_by_account_id
      ? supabase.from("accounts").select("id, name").eq("id", account.referred_by_account_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mappedWOs = (workOrders ?? []).map((wo: any) => ({
    ...wo,
    authorized_by: { kind: wo.auth_kind ?? "quote", id: wo.auth_id ?? "" },
    asset: (Array.isArray(wo.assets) ? wo.assets[0] : wo.assets) ?? null,
    technician: (Array.isArray(wo.technicians) ? wo.technicians[0] : wo.technicians) ?? null,
  }));

  return {
    account: decryptAccount(account as Account),
    referredBy: (referredByRow ?? null) as Pick<Account, "id" | "name"> | null,
    contacts: ((contacts ?? []) as Contact[]).map(decryptContact),
    sites: [],
    assets: (assets ?? []) as Asset[],
    contracts: (contracts ?? []) as Contract[],
    cases: (cases ?? []) as ServiceCase[],
    leads: [],
    quotes: (quotes ?? []) as Quote[],
    workOrders: mappedWOs as (WorkOrder & { asset: Asset | null; technician: { name: string } | null })[],
    invoices: (invoices ?? []) as Invoice[],
    activities: [] as Activity[],
  };
}

// ── Assets ────────────────────────────────────────────────────────────────────

export type AssetRow = {
  asset: Asset;
  account: Account | null;
  openCaseCount: number;
  loanedToCase: ServiceCase | null;
  loanedToAccount: Account | null;
};

export async function listAssetsLive(): Promise<{ customerAssets: AssetRow[]; loanerStock: AssetRow[] }> {
  const tenantId = await currentTenantId();
  if (!tenantId) return { customerAssets: [], loanerStock: [] };
  const supabase = createAdminSupabase();

  const [{ data: assets }, { data: cases }] = await Promise.all([
    supabase.from("assets").select("*").eq("tenant_id", tenantId).order("name", { ascending: true }),
    supabase.from("service_cases").select("id, ref, asset_id, loaner_asset_id, account_id, status").eq("tenant_id", tenantId),
  ]);

  const allAssets = (assets ?? []) as Asset[];
  const allCases = (cases ?? []) as ServiceCase[];

  const accountIds = [...new Set(allAssets.map((a) => a.account_id).filter(Boolean) as string[])];
  const { data: accounts } = accountIds.length
    ? await supabase.from("accounts").select("*").in("id", accountIds)
    : { data: [] };

  const accountById = new Map((accounts ?? []).map((a) => [a.id, a as Account]));

  const activeCasesByAsset = new Map<string, number>();
  const loanCaseByAsset = new Map<string, ServiceCase>();
  allCases.forEach((sc) => {
    if (sc.asset_id && !["closed", "buyback", "scrapped"].includes(sc.status)) {
      activeCasesByAsset.set(sc.asset_id, (activeCasesByAsset.get(sc.asset_id) ?? 0) + 1);
    }
    if (sc.loaner_asset_id) loanCaseByAsset.set(sc.loaner_asset_id, sc);
  });

  const toRow = (asset: Asset): AssetRow => {
    const loanedCase = asset.is_loaner ? (loanCaseByAsset.get(asset.id) ?? null) : null;
    const loanedAccount = loanedCase ? (accountById.get(loanedCase.account_id ?? "") ?? null) : null;
    return {
      asset,
      account: asset.account_id ? (accountById.get(asset.account_id) ?? null) : null,
      openCaseCount: activeCasesByAsset.get(asset.id) ?? 0,
      loanedToCase: loanedCase,
      loanedToAccount: loanedAccount,
    };
  };

  return {
    customerAssets: allAssets.filter((a) => !a.is_loaner).map(toRow),
    loanerStock:    allAssets.filter((a) =>  a.is_loaner).map(toRow),
  };
}

// ── Contacts ──────────────────────────────────────────────────────────────────

export type ContactWithAccount = {
  contact: Contact;
  account: Account;
};

export async function listContactsLive(): Promise<ContactWithAccount[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("contacts")
    .select("*, accounts(*)")
    .eq("tenant_id", tenantId)
    .order("name");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    contact: decryptContact(r as Contact),
    account: decryptAccount((Array.isArray(r.accounts) ? r.accounts[0] : r.accounts) as Account),
  }));
}

// ── Contact detail ───────────────────────────────────────────────────────────

export async function getContactLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();
  const { data: contact } = await supabase
    .from("contacts")
    .select("*, accounts(*)")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!contact) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acct = (contact as any).accounts;
  const account = (Array.isArray(acct) ? acct[0] : acct) as Account | null;

  const { data: cases } = await supabase
    .from("service_cases")
    .select("id, ref, status, type, complaint, equipment_label, intake_at")
    .eq("account_id", contact.account_id)
    .order("intake_at", { ascending: false });

  return {
    contact: decryptContact(contact as Contact),
    account: account ? decryptAccount(account) : null,
    cases: (cases ?? []) as Pick<ServiceCase, "id" | "ref" | "status" | "type" | "complaint" | "equipment_label" | "intake_at">[],
  };
}

// ── Asset detail ──────────────────────────────────────────────────────────────

export async function getAssetLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();
  const { data: asset } = await supabase
    .from("assets")
    .select("*, accounts(*)")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!asset) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acct = (asset as any).accounts;
  const account = (Array.isArray(acct) ? acct[0] : acct) as Account | null;

  const { data: cases } = await supabase
    .from("service_cases")
    .select("id, ref, status, type, complaint, equipment_label, intake_at, closed_at")
    .eq("asset_id", id)
    .order("intake_at", { ascending: false });

  return {
    asset: asset as Asset,
    account,
    cases: (cases ?? []) as Pick<ServiceCase, "id" | "ref" | "status" | "type" | "complaint" | "equipment_label" | "intake_at" | "closed_at">[],
  };
}

// ── Inventory ─────────────────────────────────────────────────────────────────

export type InventoryItemRow = { item: InventoryItem; supplier: Supplier | null };

export async function listInventoryLive(): Promise<InventoryItemRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const supabase = createAdminSupabase();
  const { data: items } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("name");

  const allItems = (items ?? []) as InventoryItem[];
  const supplierIds = [...new Set(allItems.map((i) => i.supplier_id).filter(Boolean) as string[])];
  const { data: suppliers } = supplierIds.length
    ? await supabase.from("suppliers").select("*").in("id", supplierIds)
    : { data: [] };
  const supplierById = new Map((suppliers ?? []).map((s) => [s.id, s as Supplier]));

  return allItems.map((item) => ({
    item,
    supplier: item.supplier_id ? (supplierById.get(item.supplier_id) ?? null) : null,
  }));
}

export async function getInventoryLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();
  const { data: item } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!item) return null;

  const [{ data: supplier }, { data: transactions }] = await Promise.all([
    (item as InventoryItem).supplier_id
      ? supabase.from("suppliers").select("*").eq("id", (item as InventoryItem).supplier_id!).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("inventory_transactions")
      .select("*")
      .eq("inventory_item_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  return {
    item: item as InventoryItem,
    supplier: supplier as Supplier | null,
    transactions: transactions ?? [],
  };
}

// ── Purchase Orders ──────────────────────────────────────────────────────────

export type PurchaseOrderRow = { po: PurchaseOrder; supplier: Supplier | null };

export async function listPurchaseOrdersLive(): Promise<PurchaseOrderRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const supabase = createAdminSupabase();
  const { data: pos } = await supabase
    .from("purchase_orders")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  const allPos = (pos ?? []) as PurchaseOrder[];
  const supplierIds = [...new Set(allPos.map((p) => p.supplier_id).filter(Boolean))];
  const { data: suppliers } = supplierIds.length
    ? await supabase.from("suppliers").select("*").in("id", supplierIds)
    : { data: [] };
  const supplierById = new Map((suppliers ?? []).map((s) => [s.id, s as Supplier]));

  return allPos.map((po) => ({ po, supplier: supplierById.get(po.supplier_id) ?? null }));
}

export async function getPurchaseOrderLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();
  const { data: po } = await supabase
    .from("purchase_orders")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!po) return null;

  const typedPo = po as PurchaseOrder;
  const [{ data: lines }, { data: supplier }, { data: quote }, { data: serviceCase }] = await Promise.all([
    supabase.from("purchase_order_lines").select("*").eq("po_id", id).order("sl_no"),
    supabase.from("suppliers").select("*").eq("id", typedPo.supplier_id).maybeSingle(),
    typedPo.quote_id
      ? supabase.from("quotes").select("id, ref, account_id").eq("id", typedPo.quote_id).maybeSingle()
      : Promise.resolve({ data: null }),
    typedPo.case_id
      ? supabase.from("service_cases").select("id, ref, account_id").eq("id", typedPo.case_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    po: typedPo,
    lines: (lines ?? []) as PurchaseOrderLine[],
    supplier: supplier as Supplier | null,
    quote: quote as Pick<Quote, "id" | "ref" | "account_id"> | null,
    serviceCase: serviceCase as Pick<ServiceCase, "id" | "ref" | "account_id"> | null,
  };
}

// ── Quotes ────────────────────────────────────────────────────────────────────

export type QuoteSummary = {
  quote: Quote;
  account: Account;
  lineCount: number;
  lines: QuoteLine[];
};

const _listQuotesCached = unstable_cache(
  async (tenantId: string): Promise<QuoteSummary[]> => {
    const supabase = createAdminSupabase();
    // Fetch quotes first so we have IDs to filter quote_lines
    const { data: quotes } = await supabase
      .from("quotes")
      .select("*, accounts(*)")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });

    if (!quotes || quotes.length === 0) return [];

    const quoteIds = quotes.map((q: { id: string }) => q.id);
    const { data: lines } = await supabase
      .from("quote_lines")
      .select("*")
      .in("quote_id", quoteIds);

    const linesByQuote = new Map<string, QuoteLine[]>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (lines ?? []).forEach((l: any) => {
      const arr = linesByQuote.get(l.quote_id) ?? [];
      arr.push(l as QuoteLine);
      linesByQuote.set(l.quote_id, arr);
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return quotes.map((r: any) => ({
      quote: r as Quote,
      account: (Array.isArray(r.accounts) ? r.accounts[0] : r.accounts) as Account,
      lines: linesByQuote.get(r.id) ?? [],
      lineCount: linesByQuote.get(r.id)?.length ?? 0,
    }));
  },
  ["list-quotes"],
  { revalidate: 30, tags: ["quotes"] }
);

export async function listQuotesLive(): Promise<QuoteSummary[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  return listQuotesForTenant(tenantId);
}

/** Shared by listQuotesLive (session-derived tenantId) and the v1 API
 * (bearer-key-resolved tenantId, no session) -- same tenant-scoped query either way. */
export async function listQuotesForTenant(tenantId: string): Promise<QuoteSummary[]> {
  return _listQuotesCached(tenantId);
}

// Which quote ids some service case references (the FK runs case -> quote).
// Everything not in this set is a standalone quote.
export async function getCaseLinkedQuoteIdsLive(): Promise<string[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const supabase = createAdminSupabase();
  const { data } = await supabase
    .from("service_cases")
    .select("quote_id")
    .eq("tenant_id", tenantId)
    .not("quote_id", "is", null);
  return (data ?? []).map((r) => r.quote_id as string);
}

export async function getQuoteLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  return getQuoteForTenant(id, tenantId);
}

/** Shared by getQuoteLive (session-derived tenantId) and the public-link print
 * route (token-verified tenantId, no session) -- same tenant-scoped query
 * either way, just a different source for tenantId. */
async function getQuoteForTenant(id: string, tenantId: string) {
  const supabase = createAdminSupabase();
  const [
    { data: quote },
    { data: lines },
    { data: revisions },
    { data: workOrders },
    { data: existingInvoiceRow },
  ] = await Promise.all([
    supabase.from("quotes").select("*, accounts(*)").eq("id", id).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("quote_lines").select("*").eq("quote_id", id).order("sl_no"),
    supabase.from("quote_revisions").select("*").eq("quote_id", id).order("rev"),
    supabase.from("work_orders").select("*").eq("auth_kind", "quote").eq("auth_id", id),
    supabase.from("invoices").select("id, ref").eq("quote_id", id).eq("tenant_id", tenantId).maybeSingle(),
  ]);

  // Bail before returning anything derived from the sibling queries above --
  // they aren't tenant-filtered themselves, but nothing is exposed unless the
  // primary quote row (which IS tenant-checked) actually matched.
  if (!quote) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accRaw = (Array.isArray((quote as any).accounts) ? (quote as any).accounts[0] : (quote as any).accounts) as Account | null;
  const acc = accRaw ? decryptAccount(accRaw) : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const storedContactId = (quote as any).contact_id as string | null | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const assetIds: string[] = (quote as any).asset_ids ?? [];

  // Both of these only depend on fields already resolved on `quote` above, not
  // on each other -- batch them into one round trip instead of two sequential ones.
  const [{ data: cd }, { data: assetRows }] = await Promise.all([
    storedContactId
      ? supabase.from("contacts").select("*").eq("id", storedContactId).maybeSingle()
      : acc
        ? supabase.from("contacts").select("*").eq("account_id", acc.id).limit(1).maybeSingle()
        : Promise.resolve({ data: null }),
    assetIds.length > 0
      ? supabase.from("assets").select("*").in("id", assetIds)
      : Promise.resolve({ data: [] }),
  ]);
  const contact = cd ? decryptContact(cd as Contact) : null;
  const assets = (assetRows ?? []) as Asset[];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mappedWOs = (workOrders ?? []).map((wo: any) => ({
    ...wo,
    authorized_by: { kind: wo.auth_kind as "quote" | "contract", id: wo.auth_id as string },
  })) as WorkOrder[];

  // Sanitised on read as well as on write: the quotes table can be written outside the API routes, and this value is
  // rendered as HTML on screen, in the PDF and on the customer's public link.
  const q = quote as Quote & { scope_of_work?: string | null };
  return {
    quote: ("scope_of_work" in q ? { ...q, scope_of_work: sanitizeRichText(q.scope_of_work) } : q) as Quote,
    account: acc,
    contact,
    site: null,
    lines: sortBySlNo((lines ?? []) as QuoteLine[]),
    revisions: (revisions ?? []) as QuoteRevision[],
    workOrders: mappedWOs,
    assets,
    existingInvoice: existingInvoiceRow as { id: string; ref: string } | null,
  };
}

/** No session involved -- the caller has already verified the signed public-link
 * token against this exact quote id before calling this. tenantId is looked up
 * from the quote row itself (not from a session/host), then every subsequent
 * query in getQuoteForTenant is still filtered by it. */
export async function getQuoteByPublicTokenLive(id: string) {
  const { data: row } = await createAdminSupabase().from("quotes").select("tenant_id").eq("id", id).maybeSingle();
  if (!row) return null;
  const tenantId = row.tenant_id as string;
  const result = await getQuoteForTenant(id, tenantId);
  if (!result) return null;
  // The customer's page is serialised into its HTML, so whatever is returned here is readable in page source. Margin
  // checks, the loss reason, internal account notes and earlier revisions are for the team, not the customer.
  const strip = <T extends object>(row: T, keys: string[]): T => {
    const out = { ...row } as Record<string, unknown>;
    for (const k of keys) delete out[k];
    return out as T;
  };
  return {
    ...result,
    quote: strip(result.quote, ["loss_reason", "loss_note", "internal_notes"]),
    account: result.account ? strip(result.account, ["notes", "custom_data", "referred_by_account_id"]) : null,
    contact: result.contact ? strip(result.contact, ["notes", "custom_data", "birthday", "linkedin_url"]) : null,
    lines: result.lines.map((l) => strip(l, ["pricing_flags", "unit_cost", "cost_price", "margin_pct"])),
    revisions: [],
    workOrders: [],
    tenantId,
  };
}

/** Minimal tenant fields needed to render a public quote PDF (company info, logo,
 * tax/entity config) -- fetched by id since there's no session to derive it from. */
export async function getTenantForPublicQuoteLive(tenantId: string) {
  const { data } = await createAdminSupabase()
    .from("tenants")
    .select("id, slug, name, logo_url, company_info, config")
    .eq("id", tenantId)
    .maybeSingle();
  return data as { id: string; slug: string; name: string; logo_url: string | null; company_info: CompanyInfo | null; config: TenantConfig | null } | null;
}

// ── Invoices ──────────────────────────────────────────────────────────────────

export async function getInvoiceLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  const { data: invoice } = await supabase
    .from("invoices")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!invoice) return null;

  const [
    { data: lines },
    { data: payments },
    { data: accountRow },
    { data: contactRow },
    { data: quoteRow },
    { data: workOrderRow },
    { data: caseRow },
    { data: contractRow },
  ] = await Promise.all([
    supabase.from("invoice_lines").select("*").eq("invoice_id", id).order("sl_no"),
    supabase.from("invoice_payments").select("*").eq("invoice_id", id).order("paid_on", { ascending: false }),
    supabase.from("accounts").select("*").eq("id", invoice.account_id).maybeSingle(),
    invoice.contact_id
      ? supabase.from("contacts").select("*").eq("id", invoice.contact_id).maybeSingle()
      : Promise.resolve({ data: null }),
    invoice.quote_id
      ? supabase.from("quotes").select("id, ref").eq("id", invoice.quote_id).maybeSingle()
      : Promise.resolve({ data: null }),
    invoice.work_order_id
      ? supabase.from("work_orders").select("id, ref").eq("id", invoice.work_order_id).maybeSingle()
      : Promise.resolve({ data: null }),
    invoice.case_id
      ? supabase.from("service_cases").select("id, ref").eq("id", invoice.case_id).maybeSingle()
      : Promise.resolve({ data: null }),
    invoice.contract_id
      ? supabase.from("contracts").select("id, ref").eq("id", invoice.contract_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    invoice: invoice as Invoice,
    lines: (lines ?? []) as InvoiceLine[],
    payments: (payments ?? []) as InvoicePayment[],
    account: accountRow ? decryptAccount(accountRow as Account) : null,
    contact: contactRow ? decryptContact(contactRow as Contact) : null,
    quote: quoteRow as Pick<Quote, "id" | "ref"> | null,
    workOrder: workOrderRow as Pick<WorkOrder, "id" | "ref"> | null,
    serviceCase: caseRow as Pick<ServiceCase, "id" | "ref"> | null,
    contract: contractRow as Pick<Contract, "id" | "ref"> | null,
  };
}

// ── Cases ─────────────────────────────────────────────────────────────────────

export type CaseSummary = {
  serviceCase: ServiceCase;
  account: Account;
  technicianName: string | null;
};

// Cached per-tenant — admin client with explicit tenant filter (bypasses RLS safely)
const _listCasesCached = unstable_cache(
  async (tenantId: string): Promise<CaseSummary[]> => {
    const supabase = createAdminSupabase();
    const { data } = await supabase
      .from("service_cases")
      .select("*, accounts(*), technicians(name)")
      .eq("tenant_id", tenantId)
      .order("intake_at", { ascending: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((r: any) => ({
      serviceCase: r as ServiceCase,
      account: (Array.isArray(r.accounts) ? r.accounts[0] : r.accounts) as Account,
      technicianName: (Array.isArray(r.technicians) ? r.technicians[0]?.name : r.technicians?.name) ?? null,
    }));
  },
  ["list-cases"],
  { revalidate: 30, tags: ["cases"] }
);

export async function listCasesLive(): Promise<CaseSummary[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  return listCasesForTenant(tenantId);
}

/** Shared by listCasesLive (session-derived tenantId) and the v1 API
 * (bearer-key-resolved tenantId, no session) -- same tenant-scoped query either way. */
export async function listCasesForTenant(tenantId: string): Promise<CaseSummary[]> {
  return _listCasesCached(tenantId);
}

export async function getCaseLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  // Note: service_cases has two FKs to assets (asset_id + loaner_asset_id).
  // Use explicit alias "asset:asset_id(*)" to avoid PostgREST ambiguity error.
  const [
    { data: serviceCase },
    { data: photos },
    { data: inspectionReport },
    { data: subCases },
    { data: caseWorkOrders },
  ] = await Promise.all([
    supabase.from("service_cases").select("*, accounts(*), technicians(*), asset:asset_id(*), contracts(*), quotes(*)").eq("id", id).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("case_photos").select("*").eq("case_id", id).order("taken_at"),
    supabase.from("inspection_reports").select("*").eq("case_id", id).maybeSingle(),
    supabase.from("service_cases").select("*").eq("parent_case_id", id),
    supabase.from("work_orders").select("id, ref, status, scheduled_for, technicians(name)").eq("case_id", id).eq("tenant_id", tenantId).order("created_at", { ascending: false }),
  ]);

  // Bail before returning anything derived from the sibling queries above --
  // same reasoning as getQuoteLive().
  if (!serviceCase) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = serviceCase as any;
  const account    = (Array.isArray(r.accounts)    ? r.accounts[0]    : r.accounts)    as Account | null;
  const technician = (Array.isArray(r.technicians) ? r.technicians[0] : r.technicians) as Technician | null;
  const asset      = (Array.isArray(r.asset)       ? r.asset[0]       : r.asset)       as Asset | null;
  const contract   = (Array.isArray(r.contracts)   ? r.contracts[0]   : r.contracts)   as Contract | null;
  const quote      = (Array.isArray(r.quotes)      ? r.quotes[0]      : r.quotes)      as Quote | null;
  const sc         = serviceCase as ServiceCase;

  // Fetch contact + loaner asset + full linked-assets list in parallel (second round-trip, but concurrent)
  const [{ data: cd }, { data: la }, { data: linkedAssets }] = await Promise.all([
    account
      ? supabase.from("contacts").select("*").eq("account_id", account.id).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    sc.loaner_asset_id
      ? supabase.from("assets").select("*").eq("id", sc.loaner_asset_id).maybeSingle()
      : Promise.resolve({ data: null }),
    sc.asset_ids && sc.asset_ids.length > 0
      ? supabase.from("assets").select("*").in("id", sc.asset_ids)
      : Promise.resolve({ data: [] }),
  ]);
  const contact     = cd ? decryptContact(cd as Contact) : null;
  const loanerAsset = la as Asset | null;

  return {
    serviceCase: serviceCase as ServiceCase,
    account: account ? decryptAccount(account) : null,
    contact,
    asset,
    assets: (linkedAssets ?? []) as Asset[],
    technician,
    contract,
    quote,
    photos: (photos ?? []) as CasePhoto[],
    inspectionReport: (inspectionReport ?? null) as InspectionReport | null,
    loanerAsset,
    subCases: (subCases ?? []) as ServiceCase[],
    workOrders: ((caseWorkOrders ?? []) as unknown as {
      id: string; ref: string; status: WorkOrder["status"]; scheduled_for: string | null;
      technicians: { name: string } | { name: string }[] | null;
    }[]).map((w) => ({
      id: w.id, ref: w.ref, status: w.status, scheduled_for: w.scheduled_for,
      technician_name: (Array.isArray(w.technicians) ? w.technicians[0]?.name : w.technicians?.name) ?? null,
    })),
  };
}

// ── Work Orders ───────────────────────────────────────────────────────────────

export type WorkOrderRow = {
  workOrder: WorkOrder;
  account: Account;
  asset: Asset | null;
  technician: Technician | null;
  authRef: string;
  authKind: "quote" | "contract";
  serviceCase: ServiceCase | null;
};

export async function listWorkOrdersLive(): Promise<WorkOrderRow[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const supabase = createAdminSupabase();

  const [{ data: wos }, { data: quotes }, { data: contracts }] = await Promise.all([
    supabase
      .from("work_orders")
      .select("*, accounts(*), assets(id, name, kind, rating, serial), technicians(*), service_cases(id, ref, status)")
      .eq("tenant_id", tenantId)
      .order("scheduled_for", { ascending: true }),
    supabase.from("quotes").select("id, ref").eq("tenant_id", tenantId),
    supabase.from("contracts").select("id, ref").eq("tenant_id", tenantId),
  ]);

  const quoteRefById    = new Map((quotes    ?? []).map((q) => [q.id, q.ref as string]));
  const contractRefById = new Map((contracts ?? []).map((c) => [c.id, c.ref as string]));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (wos ?? []).map((r: any) => {
    const authKind = (r.auth_kind ?? "quote") as "quote" | "contract";
    const authRef = authKind === "quote"
      ? (quoteRefById.get(r.auth_id) ?? r.auth_id ?? "")
      : (contractRefById.get(r.auth_id) ?? r.auth_id ?? "");
    return {
      workOrder: { ...r, authorized_by: { kind: authKind, id: r.auth_id ?? "" } } as WorkOrder,
      account:     (Array.isArray(r.accounts)      ? r.accounts[0]     : r.accounts)     as Account,
      asset:       (Array.isArray(r.assets)        ? r.assets[0]       : r.assets)       as Asset | null ?? null,
      technician:  (Array.isArray(r.technicians)   ? r.technicians[0]  : r.technicians)  as Technician | null ?? null,
      serviceCase: (Array.isArray(r.service_cases) ? r.service_cases[0]: r.service_cases)as ServiceCase | null ?? null,
      authRef,
      authKind,
    };
  });
}

export async function getWorkOrderLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  const [{ data: wo }, { data: visitLogs }] = await Promise.all([
    supabase
      .from("work_orders")
      .select("*, accounts(*), assets(*), technicians(*), service_cases(*)")
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    supabase.from("visit_logs").select("*").eq("work_order_id", id).order("visit_date"),
  ]);

  // Bail before returning anything derived from visitLogs above -- same
  // reasoning as getQuoteLive()/getCaseLive().
  if (!wo) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = wo as any;
  const authKind = (r.auth_kind ?? "quote") as "quote" | "contract";
  const account     = (Array.isArray(r.accounts)      ? r.accounts[0]     : r.accounts)     as Account | null;
  const asset       = (Array.isArray(r.assets)        ? r.assets[0]       : r.assets)       as Asset | null;
  const technician  = (Array.isArray(r.technicians)   ? r.technicians[0]  : r.technicians)  as Technician | null;
  const serviceCase = (Array.isArray(r.service_cases) ? r.service_cases[0]: r.service_cases)as ServiceCase | null;

  // Fetch auth reference
  let quote: Quote | null = null;
  let contract: Contract | null = null;
  if (authKind === "quote" && r.auth_id) {
    const { data: q } = await supabase.from("quotes").select("*").eq("id", r.auth_id).maybeSingle();
    quote = q as Quote | null;
  } else if (authKind === "contract" && r.auth_id) {
    const { data: c } = await supabase.from("contracts").select("*").eq("id", r.auth_id).maybeSingle();
    contract = c as Contract | null;
  }

  let loanerAsset: Asset | null = null;
  if (serviceCase?.loaner_asset_id) {
    const { data: la } = await supabase.from("assets").select("*").eq("id", serviceCase.loaner_asset_id).maybeSingle();
    loanerAsset = la as Asset | null;
  }

  return {
    workOrder: { ...r, authorized_by: { kind: authKind, id: r.auth_id ?? "" } } as WorkOrder,
    account,
    asset,
    technician,
    serviceCase,
    quote,
    contract,
    loanerAsset,
    visitLogs: (visitLogs ?? []) as VisitLog[],
  };
}

// ── Technicians ───────────────────────────────────────────────────────────────

export type TechnicianCard = {
  technician: Technician;
  todayWorkOrders: WorkOrder[];
  currentLeave: TechnicianLeave | null;
  monthStats: { visits: number; kmTravelled: number; visitedAccounts: number };
};

export async function listTechniciansLive(): Promise<TechnicianCard[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const supabase = createAdminSupabase();
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);

  const [
    { data: technicians },
    { data: workOrders },
    { data: leaves },
    { data: visits },
  ] = await Promise.all([
    supabase.from("technicians").select("*").eq("tenant_id", tenantId).order("name"),
    supabase.from("work_orders").select("*").eq("tenant_id", tenantId).gte("scheduled_for", today).lte("scheduled_for", today),
    supabase.from("technician_leaves").select("*").eq("tenant_id", tenantId).lte("from_date", today).gte("to_date", today),
    supabase.from("visit_logs").select("*").eq("tenant_id", tenantId).gte("visit_date", thisMonth + "-01"),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (technicians ?? []).map((tech: any) => {
    const t = tech as Technician & { certifications?: unknown; cert_expiry?: unknown };
    const resolved: Technician = {
      ...t,
      certifications: Array.isArray(t.certifications) ? t.certifications as string[] : [],
      cert_expiry: (t.cert_expiry && typeof t.cert_expiry === "object" && !Array.isArray(t.cert_expiry)) ? t.cert_expiry as Record<string, string> : {},
    };
    const todayWOs = (workOrders ?? []).filter((wo: WorkOrder) => wo.technician_id === tech.id);
    const leave = (leaves ?? []).find((l: TechnicianLeave) => l.technician_id === tech.id) ?? null;
    const monthVisits = (visits ?? []).filter((v: VisitLog) => v.technician_id === tech.id && v.status === "completed");
    return {
      technician: resolved,
      todayWorkOrders: todayWOs.map((wo: WorkOrder & { auth_kind?: string; auth_id?: string }) => ({
        ...wo,
        authorized_by: { kind: (wo.auth_kind ?? "quote") as "quote" | "contract", id: wo.auth_id ?? "" },
      })) as WorkOrder[],
      currentLeave: leave as TechnicianLeave | null,
      monthStats: {
        visits:          monthVisits.length,
        kmTravelled:     monthVisits.reduce((s: number, v: VisitLog) => s + ((v.travel_distance_km ?? 0) * 2), 0),
        visitedAccounts: new Set(monthVisits.map((v: VisitLog) => v.account_id)).size,
      },
    };
  });
}

export type CalendarDay = {
  date: string;
  isLeave: boolean;
  leaveReason: string | null;
  workOrders: WorkOrder[];
  visitLogs: VisitLog[];
  slotsFree: number;
  slotsTotal: number;
};

export async function getTechnicianDetailLive(techId: string, yearMonth: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  const [year, month] = yearMonth.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthStart = `${yearMonth}-01`;
  const monthEnd   = `${yearMonth}-${String(daysInMonth).padStart(2, "0")}`;

  const [
    { data: tech },
    { data: leaves },
    { data: allWOs },
    { data: allVisits },
  ] = await Promise.all([
    supabase.from("technicians").select("*").eq("id", techId).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("technician_leaves").select("*").eq("technician_id", techId),
    supabase.from("work_orders").select("*, accounts(name)").eq("technician_id", techId),
    supabase.from("visit_logs").select("*, accounts(name)").eq("technician_id", techId),
  ]);

  // Bail before returning anything derived from the sibling queries above --
  // same reasoning as getQuoteLive()/getCaseLive().
  if (!tech) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tech as any;
  const technician: Technician = {
    ...t,
    certifications: Array.isArray(t.certifications) ? t.certifications : [],
    cert_expiry: (t.cert_expiry && typeof t.cert_expiry === "object") ? t.cert_expiry : {},
  };

  const typedLeaves = (leaves ?? []) as TechnicianLeave[];
  const typedWOs = (allWOs ?? []).map((wo: WorkOrder & { auth_kind?: string; auth_id?: string }) => ({
    ...wo,
    authorized_by: { kind: (wo.auth_kind ?? "quote") as "quote" | "contract", id: wo.auth_id ?? "" },
  })) as WorkOrder[];
  const typedVisits = (allVisits ?? []) as VisitLog[];

  const calendarDays: CalendarDay[] = Array.from({ length: daysInMonth }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    const date = `${yearMonth}-${day}`;
    const leave = typedLeaves.find((l) => l.from_date <= date && l.to_date >= date) ?? null;
    const dayWOs = typedWOs.filter((wo) => wo.scheduled_for === date);
    const dayVisits = typedVisits.filter((v) => v.visit_date === date);
    const scheduledCount = dayWOs.length + dayVisits.filter((v) => !dayWOs.some((w) => w.id === v.work_order_id)).length;
    return {
      date,
      isLeave: leave !== null,
      leaveReason: leave?.reason ?? null,
      workOrders: dayWOs,
      visitLogs: dayVisits,
      slotsFree: Math.max(0, technician.max_visits_per_day - scheduledCount),
      slotsTotal: technician.max_visits_per_day,
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accountById = new Map((allWOs ?? []).map((w: any) => [w.id, (Array.isArray(w.accounts) ? w.accounts[0] : w.accounts) as Account | null]));

  const recentVisits = typedVisits
    .filter((v) => v.visit_date >= monthStart && v.visit_date <= monthEnd)
    .sort((a, b) => b.visit_date.localeCompare(a.visit_date))
    .slice(0, 10)
    .map((v) => ({
      visitLog: v,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      account: ((allVisits as any[])?.find((r: any) => r.id === v.id) as any)?.accounts ?? null,
      workOrder: typedWOs.find((w) => w.id === v.work_order_id) ?? null,
    }));

  const upcomingWOs = typedWOs
    .filter((wo) => {
      const sf = wo.scheduled_for ?? "";
      return sf >= monthStart && (wo.status === "scheduled" || wo.status === "in_progress");
    })
    .map((wo) => ({ workOrder: wo, account: accountById.get(wo.id) ?? null }));

  const monthVisits = typedVisits.filter((v) => v.visit_date >= monthStart && v.visit_date <= monthEnd);
  const completed = monthVisits.filter((v) => v.status === "completed");
  const monthStats = {
    totalVisits:    monthVisits.length,
    completed:      completed.length,
    kmTravelled:    monthVisits.reduce((s, v) => s + ((v.travel_distance_km ?? 0) * 2), 0),
    avgWorkMinutes: completed.length === 0 ? 0 : Math.round(
      completed.reduce((s, v) => {
        if (!v.work_start_time || !v.work_end_time) return s;
        const [sh, sm] = v.work_start_time.split(":").map(Number);
        const [eh, em] = v.work_end_time.split(":").map(Number);
        const bk = (v.break_start_time && v.break_end_time)
          ? (() => { const [bsh, bsm] = v.break_start_time!.split(":").map(Number); const [beh, bem] = v.break_end_time!.split(":").map(Number); return (beh * 60 + bem) - (bsh * 60 + bsm); })()
          : 0;
        return s + ((eh * 60 + em) - (sh * 60 + sm) - bk);
      }, 0) / completed.length
    ),
  };

  return { technician, calendarDays, leaves: typedLeaves, recentVisits, upcomingWOs, monthStats };
}

// ── Pricing & Text Fragments ──────────────────────────────────────────────────

export async function listPricingItemsLive(): Promise<PricingItem[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase().from("pricing_items").select("*").eq("tenant_id", tenantId).order("category").order("description");
  return (data ?? []) as PricingItem[];
}

export async function listTextFragmentsLive(): Promise<TextFragment[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase().from("text_fragments").select("*").eq("tenant_id", tenantId).order("category").order("label");
  return (data ?? []) as TextFragment[];
}

export async function getQuoteFormDataLive() {
  const tenantId = await currentTenantId();
  if (!tenantId) {
    return {
      accounts: [], contacts: [], assets: [], pricingItems: [], inventoryItems: [], products: [], textFragments: [],
      tenantEntities: [] as import("@/lib/constants").TenantEntity[],
      tenantTax: { label: "GST", rate: 18, inclusive: false },
    };
  }
  const admin = createAdminSupabase();

  const [
    { data: accounts },
    { data: contacts },
    { data: assets },
    { data: pricingItems },
    { data: inventoryItems },
    { data: products },
    { data: textFragments },
    { data: tenantRow },
  ] = await Promise.all([
    admin.from("accounts").select("*").eq("tenant_id", tenantId).order("name"),
    admin.from("contacts").select("*").eq("tenant_id", tenantId).order("name"),
    admin.from("assets").select("*").eq("tenant_id", tenantId).not("account_id", "is", null).order("name"),
    admin.from("pricing_items").select("*").eq("tenant_id", tenantId).order("category").order("description"),
    admin.from("inventory_items").select("id, sku, name, uom, unit_cost, qty_on_hand").eq("tenant_id", tenantId).eq("status", "active").order("name"),
    admin.from("products").select("id, sku, name, uom, list_price, category").eq("tenant_id", tenantId).eq("status", "active").order("name"),
    admin.from("text_fragments").select("*").eq("tenant_id", tenantId).order("category").order("label"),
    admin.from("tenants").select("config").eq("id", tenantId).single(),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const config = (tenantRow as any)?.config ?? {};

  return {
    accounts:      ((accounts  ?? []) as Account[]).map(decryptAccount),
    contacts:      ((contacts  ?? []) as Contact[]).map(decryptContact),
    assets:        (assets        ?? []) as Asset[],
    pricingItems:  (pricingItems  ?? []) as PricingItem[],
    inventoryItems: inventoryItems ?? [],
    // Missing table (0098 not applied yet) degrades to an empty catalog tab.
    products: products ?? [],
    textFragments: (textFragments ?? []) as TextFragment[],
    tenantEntities: (config.entities ?? []) as import("@/lib/constants").TenantEntity[],
    tenantTax:      config.tax ?? { label: "GST", rate: 18, inclusive: false },
  };
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

const OPEN_CASE_STATUSES: CaseStatus[] = [
  "intake","inspection","report_sent","report_approved",
  "quote_sent","quote_approved","in_repair","qa","ready",
];

export async function getDashboardSummaryLive() {
  const tenantId = await currentTenantId();
  if (!tenantId) {
    return {
      kpis: { openCases: 0, inRepair: 0, awaitingApproval: 0, activeContracts: 0, openQuoteValue: 0, activeWorkOrders: 0 },
      attention: [], readyCases: [], workOrderRows: [], recentActivity: [], overdueInvoices: [],
    };
  }
  const supabase = createAdminSupabase();
  const today = new Date().toISOString().slice(0, 10);

  const [
    tenant,
    { data: cases },
    { data: contracts },
    { data: quotes },
    { data: workOrders },
    { data: activities },
    { data: overdueInvoiceRows },
  ] = await Promise.all([
    getTenant(),
    supabase.from("service_cases").select("id, status, account_id, ref, intake_at, equipment_label").eq("tenant_id", tenantId).order("intake_at", { ascending: true }),
    supabase.from("contracts").select("id, status").eq("tenant_id", tenantId),
    supabase.from("quotes").select("id, status, total").eq("tenant_id", tenantId),
    supabase.from("work_orders").select("*, accounts(name), technicians(name)").eq("tenant_id", tenantId).in("status", ["in_progress", "scheduled"]).order("scheduled_for"),
    supabase.from("activities").select("*, accounts(name)").eq("tenant_id", tenantId).order("at", { ascending: false }).limit(5),
    supabase.from("invoices").select("id, ref, due_date, total, paid_amount, accounts(name)").eq("tenant_id", tenantId).in("status", ["sent", "partial", "overdue"]).not("due_date", "is", null).lt("due_date", today),
  ]);

  const allCases = (cases ?? []) as ServiceCase[];
  const allContracts = (contracts ?? []) as Contract[];
  const allQuotes = (quotes ?? []) as Quote[];

  // "Open pipeline value" must walk the tenant's actual configured quote statuses
  // (Settings -> Statuses), not a hardcoded sent/approved pair -- a tenant that
  // renamed or added quote statuses would otherwise see quotes in those statuses
  // silently drop out of this KPI, same bug class as quotesByStatus above.
  // Any quote not yet won or lost counts, including drafts -- matches the
  // Quotations page's "In pipeline" tile.
  const quoteStatusDefs = tenant?.config?.quote_statuses ?? DEFAULT_QUOTE_STATUSES;
  const openPipelineStatuses = new Set(
    quoteStatusDefs.filter((d) => !d.is_closed).map((d) => d.value)
  );

  const kpis = {
    openCases:        allCases.filter((sc) => OPEN_CASE_STATUSES.includes(sc.status)).length,
    inRepair:         allCases.filter((sc) => sc.status === "in_repair").length,
    awaitingApproval: allCases.filter((sc) => sc.status === "report_sent" || sc.status === "quote_sent").length,
    activeContracts:  allContracts.filter((c) => c.status === "active").length,
    openQuoteValue:   allQuotes.filter((q) => openPipelineStatuses.has(q.status)).reduce((s, q) => s + q.total, 0),
    activeWorkOrders: (workOrders ?? []).length,
  };

  // Fetch account names for all priority cases (awaiting response + qa/ready)
  const PRIORITY_STATUSES: CaseStatus[] = ["report_sent", "quote_sent", "qa", "ready"];
  const priorityAccountIds = [...new Set(
    allCases.filter((sc) => PRIORITY_STATUSES.includes(sc.status)).map((sc) => sc.account_id)
  )];
  const { data: priorityAccounts } = priorityAccountIds.length
    ? await supabase.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", priorityAccountIds)
    : { data: [] };
  const acctMap = new Map((priorityAccounts ?? []).map((a) => [a.id, a as Account]));

  const attention = allCases
    .filter((sc) => sc.status === "report_sent" || sc.status === "quote_sent")
    .map((sc) => ({ serviceCase: sc, account: acctMap.get(sc.account_id) ?? null }));

  const readyCases = allCases
    .filter((sc) => sc.status === "qa" || sc.status === "ready")
    .map((sc) => ({ serviceCase: sc, account: acctMap.get(sc.account_id) ?? null }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workOrderRows = (workOrders ?? []).map((wo: any) => ({
    workOrder: { ...wo, authorized_by: { kind: (wo.auth_kind ?? "quote") as "quote" | "contract", id: wo.auth_id ?? "" } } as WorkOrder,
    account: (Array.isArray(wo.accounts) ? wo.accounts[0] : wo.accounts) as Account | null,
    tech: (Array.isArray(wo.technicians) ? wo.technicians[0] : wo.technicians) as { name: string } | null,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recentActivity = (activities ?? []).map((act: any) => ({
    activity: act as Activity,
    account: (Array.isArray(act.accounts) ? act.accounts[0] : act.accounts) as Account | null,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const overdueInvoices = (overdueInvoiceRows ?? []).map((inv: any) => ({
    id: inv.id as string,
    ref: inv.ref as string,
    due_date: inv.due_date as string,
    total: inv.total as number,
    paid_amount: inv.paid_amount as number,
    accountName: (Array.isArray(inv.accounts) ? inv.accounts[0]?.name : inv.accounts?.name) ?? "—",
  }));

  return { kpis, attention, readyCases, workOrderRows, recentActivity, overdueInvoices };
}

// ── Analytics ─────────────────────────────────────────────────────────────────

export type AnalyticsData = {
  totals: {
    accounts: number; contacts: number; customerAssets: number; openCases: number;
    workOrders: number; activeContracts: number; leads: number; technicians: number;
    products: number;
    openDeals: number;
    openDealValue: number;
    weightedDealValue: number;
    /** RFQs still waiting on suppliers, and those with replies to award (0128). */
    openRfqs: number;
    rfqsToAward: number;
    /** Draft and quoted project estimates (0131). */
    draftEstimates: number;
    quotedEstimates: number;
    /** Targets in active ABM programs, and how many of them are engaged or further (0180). */
    abmTargets: number;
    abmEngaged: number;
    /** Sales orders still to confirm (drafts), confirmed ones, and the value of the confirmed (0212). */
    draftOrders: number;
    openOrders: number;
    openOrderValue: number;
    /** Drawing revisions waiting for a named approver to release (0255). */
    drawingsWaiting?: number;
    qualityOpenNcrs?: number;
  };
  accountsByType: Array<{ type: string; label: string; count: number }>;
  leadFunnel: Array<{ stage: string; count: number }>;
  assetsByKind: Array<{ kind: string; label: string; count: number; loanerCount: number }>;
  loanerStock: { available: number; onLoan: number; total: number };
  quotesByStatus: Array<{ status: string; label: string; count: number; value: number }>;
  /** Standard Quotes (their own tables, not the Quotations ones above). Open = draft + sent. */
  standardQuotes: { open: number; openValue: number; acceptedValue: number; byStatus: Array<{ status: string; label: string; count: number; value: number }> };
  quoteTrend: Array<{ dateLabel: string; value: number; cumulative: number }>;
  quoteOutcomeTotals: { open: number; won: number; lost: number; dropped: number };
  // Counts, beside the VALUE totals above. quoteOutcomeTotals sums q.total --
  // money -- which is what Reports wants; a sentence that says "38 open
  // quotations" needs the other number, and deriving it from quotesByStatus
  // is not the same question (a status can hold quotes of any outcome).
  quoteOutcomeCounts: { open: number; won: number; lost: number; dropped: number };
  quoteOverdueCount: number;
  quoteSource: { caseLinked: { count: number; value: number }; standalone: { count: number; value: number } };
  casesByStatus: Array<{ status: string; label: string; count: number }>;
  workOrdersByStatus: Array<{ status: string; label: string; count: number }>;
  techniciansByStatus: Array<{ status: string; label: string; count: number }>;
  invoicesByStatus: Array<{ status: string; label: string; count: number; value: number }>;
  invoiceTotals: { invoiced: number; paid: number; outstanding: number };
  topAccountsByRevenue: Array<{ accountId: string; name: string; value: number }>;
  contractStats: { activeCount: number; totalValue: number };
  recentActivity: Array<{ text: string; at: string; pillar: Activity["pillar"]; accountName: string }>;
  accountNews: AccountNewsItem[];
  businessNews: AccountNewsItem[];
  wfmAttendanceBySite: Array<{ site: string; onTime: number; late: number; absent: number }>;
  wfmNightShiftCost: { count: number; amount: number };
  wfmCorrectionsByStatus: Array<{ status: string; label: string; count: number }>;
  wfmLeaveRequestsByStatus: Array<{ status: string; label: string; count: number }>;
  wfmRecheckByStatus: Array<{ status: string; label: string; count: number }>;
  wfmHeadcountBySite: Array<{ site: string; count: number }>;
  wfmWorkforceComposition: { totalActive: number; supervisors: number; fullTime: number; contractors: number };
  wfmLeaveTakenByType: Array<{ type: string; days: number }>;
  wfmProjectHours: Array<{ id: string | null; name: string; ref: string | null; minutes: number }>;
  wfmProjectBudget: Array<{ id: string; name: string; ref: string | null; workedMinutes: number; budgetHours: number; pct: number }>;
  wfmProjectBilling: { invoicedAmount: number; invoicedCount: number; unbilledMinutes: number; unbilledProjects: number };
  /** Shared Inbox (0214), only populated with features.inbox: counts, never mail. */
  inbox: InboxAnalytics;
  /** The tender edition's dashboard blocks: only with features.gcc_tender, and null when the read failed (the blocks then say so). */
  tender: TenderDeskData | null;
  /** Project cost and profitability (features.project_dashboards): the portfolio for THIS caller; null when the module is off or they may not see cost and margin. */
  projectFinance: ProjectFinanceAnalytics;
  /** D365 insights (features.erp_insights): production orders and item requirements read back from the ERP; null when the module is off or this person may not open Contract projects. */
  erpInsights: ErpInsightsAnalytics;
};

const CASE_STATUS_LABEL_MAP: Record<string, string> = {
  intake: "Intake", inspection: "Inspection", report_sent: "Report sent",
  report_approved: "Report approved", quote_sent: "Quote sent", quote_approved: "Quote approved",
  in_repair: "In repair", qa: "QA", ready: "Ready", closed: "Closed", buyback: "Buyback", scrapped: "Scrapped",
};

/**
 * `opts.tender: false` leaves the tender edition's dashboard data out (the Reports page does not draw it). Without the option a workspace
 * that has gcc_tender gets it, read once per call.
 */
export async function getAnalyticsDataLive(opts: { tender?: boolean; closedProjects?: boolean } = {}): Promise<AnalyticsData> {
  const tenantId = await currentTenantId();
  if (!tenantId) {
    return {
      totals: { accounts: 0, contacts: 0, customerAssets: 0, openCases: 0, workOrders: 0, activeContracts: 0, leads: 0, technicians: 0, products: 0, openDeals: 0, openDealValue: 0, weightedDealValue: 0, openRfqs: 0, rfqsToAward: 0, draftEstimates: 0, quotedEstimates: 0, abmTargets: 0, abmEngaged: 0, draftOrders: 0, openOrders: 0, openOrderValue: 0, drawingsWaiting: 0, qualityOpenNcrs: 0 },
      accountsByType: [], leadFunnel: [], assetsByKind: [],
      loanerStock: { available: 0, onLoan: 0, total: 0 },
      quotesByStatus: [], standardQuotes: { open: 0, openValue: 0, acceptedValue: 0, byStatus: [] }, quoteTrend: [], casesByStatus: [], workOrdersByStatus: [],
      quoteOutcomeTotals: { open: 0, won: 0, lost: 0, dropped: 0 },
      quoteOutcomeCounts: { open: 0, won: 0, lost: 0, dropped: 0 },
      quoteOverdueCount: 0,
      quoteSource: { caseLinked: { count: 0, value: 0 }, standalone: { count: 0, value: 0 } },
      techniciansByStatus: [], invoicesByStatus: [],
      invoiceTotals: { invoiced: 0, paid: 0, outstanding: 0 },
      topAccountsByRevenue: [],
      contractStats: { activeCount: 0, totalValue: 0 },
      recentActivity: [],
      accountNews: [],
      businessNews: [],
      wfmAttendanceBySite: [],
      wfmNightShiftCost: { count: 0, amount: 0 },
      wfmCorrectionsByStatus: [],
      wfmLeaveRequestsByStatus: [],
      wfmRecheckByStatus: [],
      wfmHeadcountBySite: [],
      wfmWorkforceComposition: { totalActive: 0, supervisors: 0, fullTime: 0, contractors: 0 },
      wfmLeaveTakenByType: [],
      wfmProjectHours: [],
      wfmProjectBudget: [],
      wfmProjectBilling: { invoicedAmount: 0, invoicedCount: 0, unbilledMinutes: 0, unbilledProjects: 0 },
      inbox: NO_INBOX_ANALYTICS,
      tender: null, projectFinance: null, erpInsights: null,
    };
  }
  const supabase = createAdminSupabase();

  const [
    tenant,
    { data: accounts }, { count: contactCount }, { data: assets },
    { data: cases }, { data: workOrders }, { data: contracts },
    { data: leads }, { data: technicians }, { data: quotes },
    { data: invoices }, { data: activities }, { count: productCount }, { data: openDealsRaw }, { data: rfqRaw }, { data: estimateRaw }, { data: abmRaw }, { data: orderRaw }, { data: sqRaw },
  ] = await Promise.all([
    getTenant(),
    readAllPages((lo, hi) => supabase.from("accounts").select("id, type").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId),
    readAllPages((lo, hi) => supabase.from("assets").select("id, kind, is_loaner, loaner_status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("service_cases").select("id, status, quote_id").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("work_orders").select("id, status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("contracts").select("id, status, value").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("leads").select("id, status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("technicians").select("id, status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("quotes").select("id, status, outcome, total, valid_until, created_at, account_id, accounts(name)").eq("tenant_id", tenantId).order("created_at").order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("invoices").select("id, status, total, paid_amount, account_id, accounts(name)").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    supabase.from("activities").select("*, accounts(name)").eq("tenant_id", tenantId).order("at", { ascending: false }).limit(6),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "active"),
    // 0120 may be pending on an environment: an error reads as no deals.
    readAllPages((lo, hi) => supabase.from("opportunities").select("amount, probability").eq("tenant_id", tenantId).eq("outcome", "open").order("id", { ascending: true }).range(lo, hi)),
    // 0128 may be pending: an error reads as no RFQs.
    readAllPages((lo, hi) => supabase.from("rfqs").select("status").eq("tenant_id", tenantId).in("status", ["sent", "partially_replied", "replied"]).order("id", { ascending: true }).range(lo, hi)),
    // 0131 may be pending: an error reads as no estimates.
    readAllPages((lo, hi) => supabase.from("estimates").select("status").eq("tenant_id", tenantId).in("status", ["draft", "quoted"]).order("id", { ascending: true }).range(lo, hi)),
    // 0180-0181 may be pending: an error reads as no ABM targets.
    readAllPages((lo, hi) => supabase.from("abm_target_accounts").select("progress, abm_programs!inner(status)").eq("tenant_id", tenantId).eq("abm_programs.status", "active").order("id", { ascending: true }).range(lo, hi)),
    // 0212 may be pending: an error reads as no orders.
    readAllPages((lo, hi) => supabase.from("sales_orders").select("status, total").eq("tenant_id", tenantId).in("status", ["draft", "confirmed"]).order("id", { ascending: true }).range(lo, hi)),
    // Standard Quotes are their own table family (0053). An error reads as none.
    readAllPages((lo, hi) => supabase.from("standard_quotes").select("status, total").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
  ]);
  // Drawings waiting for release (0255): asked only of a workspace that owns the register; a pending migration reads as none.
  const drawingsWaiting = tenant?.features?.drawing_register === true
    ? (await supabase.from("drawing_revisions").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "in_review")).count ?? 0
    : 0;
  const qualityNcrCount = tenant?.features?.quality === true
    ? (await supabase.from("quality_ncrs").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).in("status", ["open", "in_approval"])).count
    : 0;
  const sqRows = (sqRaw ?? []) as Array<{ status: string; total: number | null }>;
  const sqLabels: Record<string, string> = { draft: "Draft", sent: "Sent", accepted: "Accepted", rejected: "Rejected", expired: "Expired" };
  const sqStatuses = [...new Set([...Object.keys(sqLabels), ...sqRows.map((q) => q.status)])];
  const standardQuotes = {
    open: sqRows.filter((q) => q.status === "draft" || q.status === "sent").length,
    openValue: sqRows.filter((q) => q.status === "draft" || q.status === "sent").reduce((s, q) => s + Number(q.total ?? 0), 0),
    acceptedValue: sqRows.filter((q) => q.status === "accepted").reduce((s, q) => s + Number(q.total ?? 0), 0),
    byStatus: sqStatuses.map((status) => {
      const rows = sqRows.filter((q) => q.status === status);
      return { status, label: sqLabels[status] ?? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " "), count: rows.length, value: rows.reduce((s, q) => s + Number(q.total ?? 0), 0) };
    }).filter((x) => x.count > 0 || sqLabels[x.status] !== undefined),
  };
  const orderRows = (orderRaw ?? []) as Array<{ status: string; total: number | null }>;
  const abmRows = (abmRaw ?? []) as unknown as Array<{ progress: string }>;
  const estimateRows = (estimateRaw ?? []) as Array<{ status: string }>;
  const openRfqRows = (rfqRaw ?? []) as Array<{ status: string }>;
  const openDeals = (openDealsRaw ?? []) as Array<{ amount: number | null; probability: number | null }>;

  const allAccounts    = (accounts    ?? []) as Array<{ id: string; type: string }>;
  const allAssets      = (assets      ?? []) as Array<{ id: string; kind: string; is_loaner: boolean; loaner_status: string | null }>;
  const allCases       = (cases       ?? []) as Array<{ id: string; status: string; quote_id: string | null }>;
  const allWorkOrders  = (workOrders  ?? []) as Array<{ id: string; status: string }>;
  const allContracts   = (contracts   ?? []) as Array<{ id: string; status: string; value: number | null }>;
  const allLeads       = (leads       ?? []) as Array<{ id: string; status: string }>;
  const allTechnicians = (technicians ?? []) as Array<{ id: string; status: string }>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allQuotes      = (quotes      ?? []) as any as Array<{ id: string; status: string; outcome: "open" | "won" | "lost" | "dropped"; total: number; valid_until: string | null; created_at: string; account_id: string; accounts: { name: string } | { name: string }[] | null }>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allInvoices    = (invoices    ?? []) as any as Array<{ id: string; status: string; total: number; paid_amount: number; account_id: string; accounts: { name: string } | { name: string }[] | null }>;

  const totals = {
    accounts:        allAccounts.length,
    contacts:        contactCount ?? 0,
    customerAssets:  allAssets.filter((a) => !a.is_loaner).length,
    openCases:       allCases.filter((c) => OPEN_CASE_STATUSES.includes(c.status as CaseStatus)).length,
    workOrders:      allWorkOrders.length,
    activeContracts: allContracts.filter((c) => c.status === "active").length,
    leads:           allLeads.length,
    technicians:     allTechnicians.length,
    // Table may predate migration 0098 on an environment -- a null count
    // (relation missing) degrades to 0 rather than failing the dashboard.
    products:        productCount ?? 0,
    openDeals:       openDeals.length,
    openDealValue:   openDeals.reduce((s, d) => s + Number(d.amount ?? 0), 0),
    weightedDealValue: openDeals.reduce((s, d) => s + Number(d.amount ?? 0) * (Number(d.probability ?? 0) / 100), 0),
    openRfqs:        openRfqRows.length,
    rfqsToAward:     openRfqRows.filter((r) => r.status !== "sent").length,
    draftEstimates:  estimateRows.filter((e) => e.status === "draft").length,
    quotedEstimates: estimateRows.filter((e) => e.status === "quoted").length,
    abmTargets:      abmRows.filter((t) => t.progress !== "dropped").length,
    abmEngaged:      abmRows.filter((t) => ["engaged", "in_talks", "deal_open", "won"].includes(t.progress)).length,
    draftOrders:     orderRows.filter((o) => o.status === "draft").length,
    openOrders:      orderRows.filter((o) => o.status === "confirmed").length,
    openOrderValue:  orderRows.filter((o) => o.status === "confirmed").reduce((s, o) => s + Number(o.total ?? 0), 0),
    drawingsWaiting,
    // 0291 may be pending on an environment: an error reads as none.
    qualityOpenNcrs: qualityNcrCount ?? 0,
  };

  const accountTypeCounts = new Map<string, number>();
  allAccounts.forEach((a) => accountTypeCounts.set(a.type, (accountTypeCounts.get(a.type) ?? 0) + 1));
  const accountsByType = [
    { type: "oem",          label: "OEM / Vendor",    count: accountTypeCounts.get("oem")          ?? 0 },
    { type: "direct",       label: "Direct customer", count: accountTypeCounts.get("direct")       ?? 0 },
    { type: "end_customer", label: "End-customer",    count: accountTypeCounts.get("end_customer") ?? 0 },
    { type: "prospect",     label: "Prospect",        count: accountTypeCounts.get("prospect")     ?? 0 },
  ].filter((x) => x.count > 0);

  const leadCounts = new Map<string, number>();
  allLeads.forEach((l) => leadCounts.set(l.status, (leadCounts.get(l.status) ?? 0) + 1));
  const leadFunnel = [
    { stage: "All leads", count: allLeads.length },
    { stage: "Engaged",   count: allLeads.filter((l) => l.status !== "new" && l.status !== "lost").length },
    { stage: "Quoted",    count: allLeads.filter((l) => l.status === "quoted" || l.status === "won").length },
    { stage: "Won",       count: leadCounts.get("won") ?? 0 },
  ];

  const assetKinds: Array<[string, string]> = [["motor","Motor"],["transformer","Transformer"],["pump","Pump"],["generator","Generator"],["panel","Panel"]];
  const assetsByKind = assetKinds
    .map(([kind, label]) => ({
      kind, label,
      count:       allAssets.filter((a) => a.kind === kind && !a.is_loaner).length,
      loanerCount: allAssets.filter((a) => a.kind === kind && a.is_loaner).length,
    }))
    .filter((x) => x.count + x.loanerCount > 0);

  const loaners = allAssets.filter((a) => a.is_loaner);
  const loanerStock = {
    total:     loaners.length,
    available: loaners.filter((a) => a.loaner_status === "available").length,
    onLoan:    loaners.filter((a) => a.loaner_status === "on_loan").length,
  };

  const qStatusCounts = new Map<string, { count: number; value: number }>();
  allQuotes.forEach((q) => {
    const s = qStatusCounts.get(q.status) ?? { count: 0, value: 0 };
    qStatusCounts.set(q.status, { count: s.count + 1, value: s.value + q.total });
  });
  // Tenants can rename/reconfigure quote statuses (Settings -> Statuses), so this
  // must walk the tenant's actual configured statuses, not a hardcoded default
  // list -- otherwise quotes sitting in a custom/renamed status silently vanish
  // from the pipeline breakdown.
  const quoteStatusDefs = tenant?.config?.quote_statuses ?? DEFAULT_QUOTE_STATUSES;
  const quotesByStatus = quoteStatusDefs
    .map((def) => ({ status: def.value, label: def.label, ...(qStatusCounts.get(def.value) ?? { count: 0, value: 0 }) }))
    .filter((x) => x.count > 0);

  const quoteOutcomeTotals = { open: 0, won: 0, lost: 0, dropped: 0 };
  const quoteOutcomeCounts = { open: 0, won: 0, lost: 0, dropped: 0 };
  allQuotes.forEach((q) => { quoteOutcomeTotals[q.outcome] += q.total; quoteOutcomeCounts[q.outcome] += 1; });

  // A quote is overdue when its validity date has passed with no decision --
  // nobody followed up before it expired.
  const todayISOForOverdue = new Date().toISOString().slice(0, 10);
  const quoteOverdueCount = allQuotes.filter(
    (q) => q.outcome === "open" && q.valid_until && q.valid_until < todayISOForOverdue
  ).length;

  // A quote is "case-linked" if some service case references it (the FK runs
  // case -> quote, not the other way around); everything else is standalone.
  const caseLinkedQuoteIds = new Set(allCases.map((c) => c.quote_id).filter((id): id is string => !!id));
  const quoteSource = allQuotes.reduce(
    (acc, q) => {
      const bucket = caseLinkedQuoteIds.has(q.id) ? acc.caseLinked : acc.standalone;
      bucket.count += 1;
      bucket.value += q.total;
      return acc;
    },
    { caseLinked: { count: 0, value: 0 }, standalone: { count: 0, value: 0 } }
  );

  let cumulative = 0;
  const quoteTrend = allQuotes.map((q) => {
    cumulative += q.total;
    const d = new Date(q.created_at);
    return { dateLabel: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), value: q.total, cumulative };
  });

  const caseStatusCounts = new Map<string, number>();
  allCases.forEach((c) => caseStatusCounts.set(c.status, (caseStatusCounts.get(c.status) ?? 0) + 1));
  const casesByStatus = Array.from(caseStatusCounts.entries())
    .map(([status, count]) => ({ status, label: CASE_STATUS_LABEL_MAP[status] ?? status, count }))
    .sort((a, b) => b.count - a.count);

  const woStatusCounts = new Map<string, number>();
  allWorkOrders.forEach((wo) => woStatusCounts.set(wo.status, (woStatusCounts.get(wo.status) ?? 0) + 1));
  const workOrdersByStatus = ["scheduled","in_progress","completed"]
    .map((status) => ({ status, label: status === "in_progress" ? "In Progress" : status.charAt(0).toUpperCase() + status.slice(1), count: woStatusCounts.get(status) ?? 0 }))
    .filter((x) => x.count > 0);

  const techStatusCounts = new Map<string, number>();
  allTechnicians.forEach((t) => techStatusCounts.set(t.status, (techStatusCounts.get(t.status) ?? 0) + 1));
  const techniciansByStatus = [
    { status: "active",   label: "Active",   count: techStatusCounts.get("active")   ?? 0 },
    { status: "on_leave", label: "On Leave", count: techStatusCounts.get("on_leave") ?? 0 },
    { status: "inactive", label: "Inactive", count: techStatusCounts.get("inactive") ?? 0 },
  ].filter((x) => x.count > 0);

  const invStatusCounts = new Map<string, { count: number; value: number }>();
  allInvoices.forEach((inv) => {
    const s = invStatusCounts.get(inv.status) ?? { count: 0, value: 0 };
    invStatusCounts.set(inv.status, { count: s.count + 1, value: s.value + inv.total });
  });
  const INV_STATUS_LABEL: Record<string, string> = {
    draft: "Draft", sent: "Sent", partial: "Partial", paid: "Paid", overdue: "Overdue", cancelled: "Cancelled",
  };
  const invoicesByStatus = ["draft","sent","partial","paid","overdue","cancelled"]
    .map((status) => ({ status, label: INV_STATUS_LABEL[status] ?? status, ...(invStatusCounts.get(status) ?? { count: 0, value: 0 }) }))
    .filter((x) => x.count > 0);

  // Real invoices only (excludes draft, which isn't billed yet, and cancelled, which never was).
  const billedInvoices = allInvoices.filter((inv) => inv.status !== "draft" && inv.status !== "cancelled");
  const invoiceTotals = billedInvoices.reduce(
    (acc, inv) => ({ invoiced: acc.invoiced + inv.total, paid: acc.paid + (inv.paid_amount ?? 0), outstanding: 0 }),
    { invoiced: 0, paid: 0, outstanding: 0 }
  );
  invoiceTotals.outstanding = Math.max(0, invoiceTotals.invoiced - invoiceTotals.paid);

  const acctRevenue = new Map<string, { name: string; value: number }>();
  billedInvoices.forEach((inv) => {
    const acctName = (Array.isArray(inv.accounts) ? inv.accounts[0]?.name : inv.accounts?.name) ?? "—";
    const cur = acctRevenue.get(inv.account_id) ?? { name: acctName, value: 0 };
    cur.value += inv.total;
    acctRevenue.set(inv.account_id, cur);
  });
  const topAccountsByRevenue = [...acctRevenue.entries()]
    .map(([accountId, v]) => ({ accountId, ...v }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const activeContracts = allContracts.filter((c) => c.status === "active");
  const contractStats = {
    activeCount: activeContracts.length,
    totalValue:  activeContracts.reduce((s, c) => s + (c.value ?? 0), 0),
  };

  // Client news searches billed-revenue accounts AND accounts with quoted
  // value (any status, including draft) -- a tenant with no invoices yet
  // (everything still in the quote pipeline) would otherwise have no accounts
  // to search news for at all.
  const acctQuoteValue = new Map<string, { name: string; value: number }>();
  allQuotes.forEach((q) => {
    const acctName = (Array.isArray(q.accounts) ? q.accounts[0]?.name : q.accounts?.name) ?? "—";
    const cur = acctQuoteValue.get(q.account_id) ?? { name: acctName, value: 0 };
    cur.value += q.total;
    acctQuoteValue.set(q.account_id, cur);
  });
  const topAccountsByQuoteValue = [...acctQuoteValue.entries()]
    .map(([accountId, v]) => ({ accountId, ...v }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const newsAccountNames = [...new Set([
    ...topAccountsByRevenue.map((a) => a.name),
    ...topAccountsByQuoteValue.map((a) => a.name),
  ])].filter((n) => n && n !== "—").slice(0, 8);

  // Topic feed only runs when the admin switched the block on -- it is an
  // outbound HTTP call, and a workspace that will never show the card should
  // not be making it every half hour.
  const extras = tenant?.config?.dashboard_extras;
  const newsTopics = extras?.business_news === true
    ? (extras.news_topics?.filter((t) => t.trim().length > 0) ?? []).slice(0, 4).length > 0
      ? extras.news_topics!.filter((t) => t.trim().length > 0).slice(0, 4)
      : DEFAULT_NEWS_TOPICS
    : [];

  // Both feeds are fetched together: each is independently cached for 30
  // minutes and degrades to [] on failure, so the slower of the two is the
  // only cost and neither can fail the dashboard.
  const [accountNews, businessNews] = await Promise.all([
    getAccountNews(tenantId, newsAccountNames),
    newsTopics.length > 0 ? getBusinessNews(tenantId, newsTopics) : Promise.resolve([]),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recentActivity = (activities ?? []).map((act: any) => ({
    text:        act.text as string,
    at:          act.at as string,
    pillar:      act.pillar as Activity["pillar"],
    accountName: (Array.isArray(act.accounts) ? act.accounts[0]?.name : act.accounts?.name) ?? act.account_id,
  }));

  let wfmAttendanceBySite: AnalyticsData["wfmAttendanceBySite"] = [];
  let wfmNightShiftCost: AnalyticsData["wfmNightShiftCost"] = { count: 0, amount: 0 };
  let wfmCorrectionsByStatus: AnalyticsData["wfmCorrectionsByStatus"] = [];
  let wfmLeaveRequestsByStatus: AnalyticsData["wfmLeaveRequestsByStatus"] = [];
  let wfmRecheckByStatus: AnalyticsData["wfmRecheckByStatus"] = [];
  let wfmHeadcountBySite: AnalyticsData["wfmHeadcountBySite"] = [];
  let wfmWorkforceComposition: AnalyticsData["wfmWorkforceComposition"] = { totalActive: 0, supervisors: 0, fullTime: 0, contractors: 0 };
  let wfmLeaveTakenByType: AnalyticsData["wfmLeaveTakenByType"] = [];
  let wfmProjectHours: AnalyticsData["wfmProjectHours"] = [];
  let wfmProjectBudget: AnalyticsData["wfmProjectBudget"] = [];
  let wfmProjectBilling: AnalyticsData["wfmProjectBilling"] = { invoicedAmount: 0, invoicedCount: 0, unbilledMinutes: 0, unbilledProjects: 0 };

  if (tenant?.features?.wfm) {
    const yearStart = `${new Date().getUTCFullYear()}-01-01`;

    // Analytics obeys the same reporting tree as every other WFM surface: a
    // site supervisor's charts cover their own site, a manager's cover their
    // whole subtree, a tenant admin's cover everything. Without this the
    // widgets silently re-exposed the tenant-wide numbers that the queues,
    // live board and summary now scope away.
    const wfmScope = await resolveWfmScope(await requireWfm());
    const scopedIds = wfmScope.unrestricted ? null : (wfmScope.employeeIds ?? []);
    const scopedSiteIds = wfmScope.unrestricted ? null : wfmScope.siteIds;

    // Status tiles need counts, not rows: one head-only count per status. Reading every row was a full scan per
    // dashboard open, and silently capped at 1000 rows, so a busy tenant's tiles under-counted.
    // "Leave out of attendance reports" (0294): those people are in none of these tiles. Fails open (nobody left out).
    const excluded = await reportExcludedIds(createAdminSupabase(), tenantId);
    const notExcluded = notInList(excluded);
    const statusCounts = async (table: string, statuses: string[]): Promise<Map<string, number>> =>
      new Map(await Promise.all(statuses.map(async (st): Promise<[string, number]> => {
        let q = supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", st);
        if (scopedIds) q = q.in("employee_id", scopedIds);
        if (notExcluded) q = q.not("employee_id", "in", notExcluded);
        const { count } = await q;
        return [st, count ?? 0];
      })));
    const CORR_LABELS = { pending: "Pending", approved: "Approved", rejected: "Rejected" };
    const RECHECK_LABELS = { pending: "Pending", responded: "Responded", resolved: "Resolved", dismissed: "Dismissed" };
    const [
      snapshot,
      correctionCounts,
      leaveReqCounts,
      recheckCounts,
      { data: activeEmployeeRows },
      { data: sites },
      { data: leaveRecordAll },
      { data: leaveTypes },
    ] = await Promise.all([
      getWfmLiveBoardSnapshot(tenantId, scopedIds),
      statusCounts("wfm_correction_requests", Object.keys(CORR_LABELS)),
      statusCounts("wfm_leave_requests", Object.keys(CORR_LABELS)),
      statusCounts("wfm_recheck_requests", Object.keys(RECHECK_LABELS)),
      scopedIds
        ? supabase.from("employees").select("id, site_id, wfm_role, employment_type").eq("tenant_id", tenantId).eq("status", "active").in("id", scopedIds)
        : supabase.from("employees").select("id, site_id, wfm_role, employment_type").eq("tenant_id", tenantId).eq("status", "active"),
      scopedSiteIds
        ? supabase.from("wfm_sites").select("id, name").eq("tenant_id", tenantId).in("id", scopedSiteIds)
        : supabase.from("wfm_sites").select("id, name").eq("tenant_id", tenantId),
      scopedIds
        ? supabase.from("wfm_leave_records").select("employee_id, date_from, date_to, half_day, leave_type_id").eq("tenant_id", tenantId).gte("date_from", yearStart).in("employee_id", scopedIds)
        : supabase.from("wfm_leave_records").select("employee_id, date_from, date_to, half_day, leave_type_id").eq("tenant_id", tenantId).gte("date_from", yearStart),
      supabase.from("wfm_leave_types").select("id, name").eq("tenant_id", tenantId),
    ]);

    const bySite = new Map<string, { onTime: number; late: number; absent: number }>();
    for (const r of snapshot.rows) {
      const key = r.home_site_name ?? "No site assigned";
      const bucket = bySite.get(key) ?? { onTime: 0, late: 0, absent: 0 };
      if (r.absent) bucket.absent += 1;
      else if (r.late) bucket.late += 1;
      else if (r.state !== "out" || r.punches > 0) bucket.onTime += 1;
      bySite.set(key, bucket);
    }
    wfmAttendanceBySite = [...bySite.entries()].map(([site, v]) => ({ site, ...v }));

    for (const r of snapshot.rows) {
      if (r.is_night_shift && r.punches > 0) {
        wfmNightShiftCost.count += 1;
        wfmNightShiftCost.amount += r.night_allowance_amount;
      }
    }

    const countByStatus = (counts: Map<string, number>, labels: Record<string, string>) =>
      Object.entries(labels).map(([status, label]) => ({ status, label, count: counts.get(status) ?? 0 }));
    wfmCorrectionsByStatus = countByStatus(correctionCounts, CORR_LABELS);
    wfmLeaveRequestsByStatus = countByStatus(leaveReqCounts, CORR_LABELS);
    wfmRecheckByStatus = countByStatus(recheckCounts, RECHECK_LABELS);

    const activeEmployees = (activeEmployeeRows ?? []).filter((e) => !excluded.has(e.id as string));
    const leaveRecordRows = (leaveRecordAll ?? []).filter((r) => !excluded.has(r.employee_id as string));
    const siteNameById = new Map((sites ?? []).map((s) => [s.id as string, s.name as string]));
    const headcountMap = new Map<string, number>();
    for (const e of activeEmployees ?? []) {
      const key = e.site_id ? (siteNameById.get(e.site_id as string) ?? "Unknown site") : "No site assigned";
      headcountMap.set(key, (headcountMap.get(key) ?? 0) + 1);
    }
    wfmHeadcountBySite = [...headcountMap.entries()].map(([site, count]) => ({ site, count })).sort((a, b) => b.count - a.count);

    wfmWorkforceComposition = {
      totalActive: (activeEmployees ?? []).length,
      supervisors: (activeEmployees ?? []).filter((e) => e.wfm_role === "supervisor").length,
      fullTime: (activeEmployees ?? []).filter((e) => e.employment_type === "full_time").length,
      contractors: (activeEmployees ?? []).filter((e) => e.employment_type === "contractor").length,
    };

    const leaveTypeNameById = new Map((leaveTypes ?? []).map((t) => [t.id as string, t.name as string]));
    const daysByType = new Map<string, number>();
    for (const r of leaveRecordRows ?? []) {
      const from = new Date(r.date_from as string);
      const to = new Date(r.date_to as string);
      const spanDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
      const days = r.half_day ? 0.5 : spanDays;
      const label = leaveTypeNameById.get(r.leave_type_id as string) ?? "Other";
      daysByType.set(label, (daysByType.get(label) ?? 0) + days);
    }
    wfmLeaveTakenByType = [...daysByType.entries()].map(([type, days]) => ({ type, days })).sort((a, b) => b.days - a.days);

    // Project costing: the same report the Projects screen and the v1 API
    // read, scoped to this viewer's people like everything above. A missing
    // table (migration pending) reads as empty, never as a crash.
    if (tenant.features.wfm_projects) {
      const admin = createAdminSupabase();
      const today = new Date().toISOString().slice(0, 10);
      const monthStart = `${today.slice(0, 7)}-01`;
      const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
      const [month, year, { data: budgeted }, { data: billedRows }] = await Promise.all([
        projectHoursReport(admin, tenantId, monthStart, today, { employeeIds: scopedIds }).catch(() => null),
        projectHoursReport(admin, tenantId, yearAgo, today, { employeeIds: scopedIds }).catch(() => null),
        admin.from("wfm_projects").select("id, name, ref, budget_hours, account_id, parent_id").eq("tenant_id", tenantId),
        admin.from("wfm_project_invoices").select("project_id, period_from, period_to, amount, created_at, invoices!inner(status)").eq("tenant_id", tenantId),
      ]);

      if (month) {
        wfmProjectHours = month.rows
          .filter((r) => r.key === UNASSIGNED || month.projects[r.key]?.depth === 0)
          .map((r) => ({
            id: r.key === UNASSIGNED ? null : r.key,
            name: r.key === UNASSIGNED ? "Unassigned" : month.projects[r.key].name,
            ref: r.key === UNASSIGNED ? null : month.projects[r.key].ref,
            minutes: r.total_minutes,
          }))
          .filter((r) => r.minutes > 0)
          .sort((a, b) => b.minutes - a.minutes);
      }

      // Budget burn is whole-of-project, so it reads the last 12 months (the
      // longest window the report serves) against each budgeted project.
      if (year) {
        wfmProjectBudget = (budgeted ?? [])
          .filter((p) => typeof p.budget_hours === "number" && p.budget_hours > 0)
          .map((p) => {
            const worked = year.rows.find((r) => r.key === p.id)?.total_minutes ?? 0;
            const budgetHours = Number(p.budget_hours);
            return { id: p.id as string, name: p.name as string, ref: (p.ref as string | null) ?? null, workedMinutes: worked, budgetHours, pct: Math.round((worked / 60 / budgetHours) * 100) };
          })
          .filter((p) => p.workedMinutes > 0)
          .sort((a, b) => b.pct - a.pct);
      }

      const live = (billedRows ?? []).filter((b) => {
        const inv = (Array.isArray(b.invoices) ? b.invoices[0] : b.invoices) as { status: string } | null;
        return inv?.status !== "cancelled";
      });
      const thisMonth = live.filter((b) => String(b.created_at) >= monthStart);
      const coveredThisMonth = new Set(
        live.filter((b) => (b.period_from as string) <= today && (b.period_to as string) >= monthStart).map((b) => b.project_id as string)
      );
      // Unbilled = account-linked top-level projects with hours this month
      // that no invoice period touches yet. The exact amount needs the rate
      // ladder per person, which is the billing preview's job -- here it is
      // the hours that are waiting.
      let unbilledMinutes = 0, unbilledProjects = 0;
      if (month) {
        for (const p of budgeted ?? []) {
          if (!p.account_id || p.parent_id) continue;
          const mins = month.rows.find((r) => r.key === p.id)?.total_minutes ?? 0;
          if (mins > 0 && !coveredThisMonth.has(p.id as string)) { unbilledMinutes += mins; unbilledProjects += 1; }
        }
      }
      wfmProjectBilling = {
        invoicedAmount: thisMonth.reduce((s, b) => s + (Number(b.amount) || 0), 0),
        invoicedCount: thisMonth.length,
        unbilledMinutes, unbilledProjects,
      };
    }
  }

  // Shared Inbox: counts only, and only for a workspace that owns it (a missing table reads as zero).
  const inbox = tenant?.features?.inbox ? await getInboxAnalytics(supabase, tenantId) : NO_INBOX_ANALYTICS;

  // The tender edition's dashboard blocks. Tenant-scoped inside getTenderDeskData (the id is the caller's own); a failure leaves the dashboard
  // standing and the tender blocks saying the data is not available.
  let tender: TenderDeskData | null = null;
  // Tenders live in the Pipeline module, so a tender workspace without Pipeline has none to show; the RFQ and Contract-project parts follow their own modules.
  if (opts.tender !== false && tenant?.features?.gcc_tender === true && tenant?.features?.pipeline === true) {
    const f = tenant.features;
    try { tender = await getTenderDeskData(tenantId, { modules: { rfq: f.rfq === true, contract_projects: f.contract_projects === true } }); } catch (e) { console.error("[analytics] tender data could not be read", e); }
  }

  // Project cost and profitability: only for a workspace that owns it, and only what this caller may see (checked inside the loader).
  const projectFinance = await projectFinanceForAnalytics({ tenantId, features: tenant?.features, config: tenant?.config, includeClosed: opts.closedProjects === true });

  // D365 insights: read from the read-back tables only, for a workspace that owns it and a person who may open Contract projects.
  const erpInsights = await erpInsightsForAnalytics({ tenantId, features: tenant?.features, isDemo: tenant?.is_demo === true });

  return {
    totals, accountsByType, leadFunnel, assetsByKind, loanerStock,
    quotesByStatus, standardQuotes, quoteTrend, quoteOutcomeTotals, quoteOutcomeCounts, quoteOverdueCount, quoteSource,
    casesByStatus, workOrdersByStatus,
    techniciansByStatus, invoicesByStatus, invoiceTotals, topAccountsByRevenue,
    contractStats, recentActivity, accountNews, businessNews,
    wfmAttendanceBySite, wfmNightShiftCost,
    wfmCorrectionsByStatus, wfmLeaveRequestsByStatus, wfmRecheckByStatus,
    wfmHeadcountBySite, wfmWorkforceComposition, wfmLeaveTakenByType,
    wfmProjectHours, wfmProjectBudget, wfmProjectBilling,
    inbox, tender, projectFinance, erpInsights,
  };
}

// ── Marketing campaigns ───────────────────────────────────────────────────────

export async function listMarketingCampaignsLive(): Promise<MarketingCampaign[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const admin = createAdminSupabase();
  // A journey step keeps a quiet campaign of its own (0169); it is not one anybody sent by hand, so the list leaves it out.
  // Before that migration the column does not exist and the plain query is the right one.
  const withoutJourneys = await admin.from("marketing_campaigns").select("*").eq("tenant_id", tenantId).is("journey_id", null).order("created_at", { ascending: false });
  if (!withoutJourneys.error) return (withoutJourneys.data ?? []) as MarketingCampaign[];
  const { data } = await admin.from("marketing_campaigns").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
  return (data ?? []) as MarketingCampaign[];
}

export async function getMarketingCampaignLive(id: string) {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const supabase = createAdminSupabase();

  const { data: campaign } = await supabase
    .from("marketing_campaigns")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!campaign) return null;

  const { data: recipients } = await supabase
    .from("marketing_campaign_recipients")
    .select("*, accounts(name)")
    .eq("campaign_id", id)
    .eq("tenant_id", tenantId)
    .order("sent_at", { ascending: false });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mappedRecipients = (recipients ?? []).map((r: any) => ({
    ...r,
    account_name: (Array.isArray(r.accounts) ? r.accounts[0]?.name : r.accounts?.name) ?? null,
  }));

  return {
    campaign: campaign as MarketingCampaign,
    recipients: mappedRecipients as (MarketingCampaignRecipient & { account_name: string | null })[],
  };
}

export type MarketingTargetRule = {
  account_types: string[];
  include_account_ids: string[];
  exclude_account_ids: string[];
  manual_emails: string[];
  /** Rule-based segmentation conditions from the Segmentation builder. When
   * non-empty, these supersede account_types (include/exclude/manual_emails
   * still apply as manual overrides) -- empty keeps the original
   * checkbox-only behaviour for every campaign/group saved before this. */
  filters?: SegmentFilter[];
  match?: "all" | "any";
};

export type MarketingRecipientCandidate = {
  account_id: string | null;
  account_name: string;
  email: string | null;
  marketing_opt_out: boolean;
  manual_email: string | null;
};

/** Resolves which accounts a targeting rule currently matches -- shared by
 * the compose-time "-> N recipients" preview and the actual send, so what
 * a rep previews is exactly who gets emailed. Opt-out is reflected in each
 * candidate's `marketing_opt_out` flag rather than filtered out here, so
 * callers can show the true "N will receive, M are opted out" breakdown.
 * Manually-typed emails (not tied to any account) are appended as their own
 * candidates -- deduped against emails already matched via an account, so
 * typing an address that's also a known account contact doesn't double-send. */
export async function resolveMarketingRecipientsLive(
  tenantId: string,
  rule: MarketingTargetRule
): Promise<MarketingRecipientCandidate[]> {
  const supabase = createAdminSupabase();
  const { data } = await supabase
    .from("accounts")
    .select("id, name, type, email, email2, marketing_opt_out, city, state, country, industry, employee_count, annual_revenue, created_at")
    .eq("tenant_id", tenantId);

  const accounts = (data ?? []) as Pick<Account, "id" | "name" | "type" | "email" | "email2" | "marketing_opt_out" | "city" | "state" | "country" | "industry" | "employee_count" | "annual_revenue" | "created_at">[];
  const excludeSet = new Set(rule.exclude_account_ids);
  const includeSet = new Set(rule.include_account_ids);
  const typeSet = new Set(rule.account_types as AccountType[]);
  const filters = rule.filters ?? [];
  const match = rule.match ?? "all";
  // Buying signals fields are read from the stored score, only when a filter uses one.
  const signalValues = filters.some((f) => getSegmentField(f.field)?.audience) ? await loadAudienceValues(tenantId) : undefined;

  // Lead score / stage exist only for a workspace running lead scoring, and
  // are loaded only when a rule actually uses them.
  let leadSignals: Map<string, LeadSignals> | null = null;
  if (filtersUseLeadSignals(filters)) {
    const { data: tf } = await supabase.from("tenants").select("features").eq("id", tenantId).maybeSingle();
    if (marketingScoringOn(tf?.features as Partial<TenantFeatures> | undefined)) leadSignals = await loadLeadSignals(supabase, tenantId);
  }

  // ABM rules ("is in program X", "progress is Engaged") need the account's ABM signals; they are loaded
  // in bulk, and only when a rule actually uses one, so every other audience is unchanged.
  const abmSignals = filters.some((f) => ABM_SEGMENT_KEYS.includes(f.field))
    ? await computeAbmSignalsBulk(tenantId, accounts.map((a) => a.id))
    : null;

  // Coverage-driven fields (active AMC, bought product) aren't account
  // columns; compute them once, only when a filter actually uses one.
  const signals = filtersNeedSignals(filters) ? await loadAccountSignals(tenantId) : null;

  const accountCandidates: MarketingRecipientCandidate[] = accounts
    .filter((a) => {
      if (excludeSet.has(a.id)) return false;
      if (includeSet.has(a.id)) return true;
      if (filters.length > 0) {
        // The signals module is off or its tables are pending: a signals condition cannot match.
        if (signalValues === null) return false;
        const record = {
          ...(a as unknown as Record<string, unknown>),
          ...(leadSignals ? leadSignals.get(a.id) : undefined),
          ...(signalValues ? (signalValues.get(a.id) ?? QUIET_VALUES) : undefined),
          ...(abmSignals ? (abmSignals.get(a.id) ?? {}) : undefined),
          ...(signals ? (signals.get(a.id) ?? EMPTY_ACCOUNT_SIGNALS) : undefined),
        };
        return matchesAllFilters(record, filters, match);
      }
      return typeSet.has(a.type);
    })
    .map((a) => ({
      account_id: a.id,
      account_name: a.name,
      email: decrypt(a.email) || decrypt(a.email2),
      marketing_opt_out: a.marketing_opt_out,
      manual_email: null,
    }));

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const accountEmails = new Set(accountCandidates.map((c) => c.email?.toLowerCase()).filter(Boolean));
  const seenManual = new Set<string>();
  const manualCandidates: MarketingRecipientCandidate[] = (rule.manual_emails ?? [])
    .map((e) => e.trim().toLowerCase())
    .filter((e) => EMAIL_RE.test(e) && !accountEmails.has(e) && !seenManual.has(e) && seenManual.add(e))
    .map((email) => ({ account_id: null, account_name: email, email, marketing_opt_out: false, manual_email: email }));

  return [...accountCandidates, ...manualCandidates];
}

export async function listMarketingTargetGroupsLive(): Promise<MarketingTargetGroup[]> {
  const tenantId = await currentTenantId();
  if (!tenantId) return [];
  const { data } = await createAdminSupabase()
    .from("marketing_target_groups")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  return (data ?? []) as MarketingTargetGroup[];
}

export async function getMarketingTargetGroupLive(id: string): Promise<MarketingTargetGroup | null> {
  const tenantId = await currentTenantId();
  if (!tenantId) return null;
  const { data } = await createAdminSupabase()
    .from("marketing_target_groups")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return (data as MarketingTargetGroup) ?? null;
}

export async function setAccountMarketingOptOutLive(accountId: string): Promise<boolean> {
  const { error } = await createAdminSupabase()
    .from("accounts")
    .update({ marketing_opt_out: true })
    .eq("id", accountId);
  return !error;
}

/** No session involved -- reached via a signed unsubscribe link, same
 * capability-URL model as getQuoteByPublicTokenLive. Only exposes the two
 * display strings the confirmation page needs, nothing else. */
export async function getUnsubscribeAccountInfoLive(accountId: string): Promise<{ accountName: string; tenantName: string } | null> {
  const supabase = createAdminSupabase();
  const { data: account } = await supabase.from("accounts").select("name, tenant_id").eq("id", accountId).maybeSingle();
  if (!account) return null;
  const { data: tenant } = await supabase.from("tenants").select("name").eq("id", account.tenant_id).maybeSingle();
  return { accountName: account.name as string, tenantName: (tenant?.name as string) ?? "this company" };
}

// ── Global search ─────────────────────────────────────────────────────────────

type SearchSpec = {
  type: SearchObjectType;
  table: string;
  columns: string;
  textCols: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  toResult: (row: any, cur: CurrencyDef) => Omit<SearchResult, "type">;
  /** Mirrors SearchObjectDef.featureKeys (lib/globalSearch.ts) -- when set,
   * this object's table isn't queried at all for a tenant without at least
   * one of these features enabled, not just hidden from the UI. */
  featureKeys?: string[];
};

const SEARCH_SPECS: SearchSpec[] = [
  {
    type: "account", table: "accounts", columns: "id, ref, name, city, type",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.city, r.type].filter(Boolean).join(" · ") || "Account", href: ROUTES.account(r.id), matched: "name" }),
  },
  {
    type: "contact", table: "contacts", columns: "id, ref, name, role",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: r.role || "Contact", href: ROUTES.contact(r.id), matched: "name" }),
  },
  {
    type: "case", table: "service_cases", columns: "id, ref, equipment_label, status",
    textCols: ["ref", "equipment_label"],
    toResult: (r) => ({ id: r.id, title: r.ref, subtitle: r.equipment_label || r.status, href: ROUTES.case(r.id), matched: "ref" }),
  },
  {
    type: "quote", table: "quotes", columns: "id, ref, ref_no, po_number, name, total",
    textCols: ["ref", "ref_no", "po_number", "name"],
    toResult: (r, cur) => ({ id: r.id, title: r.ref, subtitle: r.name || (r.po_number ? `PO ${r.po_number}` : formatMoney(Number(r.total ?? 0), cur)), href: ROUTES.quotation(r.id), matched: "ref" }),
  },
  {
    type: "standard_quote", table: "standard_quotes", columns: "id, ref, status, total",
    textCols: ["ref"],
    toResult: (r, cur) => ({ id: r.id, title: r.ref, subtitle: `${formatMoney(Number(r.total ?? 0), cur)} · ${r.status}`, href: ROUTES.standardQuote(r.id), matched: "ref" }),
    featureKeys: ["standard_quotes"],
  },
  {
    type: "sales_order", table: "sales_orders", columns: "id, ref, status, total, customer_po",
    textCols: ["ref", "customer_po"],
    toResult: (r, cur) => ({ id: r.id, title: r.ref, subtitle: `${formatMoney(Number(r.total ?? 0), cur)} · ${r.status}${r.customer_po ? ` · PO ${r.customer_po}` : ""}`, href: ROUTES.salesOrder(r.id), matched: "ref" }),
    featureKeys: ["sales_orders"],
  },
  {
    type: "work_order", table: "work_orders", columns: "id, ref, description, status",
    textCols: ["ref", "description"],
    toResult: (r) => ({ id: r.id, title: r.ref, subtitle: r.description || r.status, href: ROUTES.workOrder(r.id), matched: "ref" }),
  },
  {
    type: "invoice", table: "invoices", columns: "id, ref, status, total",
    textCols: ["ref"],
    toResult: (r, cur) => ({ id: r.id, title: r.ref, subtitle: `${formatMoney(Number(r.total ?? 0), cur)} · ${r.status}`, href: ROUTES.invoice(r.id), matched: "ref" }),
    featureKeys: ["invoices"],
  },
  {
    type: "purchase_order", table: "purchase_orders", columns: "id, ref, status, total",
    textCols: ["ref"],
    toResult: (r, cur) => ({ id: r.id, title: r.ref, subtitle: `${formatMoney(Number(r.total ?? 0), cur)} · ${r.status}`, href: ROUTES.purchaseOrder(r.id), matched: "ref" }),
    featureKeys: ["purchasing"],
  },
  {
    type: "asset", table: "assets", columns: "id, ref, name, serial, make, model",
    textCols: ["name", "serial", "make", "model", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.make, r.model, r.serial ? `SN ${r.serial}` : null].filter(Boolean).join(" · ") || "Asset", href: ROUTES.asset(r.id), matched: "name/serial" }),
  },
  {
    type: "inventory_item", table: "inventory_items", columns: "id, ref, name, sku, category",
    textCols: ["name", "sku", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.sku, r.category].filter(Boolean).join(" · ") || "Inventory item", href: ROUTES.inventoryItem(r.id), matched: "name/sku" }),
    featureKeys: ["purchasing"],
  },
  {
    type: "supplier", table: "suppliers", columns: "id, ref, name, city, type",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.city, r.type].filter(Boolean).join(" · ") || "Supplier", href: ROUTES.supplier(r.id), matched: "name" }),
  },
  {
    type: "product", table: "products", columns: "id, ref, name, sku, category, sub_category",
    textCols: ["name", "ref", "sku", "category", "sub_category"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.sku, r.category, r.sub_category].filter(Boolean).join(" · ") || "Product", href: ROUTES.product(r.id), matched: "name" }),
    featureKeys: ["products"],
  },
  {
    type: "opportunity", table: "opportunities", columns: "id, ref, title, stage, outcome, amount",
    textCols: ["title", "ref"],
    toResult: (r) => ({ id: r.id, title: r.title, subtitle: [r.ref, r.stage, r.outcome].filter(Boolean).join(" · ") || "Deal", href: ROUTES.pipelineDetail(r.id), matched: "title" }),
    featureKeys: ["pipeline"],
  },
  {
    // Header only: the budget (costs, margin) is internal and never part of a search result.
    type: "contract_project", table: "contract_projects", columns: "id, ref, name, status",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.ref, r.status].filter(Boolean).join(" · ") || "Contract project", href: ROUTES.contractProject(r.id), matched: "name" }),
    featureKeys: ["contract_projects"],
  },
  {
    type: "quality_check", table: "quality_checks", columns: "id, ref, template_name, project_label, status",
    textCols: ["ref", "template_name", "project_label"],
    toResult: (r) => ({ id: r.id, title: r.ref || r.template_name, subtitle: [r.template_name, r.project_label].filter(Boolean).join(" · ") || "Quality check", href: ROUTES.qualityCheck(r.id), matched: "ref" }),
    featureKeys: ["quality"],
  },
  {
    type: "quality_ncr", table: "quality_ncrs", columns: "id, ref, title, status",
    textCols: ["ref", "title"],
    toResult: (r) => ({ id: r.id, title: r.title, subtitle: [r.ref, r.status].filter(Boolean).join(" · ") || "NCR", href: ROUTES.qualityNcr(r.id), matched: "title" }),
    featureKeys: ["quality"],
  },
  {
    // The header only (number, title, reference): a file, its path and a revision's state are never part of a search result.
    type: "drawing", table: "drawings", columns: "id, ref, drawing_no, title, external_no",
    textCols: ["drawing_no", "title", "ref", "external_no"],
    toResult: (r) => ({ id: r.id, title: r.drawing_no, subtitle: r.title || r.ref || "Drawing", href: ROUTES.drawing(r.id), matched: "drawing_no" }),
    featureKeys: ["drawing_register"],
  },
  {
    // Name, ref and status only: the budget, the quotes and the committed cost are internal and never part of a search result. Opens the project's Buy-out tab.
    type: "buyout_package", table: "project_buyout_packages", columns: "id, ref, name, status, project_id",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.ref, r.status].filter(Boolean).join(" · ") || "Buy-out package", href: `${ROUTES.contractProject(r.project_id)}?tab=buyout`, matched: "name" }),
    featureKeys: ["contract_projects"],
  },
  {
    // The element code and type only (0253): never a cost or a quantity. The same element sits on every revision of the budget, so the id is the pair project and code
    // and a code found twice shows once (see the dedupe below). Opens the project's WBS tab, where the Buildings view lists it.
    type: "project_element", table: "project_budget_lines", columns: "id, element_code, element_type, project_id, description",
    textCols: ["element_code", "element_type"],
    toResult: (r) => ({ id: `${r.project_id}:${r.element_code}`, title: r.element_code, subtitle: [r.element_type, r.description].filter(Boolean).join(" · ") || "Element", href: `${ROUTES.contractProject(r.project_id)}?tab=wbs`, matched: "element code" }),
    featureKeys: ["contract_buildings"],
  },
  {
    // Number, delivery note and outcome only: no quantity, photo or person.
    type: "site_receipt", table: "site_receipts", columns: "id, ref, delivery_note_ref, outcome, status",
    textCols: ["ref", "delivery_note_ref"],
    toResult: (r) => ({ id: r.id, title: r.ref ?? "Site receipt", subtitle: [r.delivery_note_ref, r.outcome, r.status === "cancelled" ? "cancelled" : null].filter(Boolean).join(" · ") || "Site receipt", href: ROUTES.siteReceipt(r.id), matched: "ref" }),
    featureKeys: ["site_receipts"],
  },
  {
    type: "rfq", table: "rfqs", columns: "id, ref, title, status, origin_label",
    textCols: ["title", "ref", "origin_label"],
    toResult: (r) => ({ id: r.id, title: r.title, subtitle: [r.ref, r.origin_label, r.status].filter(Boolean).join(" · ") || "RFQ", href: ROUTES.rfq(r.id), matched: "title" }),
    featureKeys: ["rfq"],
  },
  // ABM programs only: companies and buying-group people are reached through their program and account.
  {
    type: "abm_program", table: "abm_programs", columns: "id, ref, name, status, goal",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.ref, r.status, r.goal].filter(Boolean).join(" · ") || "ABM program", href: ROUTES.marketingAbmProgram(r.id), matched: "name" }),
    featureKeys: ["abm"],
  },
  {
    type: "estimate", table: "estimates", columns: "id, ref, name, status",
    textCols: ["name", "ref"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.ref, r.status].filter(Boolean).join(" · ") || "Estimate", href: ROUTES.estimate(r.id), matched: "name" }),
    featureKeys: ["estimator"],
  },
  {
    type: "project", table: "wfm_projects", columns: "id, ref, name, code, status",
    textCols: ["name", "ref", "code"],
    toResult: (r) => ({ id: r.id, title: r.name, subtitle: [r.ref, r.code, r.status].filter(Boolean).join(" · ") || "Project", href: ROUTES.wfmProject(r.id), matched: "name" }),
    featureKeys: ["wfm_projects"],
  },
  {
    // Leads have no detail page (list-only), so every lead result points at
    // the Leads list rather than a record it doesn't have.
    type: "lead", table: "leads", columns: "id, title, status",
    textCols: ["title"],
    toResult: (r) => ({ id: r.id, title: r.title, subtitle: r.status, href: ROUTES.leads, matched: "title" }),
    featureKeys: ["leads"],
  },
  {
    // Workforce. The default href is the supervisor Employee Hub; for a
    // caller without supervisor-level WFM access globalSearchLive rewrites
    // it to the master-data Employees list (see access.employeeHub below).
    type: "employee", table: "employees", columns: "id, first_name, last_name, employee_code, department, designation, status",
    textCols: ["first_name", "last_name", "employee_code", "department", "designation"],
    toResult: (r) => ({
      id: r.id,
      title: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.employee_code || "Employee",
      // Leads with the employee code so two same-named people (or an
      // accidental duplicate record) are tellable apart in search results.
      subtitle: [r.employee_code, r.designation, r.department, r.status === "inactive" ? "Obsolete" : null].filter(Boolean).join(" · ") || "Employee",
      href: ROUTES.wfmEmployee(r.id),
      matched: "name",
    }),
    featureKeys: ["business_roles", "wfm"],
  },
];

/** Strips characters with special meaning in PostgREST's `.or()` filter DSL
 * (comma separates conditions, parens nest groups) so a search term
 * containing them can't accidentally break out of the intended per-column
 * ILIKE clause. */
function sanitizeSearchTerm(q: string): string {
  return q.replace(/[,()]/g, " ").replace(/\s+/g, " ").trim();
}

/** Global "search everything" -- fuzzy (case-insensitive substring) match
 * across every major object's name/ref/title fields, optionally scoped to
 * one object type. Runs one tenant-scoped query per object type in
 * parallel, same shape as every other read in this file.
 *
 * An object whose feature flag is off for this tenant (e.g. "purchasing"
 * for Purchase Orders/Inventory) is skipped entirely -- its table is never
 * queried, not just hidden from the results UI, so a tenant only ever sees
 * (and this function only ever looks at) the objects actually part of its
 * plan/config.
 *
 * Phone/email are excluded from the main pass (they're encrypted at rest --
 * see lib/encryption.ts -- so no database-side ILIKE match is possible on
 * them) and instead get a separate decrypt-then-filter fallback pass over
 * this tenant's accounts/contacts, same trade-off already accepted by
 * resolveMarketingRecipientsLive's account-preview fetch. */
export async function globalSearchLive(
  tenantId: string,
  query: string,
  objectType?: SearchObjectType,
  limit = 8,
  access?: {
    /** Object types the caller's Business Role grants allow -- "all" when
     * unrestricted. Anything outside this list is never queried, so scoped
     * search can't leak an object the caller's pages would deny. */
    types: "all" | SearchObjectType[];
    /** True when the caller can open the supervisor Employee Hub -- false
     * rewrites employee results to the master-data Employees list. */
    employeeHub: boolean;
    /** Inbox channels the caller is on the team of. Mail is searched only in these; absent means the Inbox is not searched. */
    inboxChannels?: () => Promise<string[]>;
  }
): Promise<SearchResult[]> {
  const term = sanitizeSearchTerm(query);
  if (term.length < 2) return [];

  const supabase = createAdminSupabase();
  const { data: tenantRow } = await supabase.from("tenants").select("features, config").eq("id", tenantId).maybeSingle();
  const features = (tenantRow?.features ?? {}) as Record<string, boolean>;
  const cur = resolveCurrency(tenantRow?.config as TenantConfig | null | undefined);

  const allowedTypes = access?.types ?? "all";
  const typeAllowed = (t: SearchObjectType) => allowedTypes === "all" || allowedTypes.includes(t);
  const enabledSpecs = SEARCH_SPECS
    .filter((s) => !s.featureKeys || s.featureKeys.some((k) => features[k] === true))
    .filter((s) => typeAllowed(s.type));
  const specs = objectType ? enabledSpecs.filter((s) => s.type === objectType) : enabledSpecs;
  const perTypeLimit = objectType ? Math.max(limit, 20) : Math.min(limit, 6);

  const byType = await Promise.all(
    specs.map(async (spec): Promise<SearchResult[]> => {
      const orFilter = spec.textCols.map((col) => `${col}.ilike.%${term}%`).join(",");
      // created_at is appended generically (no spec selects it itself) so the
      // palette can sort an expanded category newest-first.
      const { data } = await supabase
        .from(spec.table)
        .select(`${spec.columns}, created_at`)
        .eq("tenant_id", tenantId)
        .or(orFilter)
        .limit(perTypeLimit);
      return (data ?? []).map((r) => ({ type: spec.type, ...spec.toResult(r, cur), created_at: (r as { created_at?: string }).created_at ?? null }));
    })
  );
  // An element code is on every revision of a budget: it is listed once per project.
  const results = byType.flat().filter((r, i, all) => r.type !== "project_element" || all.findIndex((x) => x.type === r.type && x.id === r.id) === i);

  if (!objectType || objectType === "account" || objectType === "contact") {
    const seen = new Set(results.filter((r) => r.type === "account" || r.type === "contact").map((r) => `${r.type}:${r.id}`));
    const lowerTerm = term.toLowerCase();

    if ((!objectType || objectType === "account") && typeAllowed("account")) {
      const { data: accountRows } = await supabase
        .from("accounts")
        .select("id, name, city, type, phone, phone2, email, email2, created_at")
        .eq("tenant_id", tenantId);
      for (const row of (accountRows ?? []) as unknown as Account[]) {
        if (seen.has(`account:${row.id}`)) continue;
        const a = decryptAccount(row);
        const hit = [a.phone, a.phone2, a.email, a.email2].some((v) => v?.toLowerCase().includes(lowerTerm));
        if (hit) {
          results.push({ type: "account", id: a.id, title: a.name, subtitle: [a.city, a.type].filter(Boolean).join(" · ") || "Account", href: ROUTES.account(a.id), matched: "phone/email", created_at: (row as { created_at?: string }).created_at ?? null });
          seen.add(`account:${a.id}`);
        }
      }
    }

    if ((!objectType || objectType === "contact") && typeAllowed("contact")) {
      const { data: contactRows } = await supabase
        .from("contacts")
        .select("id, name, role, phone, phone2, phone3, email, email2, created_at")
        .eq("tenant_id", tenantId);
      for (const row of (contactRows ?? []) as unknown as Contact[]) {
        if (seen.has(`contact:${row.id}`)) continue;
        const ct = decryptContact(row);
        const hit = [ct.phone, ct.phone2, ct.phone3, ct.email, ct.email2].some((v) => v?.toLowerCase().includes(lowerTerm));
        if (hit) {
          results.push({ type: "contact", id: ct.id, title: ct.name, subtitle: ct.role || "Contact", href: ROUTES.contact(ct.id), matched: "phone/email", created_at: (row as { created_at?: string }).created_at ?? null });
          seen.add(`contact:${ct.id}`);
        }
      }
    }
  }

  // A product is also found by its preferred supplier's name (0132). Both
  // queries are tenant-scoped; with the column missing the second one errors
  // and its null data adds nothing, so a pending migration is harmless.
  if ((!objectType || objectType === "product") && typeAllowed("product") && features.products === true) {
    const { data: supplierHits } = await supabase
      .from("suppliers").select("id, name").eq("tenant_id", tenantId).ilike("name", `%${term}%`).limit(20);
    if (supplierHits && supplierHits.length > 0) {
      const supplierName = new Map(supplierHits.map((x) => [x.id as string, x.name as string]));
      const seenProducts = new Set(results.filter((r) => r.type === "product").map((r) => r.id));
      const { data: suppliedRows } = await supabase
        .from("products").select("id, name, sku, supplier_id, created_at")
        .eq("tenant_id", tenantId).in("supplier_id", [...supplierName.keys()]).limit(perTypeLimit);
      for (const row of suppliedRows ?? []) {
        if (seenProducts.has(row.id)) continue;
        seenProducts.add(row.id);
        results.push({
          type: "product", id: row.id, title: row.name,
          subtitle: [row.sku, `Supplier: ${supplierName.get(row.supplier_id as string) ?? ""}`].filter(Boolean).join(" · "),
          href: ROUTES.product(row.id), matched: "supplier", created_at: (row as { created_at?: string }).created_at ?? null,
        });
      }
    }
  }

  // Customer mail: sender and subject, in the channels the caller may open (a spec with only a tenant filter would
  // show a team channel's subjects to everyone). Never the body, which is encrypted.
  if ((!objectType || objectType === "inbox_email") && typeAllowed("inbox_email") && features.inbox === true && access?.inboxChannels) {
    const channelIds = await access.inboxChannels();
    results.push(...(await searchInboxMail(supabase, tenantId, channelIds, term, perTypeLimit)));
  }

  // Non-supervisors can't open the Employee Hub (requireWfmSupervisorPage
  // would bounce them) -- send them to the master-data Employees list their
  // "employees" grant does unlock.
  const finalResults = access && !access.employeeHub
    ? results.map((r) => (r.type === "employee" ? { ...r, href: ROUTES.employees } : r))
    : results;

  return objectType ? finalResults.slice(0, limit) : finalResults;
}
