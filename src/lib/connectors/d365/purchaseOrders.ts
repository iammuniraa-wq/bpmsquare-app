import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateNextPoRef } from "@/lib/poRef";
import { diffForLog, logChange } from "@/lib/changeLog";
import { fetchPublic } from "@/lib/net/safeHost";
import { isSchemaPending } from "@/lib/marketing/pending";
import { D365Error, type D365Client } from "./odata";
import { accountLookupKeys, odataString, scopedExternalId } from "./mapping";
import { CONNECTOR_ID, clientFor, fetchLinks, foCompanyQuery, loadD365 } from "./server";
import {
  PO_HEADER_OPTIONAL, PO_HEADER_REQUIRED, PO_HEADER_SET, PO_LINE_OPTIONAL, PO_LINE_REQUIRED, PO_LINE_SET, TERM_SETS,
  mapPoHeader, termDescription, mapPoLines, poTotal, type MappedHeader, type MappedLine,
} from "./purchaseOrderMap";

// Purchase orders are made in Finance & Operations; BPMSquare holds a read-only copy so they can be printed and sent.
// Every query here names the tenant (service-role client). An order typed in BPMSquare is never overwritten.

export const PO_WINDOW_DAYS = 60;
const MAX_ORDERS = 200;
const ORDERS_PER_LINE_REQUEST = 20;
const MAX_LINE_ROWS = 5000;
const ENTITY = "purchase_orders";

export type PoReadResult = {
  added: number; updated: number; skipped: number; issues: string[]; ids: string[];
  /** Set when nothing could be read at all. */
  error: string | null;
  notConnected?: boolean;
};

export type PoReadOpts = {
  number?: string;
  userId?: string | null;
  deadline?: number;
  hardDeadline?: number;
  /** Tests: a client in place of the real one. */
  client?: Pick<D365Client, "list">;
};

type Row = Record<string, unknown>;
type ListQuery = Omit<NonNullable<Parameters<D365Client["list"]>[1]>, "select">;

/** Every row, asking for named columns; a column this environment refuses is dropped, and failing that all columns are read. */
async function readRows(client: Pick<D365Client, "list">, set: string, required: string[], optional: string[], query: ListQuery): Promise<Row[]> {
  let extra = optional;
  let select: string[] | undefined = [...required, ...extra, "dataAreaId"];
  for (;;) {
    try {
      const out: Row[] = [];
      for await (const r of client.list(set, { ...query, select })) out.push(r);
      return out;
    } catch (e) {
      if (!(e instanceof D365Error) || e.status !== 400 || !select) throw e;
      const refused = extra.find((f) => e.message.includes(`'${f}'`) || new RegExp(`\\b${f}\\b`).test(e.message));
      if (refused) {
        extra = extra.filter((f) => f !== refused);
        select = [...required, ...extra, "dataAreaId"];
      } else {
        select = undefined;
      }
    }
  }
}

async function readHeaders(client: Pick<D365Client, "list">, company: ReturnType<typeof foCompanyQuery>, number: string | undefined, now: number): Promise<Row[]> {
  const base = { extraQuery: company.extraQuery, orderby: "PurchaseOrderNumber desc" };
  const withCompany = (f: string) => [`(${f})`, company.filter ? `(${company.filter})` : null].filter(Boolean).join(" and ");
  if (number) {
    return readRows(client, PO_HEADER_SET, PO_HEADER_REQUIRED, PO_HEADER_OPTIONAL, { ...base, filter: withCompany(`PurchaseOrderNumber eq ${odataString(number)}`), maxRows: 5 });
  }
  const since = `${new Date(now - PO_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`;
  const windows = [`AccountingDate ge ${since} or RequestedDeliveryDate ge ${since}`, `AccountingDate ge ${since}`, `RequestedDeliveryDate ge ${since}`];
  for (let i = 0; ; i++) {
    try {
      return await readRows(client, PO_HEADER_SET, PO_HEADER_REQUIRED, PO_HEADER_OPTIONAL, { ...base, filter: withCompany(windows[i]), maxRows: MAX_ORDERS });
    } catch (e) {
      if (!(e instanceof D365Error) || e.status !== 400 || i === windows.length - 1) throw e;
    }
  }
}

/**
 * The printed text of each terms code the orders use (F&O stores "45D"; the order prints "Net 45 Days"). Terms tables are small, so each is read
 * whole, once per run. An environment that has none of the entity sets keeps the codes.
 */
async function termTexts(client: Pick<D365Client, "list">, company: ReturnType<typeof foCompanyQuery>, kind: keyof typeof TERM_SETS, codes: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (codes.length === 0) return out;
  for (const set of TERM_SETS[kind]) {
    for (const filter of [company.filter || undefined, undefined]) {
      try {
        const rows: Row[] = [];
        for await (const r of client.list(set, { extraQuery: company.extraQuery, filter, maxRows: 500 })) rows.push(r);
        for (const code of codes) {
          const text = termDescription(rows, code);
          if (text) out.set(code, text);
        }
        return out;
      } catch (e) {
        if (!(e instanceof D365Error) || !filter) break;
      }
    }
  }
  return out;
}

/** True once the columns of migration 0290 are there. */
async function columnsReady(admin: SupabaseClient, tenantId: string): Promise<boolean> {
  const { error } = await admin.from("purchase_orders").select("erp_id").eq("tenant_id", tenantId).limit(1);
  return !isSchemaPending(error);
}

export async function readPurchaseOrders(admin: SupabaseClient, tenantId: string, opts: PoReadOpts = {}): Promise<PoReadResult> {
  const result: PoReadResult = { added: 0, updated: 0, skipped: 0, issues: [], ids: [], error: null };
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || loaded.cfg.product !== "fo") return { ...result, notConnected: true, error: "Dynamics 365 Finance & Operations isn't connected." };
  if (!(await columnsReady(admin, tenantId))) return { ...result, error: "A database update is needed before purchase orders can be read from Dynamics 365." };
  const { cfg, creds } = loaded;
  const note = (line: string) => { if (result.issues.length < 25) result.issues.push(line); };

  try {
    const client = opts.client ?? await clientFor(admin, tenantId, cfg, creds, opts.hardDeadline, (u, init) => fetchPublic(u, init));
    const company = foCompanyQuery(cfg);
    const headers = (await readHeaders(client, company, opts.number, Date.now()))
      .map(mapPoHeader).filter((h): h is MappedHeader => h !== null);
    if (!opts.number && headers.length >= MAX_ORDERS) note(`Only ${MAX_ORDERS} orders are read at once; get an older one by its number.`);
    if (opts.number && headers.length === 0) return { ...result, error: `Purchase order ${opts.number} was not found in Dynamics 365.` };
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    const [deliveryText, paymentText] = await Promise.all([
      termTexts(client, company, "delivery", uniq(headers.map((h) => h.values.delivery_terms))),
      termTexts(client, company, "payment", uniq(headers.map((h) => h.values.payment_terms))),
    ]);
    for (const h of headers) {
      if (h.values.delivery_terms) h.values.delivery_terms = deliveryText.get(h.values.delivery_terms) ?? h.values.delivery_terms;
      if (h.values.payment_terms) h.values.payment_terms = paymentText.get(h.values.payment_terms) ?? h.values.payment_terms;
    }

    const vendorLinks = await fetchLinks<{ external_id: string; object_id: string }>(admin, tenantId, "vendors", "external_id, object_id");
    const supplierOf = new Map(vendorLinks.map((l) => [l.external_id.toLowerCase(), l.object_id]));
    const { data: supplierRows, error: supplierError } = await admin.from("suppliers").select("id").eq("tenant_id", tenantId)
      .in("id", headers.map((h) => supplierFor(supplierOf, cfg.company, h.vendor)).filter((x): x is string => !!x));
    if (supplierError) throw supplierError;
    const ownSuppliers = new Set((supplierRows ?? []).map((s) => s.id as string));

    for (let at = 0; at < headers.length; at += ORDERS_PER_LINE_REQUEST) {
      if (opts.deadline && Date.now() > opts.deadline) { note("Stopped at this run's time limit; the rest is read on the next run."); break; }
      const chunk = headers.slice(at, at + ORDERS_PER_LINE_REQUEST);
      const filter = [`(${chunk.map((h) => `PurchaseOrderNumber eq ${odataString(h.number)}`).join(" or ")})`, company.filter ? `(${company.filter})` : null].filter(Boolean).join(" and ");
      const lineRows = await readRows(client, PO_LINE_SET, PO_LINE_REQUIRED, PO_LINE_OPTIONAL, { extraQuery: company.extraQuery, filter, maxRows: MAX_LINE_ROWS, pageSize: 1000 });
      // A cut-off answer would replace an order's lines with part of them.
      if (lineRows.length >= MAX_LINE_ROWS) { note(`Too many lines to read at once from ${chunk[0].number}; those orders were left as they were.`); result.skipped += chunk.length; continue; }

      for (const h of chunk) {
        const supplierId = supplierFor(supplierOf, cfg.company, h.vendor);
        if (!supplierId || !ownSuppliers.has(supplierId)) {
          result.skipped++;
          note(`${h.number}: vendor ${h.vendor ?? "(none)"} is not a supplier here yet. Sync vendors, then read it again.`);
          continue;
        }
        try {
          const lines = mapPoLines(lineRows.filter((r) => r.PurchaseOrderNumber === h.number));
          await saveOrder(admin, tenantId, cfg.company, h, lines, supplierId, opts.userId ?? null, result, note);
        } catch (e) {
          result.skipped++;
          note(`${h.number}: ${(e as { message?: string }).message ?? "could not be saved"}`);
        }
      }
    }
  } catch (e) {
    result.error = (e as { message?: string }).message?.slice(0, 500) ?? "Dynamics 365 could not be read.";
  }
  return result;
}

function supplierFor(links: Map<string, string>, company: string | undefined, vendor: string | null): string | null {
  if (!vendor) return null;
  return accountLookupKeys(company ?? null, vendor).map((k) => links.get(k)).find(Boolean) ?? null;
}

async function saveOrder(
  admin: SupabaseClient, tenantId: string, company: string | undefined, h: MappedHeader, lines: MappedLine[],
  supplierId: string, userId: string | null, result: PoReadResult, note: (s: string) => void,
) {
  const values = { ...h.values, supplier_id: supplierId, total: poTotal(lines), erp_synced_at: new Date().toISOString() };
  const find = async () => {
    const { data, error } = await admin.from("purchase_orders").select("*").eq("tenant_id", tenantId).eq("erp_id", h.number).maybeSingle();
    if (error) throw error;
    return data as (Row & { id: string; ref: string; source?: string | null }) | null;
  };

  let existing = await find();
  let id = "";
  let ref = "";
  let created = false;
  if (!existing) {
    for (let attempt = 0; attempt < 3 && !id; attempt++) {
      const next = await generateNextPoRef(admin, tenantId);
      const { data, error } = await admin.from("purchase_orders")
        .insert({ tenant_id: tenantId, ref: next, ...values, source: "d365", erp_id: h.number, created_by: userId })
        .select("id, ref").single();
      if (!error && data) { id = data.id as string; ref = data.ref as string; created = true; break; }
      if (error?.code !== "23505") throw error ?? new Error("insert failed");
      // Either the ref was taken, or another run inserted this order first.
      existing = await find();
      if (existing) break;
    }
    if (!id && !existing) throw new Error("could not number the order");
  }

  if (existing) {
    if (existing.source !== "d365") {
      result.skipped++;
      note(`${h.number}: an order made in BPMSquare already uses this number and was left as it is.`);
      return;
    }
    id = existing.id;
    ref = existing.ref;
    const { error } = await admin.from("purchase_orders").update(values).eq("id", id).eq("tenant_id", tenantId).eq("source", "d365");
    if (error) throw error;
  }

  // New lines first: a failed insert then leaves the previous lines standing.
  const { data: old, error: oldError } = await admin.from("purchase_order_lines").select("id").eq("po_id", id).eq("tenant_id", tenantId).limit(MAX_LINE_ROWS);
  if (oldError) throw oldError;
  if (lines.length > 0) {
    const { error } = await admin.from("purchase_order_lines").insert(lines.map((l) => ({ ...l, tenant_id: tenantId, po_id: id })));
    if (error) throw error;
  }
  const oldIds = (old ?? []).map((l) => l.id as string);
  for (let i = 0; i < oldIds.length; i += 200) {
    const { error } = await admin.from("purchase_order_lines").delete().eq("po_id", id).eq("tenant_id", tenantId).in("id", oldIds.slice(i, i + 200));
    if (error) throw error;
  }

  result.ids.push(id);
  if (created) {
    result.added++;
    // The record page's external line reads this; a clash only means it is already there.
    await admin.from("connector_links").insert({
      tenant_id: tenantId, connector_id: CONNECTOR_ID, entity: ENTITY, object_type: ENTITY, object_id: id,
      external_id: scopedExternalId("fo", company, h.number), external_key: h.number, direction: "pull",
    });
    await logChange(admin, {
      tenantId, objectType: ENTITY, objectId: id, objectLabel: ref, action: "create", actorId: userId, actorEmail: null,
      changes: [{ field: "created from Dynamics 365", from: null, to: h.number }],
    });
    return;
  }
  result.updated++;
  const changes = diffForLog(ENTITY, existing!, { ...h.values, total: values.total });
  if (changes.length > 0) {
    await logChange(admin, { tenantId, objectType: ENTITY, objectId: id, objectLabel: ref, action: "update", actorId: userId, actorEmail: null, changes });
  }
}
