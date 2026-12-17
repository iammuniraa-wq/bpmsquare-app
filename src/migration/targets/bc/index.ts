import { OnlineError, type ListId, type LoadPoll, type LoadRecord, type ObjectId, type OnlineClient, type SourceCompany, type TargetAdapter, type Totals } from "../../contract";
import {
  all, API, applyPackage, AUTOMATION, batch, byValues, co, companyOf, COMPANY_NAME_MAX, cut, errorText, findCompany, forget, listCompanies, lit, ok, packageErrors, packageState,
  query, sendPackage, type BcCompany, type Op, type PackageState,
} from "./api";
import { added, API_SPECS, batchName, FIELD_NAMES, hasValues, lineBase, MARK, OPENING_ACCOUNT, parseDims, plan, setting, tidy, type ApiSpec, type Ctx, type Ref, type Verify } from "./build";
import { rapidstartFile, type RsData } from "./rapidstart";
import { roundTo } from "../../engine/decimal";

// Business Central online as the new system. Two ways in, chosen per object in build.ts: API v2.0 with $batch, and configuration packages
// through the automation API (create, upload the .rapidstart file, import, apply; all in the background of Business Central, we only ask).
// Journals arrive unposted, in a batch named after the run.

type StartParams = Parameters<TargetAdapter["start"]>[1];
type Failure = { key: string; message: string };

/** Everything poll needs, as text. */
export type Ticket = {
  v: 1;
  step: "import" | "apply" | "done";
  object: ObjectId;
  /** Company id and name. */
  company: string; name: string;
  pkg: { id: string; code: string } | null;
  /** Keys of the records in the package, in file order: record n of every table in `tables` is keys[n - 1]. */
  keys: string[]; tables: number[];
  verify: Verify; refs: Ref[]; dims: (string | null)[];
  /** Id of the general journal batch, when the package holds journal lines. */
  journal: string | null;
  /** true: the records themselves were accepted by the API; the package only adds to them. */
  addOn: boolean;
  /** Failures already known. */
  errors: Failure[];
};
export const encodeTicket = (t: Ticket): string => JSON.stringify(t);
export function decodeTicket(text: string): Ticket {
  let t: Ticket | null = null;
  try { t = JSON.parse(text) as Ticket; } catch { /* below */ }
  if (!t || t.v !== 1 || !Array.isArray(t.keys)) throw new OnlineError("The load cannot be followed: its ticket is not readable.", 400);
  return t;
}

const NOT_ACCEPTED = (code: string): string => `Business Central did not accept this record. The reason is in Configuration Packages, package ${code}.`;
const NOT_TOLD = (n: number, code: string): string => `Business Central reported ${n} error(s) for this file and does not say for which records. See Configuration Packages, package ${code}.`;
const ADD_ON = "The record is in Business Central, but its group, payment terms or dimensions were not accepted. ";

async function companyCurrency(client: OnlineClient, company: BcCompany): Promise<string | null> {
  try {
    const rows = await all<{ localCurrencyCode?: string }>(client, `${API}/${co(company)}/generalLedgerSetup${query({ select: "localCurrencyCode" })}`);
    return rows[0]?.localCurrencyCode?.trim() || null;
  } catch { return null; }
}
type Journal = { id: string; code: string; templateDisplayName?: string | null };
const findJournal = async (client: OnlineClient, company: BcCompany | string, code: string): Promise<Journal | null> =>
  (await all<Journal>(client, `${API}/${co(company)}/journals${query({ filter: `code eq ${lit(code)}` })}`))[0] ?? null;

const JOURNAL_OBJECTS: ReadonlySet<ObjectId> = new Set<ObjectId>(["customer_invoices", "vendor_invoices", "ledger_balances", "bank_balances", "ledger_history"]);
const WITH_CURRENCY: ReadonlySet<ObjectId> = new Set<ObjectId>(["customers", "vendors", "bank_accounts", "sales_orders", "purchase_orders", "customer_invoices", "vendor_invoices", "bank_balances"]);

async function context(client: OnlineClient, company: BcCompany, p: StartParams, now: Date): Promise<{ ctx: Ctx; journal: Journal | null }> {
  const fixed = setting(p.extra, "OffsetAccount");
  const ctx: Ctx = {
    tag: p.tag, cutover: p.cutover, extra: p.extra, lcy: WITH_CURRENCY.has(p.object) ? await companyCurrency(client, company) : null, lineBase: lineBase(now),
    offset: fixed ?? OPENING_ACCOUNT, template: "GENERAL", dimensions: new Set(), offsetExists: true,
  };
  let journal: Journal | null = null;
  if (JOURNAL_OBJECTS.has(p.object)) {
    const code = batchName(p.tag, p.object === "ledger_history");
    journal = await findJournal(client, company, code)
      ?? await client.post<Journal>(`${API}/${co(company)}/journals`, { code, displayName: cut(`Migration ${p.tag}${p.object === "ledger_history" ? ", history" : ""}`, 100) });
    if (!journal?.id) throw new OnlineError(`Business Central did not create the journal ${code}.`, 502);
    ctx.template = journal.templateDisplayName?.trim() || ctx.template;
    if (!fixed) ctx.offsetExists = (await byValues<{ number: string }>(client, `${API}/${co(company)}/accounts`, "number", [ctx.offset], "number")).length > 0;
  }
  if (p.object === "dimension_values") {
    ctx.dimensions = new Set((await all<{ code: string }>(client, `${API}/${co(company)}/dimensions${query({ select: "code" })}`)).map((d) => d.code.toUpperCase()));
  }
  return { ctx, journal };
}

const blank = (object: ObjectId, company: BcCompany): Ticket => ({
  v: 1, step: "done", object, company: company.id, name: company.name, pkg: null, keys: [], tables: [], verify: null, refs: [], dims: [], journal: null, addOn: false, errors: [],
});
async function send(client: OnlineClient, company: BcCompany, p: StartParams, data: RsData[], now: Date, random: () => number): Promise<{ id: string; code: string }> {
  // Code[20], and new for every file: a package of that code must not exist yet.
  const code = `${MARK}${now.getTime().toString(36)}${Math.floor(random() * 46656).toString(36).padStart(3, "0")}`.toUpperCase().slice(0, 20);
  const id = await sendPackage(client, company.id, { code, name: `Migration ${p.tag} ${p.object}`, file: rapidstartFile({ code, name: `Migration ${p.tag} ${p.object}`, data }) });
  return { id, code };
}

async function viaApi(client: OnlineClient, company: BcCompany, spec: ApiSpec, p: StartParams, ctx: Ctx, now: Date, random: () => number): Promise<Ticket> {
  const path = `${co(company)}/${spec.set}`;
  const keyOf = (r: LoadRecord): string => String(r.data[spec.field] ?? "").trim();
  const there = new Map((await byValues<Record<string, string>>(client, `${API}/${path}`, spec.key, p.records.map(keyOf), `id,${spec.key}`)).map((e) => [String(e[spec.key]).toUpperCase(), e.id]));
  const ops: Op[] = p.records.map((r, i) => {
    const id = there.get(keyOf(r).toUpperCase());
    const body = spec.body(r.data, ctx, !!id);
    for (const a of added(p.extra)) body[a.name] = r.data[a.field];
    if (id) delete body[spec.key];
    return id ? { id: String(i), method: "PATCH", url: `${path}(${id})`, body: tidy(body, true) } : { id: String(i), method: "POST", url: path, body: tidy(body, false) };
  });
  const answers = await batch(client, ops);
  const t = blank(p.object, company);
  const accepted: LoadRecord[] = [];
  p.records.forEach((r, i) => {
    const a = answers.get(String(i));
    if (ok(a)) accepted.push(r);
    else t.errors.push({ key: r.key, message: errorText(a?.body, a?.status ?? 0) });
  });
  const more = accepted.length && spec.patch ? spec.patch(accepted, ctx) : null;
  if (more && hasValues(more.data)) {
    t.pkg = await send(client, company, p, more.data, now, random);
    Object.assign(t, { step: "import", keys: accepted.map((r) => r.key), tables: more.tables, addOn: true });
  }
  return t;
}

// ---- after the package was applied -----------------------------------------------------------------------------------------------------

type Seen = { loaded: Map<number, string>; remove: string[] };
/** Which records really arrived, read back through the API: index -> the address of the record (for its dimensions).
 *  A record whose fields were refused stays behind as an empty shell with only its key, so being there is not enough. */
async function verify(client: OnlineClient, t: Ticket): Promise<Seen> {
  const c = co(t.company);
  const seen: Seen = { loaded: new Map(), remove: [] };
  if (t.verify === "journal" && t.journal && t.refs.length) {
    const nos = t.refs.map(Number);
    const lines = await all<{ id: string; lineNumber: number; comment?: string | null }>(
      client, `${API}/${c}/journals(${t.journal})/journalLines${query({ filter: `lineNumber ge ${Math.min(...nos)} and lineNumber le ${Math.max(...nos)}`, select: "id,lineNumber,comment" })}`);
    const byNo = new Map(lines.map((l) => [Number(l.lineNumber), l]));
    nos.forEach((no, i) => {
      const l = byNo.get(no);
      if (l && String(l.comment ?? "").startsWith(`${MARK}|`)) seen.loaded.set(i, `${c}/journalLines(${l.id})`);
      else if (l) seen.remove.push(`${c}/journalLines(${l.id})`);
    });
  } else if (t.verify === "accounts") {
    const rows = await byValues<{ number: string; displayName?: string }>(client, `${API}/${c}/accounts`, "number", t.refs.map(String), "number,displayName");
    const good = new Set(rows.filter((r) => (r.displayName ?? "").trim()).map((r) => r.number.toUpperCase()));
    t.refs.forEach((r, i) => { if (good.has(String(r).toUpperCase())) seen.loaded.set(i, ""); });
  } else if (t.verify === "sales_orders" || t.verify === "purchase_orders") {
    const sales = t.verify === "sales_orders";
    const set = sales ? "salesOrders" : "purchaseOrders", party = sales ? "customerNumber" : "vendorNumber";
    const rows = await byValues<Record<string, string>>(client, `${API}/${c}/${set}`, "number", t.refs.map(String), `id,number,${party}`);
    const good = new Map(rows.filter((r) => (r[party] ?? "").trim()).map((r) => [r.number.toUpperCase(), r.id]));
    t.refs.forEach((r, i) => { const id = good.get(String(r).toUpperCase()); if (id) seen.loaded.set(i, `${c}/${set}(${id})`); });
  } else if (t.verify === "sales_lines" || t.verify === "purchase_lines") {
    const sales = t.verify === "sales_lines";
    const set = sales ? "salesOrders" : "purchaseOrders", lineSet = sales ? "salesOrderLines" : "purchaseOrderLines";
    const refs = t.refs as [string, number][];
    const orders = await byValues<{ id: string; number: string }>(client, `${API}/${c}/${set}`, "number", refs.map((r) => r[0]), "id,number");
    const answers = await batch(client, orders.map((o) => ({ id: o.number.toUpperCase(), method: "GET" as const, url: `${c}/${set}(${o.id})/${lineSet}${query({ select: "id,sequence,lineObjectNumber,description" })}` })));
    refs.forEach(([order, line], i) => {
      const rows = (answers.get(order.toUpperCase())?.body as { value?: { id: string; sequence: number; lineObjectNumber?: string; description?: string }[] } | null)?.value ?? [];
      const l = rows.find((x) => Number(x.sequence) === line);
      if (l && ((l.lineObjectNumber ?? "").trim() || (l.description ?? "").trim())) seen.loaded.set(i, `${c}/${lineSet}(${l.id})`);
    });
  }
  return seen;
}

/** Dimensions of journal lines, orders and order lines: one dimension set line per dimension, through the API. Returns index -> why it failed. */
async function setDimensions(client: OnlineClient, t: Ticket, loaded: Map<number, string>): Promise<Map<number, string>> {
  const todo = [...loaded].filter(([i, path]) => path && parseDims(t.dims[i]).length);
  const bad = new Map<number, string>();
  if (!todo.length) return bad;
  // A journal line is always new. An order may have been loaded before, and a dimension that is there is changed, not added.
  const have = new Map<string, string>();
  if (t.verify !== "journal") {
    const lists = await batch(client, todo.map(([i, path]) => ({ id: String(i), method: "GET" as const, url: `${path}/dimensionSetLines` })));
    for (const [i] of todo) for (const d of (lists.get(String(i))?.body as { value?: { id: string; code: string }[] } | null)?.value ?? []) have.set(`${i}|${d.code.toUpperCase()}`, d.id);
  }
  const ops: Op[] = todo.flatMap(([i, path]) => parseDims(t.dims[i]).map(([code, valueCode], n): Op => {
    const id = have.get(`${i}|${code.toUpperCase()}`);
    return id ? { id: `${i}:${n}`, method: "PATCH", url: `${path}/dimensionSetLines(${id})`, body: { valueCode } } : { id: `${i}:${n}`, method: "POST", url: `${path}/dimensionSetLines`, body: { code, valueCode } };
  }));
  for (const [id, a] of await batch(client, ops)) {
    const i = Number(id.split(":")[0]);
    const kept = t.verify === "journal" ? "The line was taken out again because a dimension was refused" : "The record is in Business Central, but a dimension was refused";
    if (!ok(a) && !bad.has(i)) bad.set(i, cut(`${kept}: ${errorText(a.body, a.status)}`));
  }
  return bad;
}

async function finish(client: OnlineClient, t: Ticket, state: PackageState): Promise<LoadPoll> {
  const code = t.pkg?.code ?? "";
  const count = Number(state.numberOfErrors ?? 0);
  const texts = count > 0 ? await packageErrors(client, t.name, code) : null;
  const textFor = (i: number): string | null => { for (const table of t.tables) { const m = texts?.get(table)?.get(i + 1); if (m) return m; } return null; };
  const bad = new Map<number, string>();
  if (t.verify) {
    const seen = await verify(client, t);
    t.keys.forEach((_, i) => { if (!seen.loaded.has(i)) bad.set(i, textFor(i) ?? NOT_ACCEPTED(code)); });
    const drop = async (urls: string[]) => { if (urls.length) await batch(client, urls.map((url, n) => ({ id: String(n), method: "DELETE" as const, url }))); };
    await drop(seen.remove);
    const refused = await setDimensions(client, t, seen.loaded);
    for (const [i, message] of refused) bad.set(i, message);
    // A journal line left behind would be added a second time when the record is sent again.
    if (t.verify === "journal") await drop([...refused.keys()].map((i) => seen.loaded.get(i) as string));
  } else if (count > 0) {
    t.keys.forEach((_, i) => { const m = textFor(i); if (m) bad.set(i, m); });
    if (!bad.size) {
      // Nothing can be matched to a record: nothing is called loaded.
      const other = texts ? [...texts.values()].flatMap((m) => [...m.values()])[0] : null;
      t.keys.forEach((_, i) => bad.set(i, other ?? NOT_TOLD(count, code)));
    }
  }
  return { status: "done", errors: [...t.errors, ...[...bad].map(([i, message]) => ({ key: t.keys[i], message: cut((t.addOn ? ADD_ON : "") + message, 400) }))] };
}

// ---- lists -----------------------------------------------------------------------------------------------------------------------------

const LISTS: Partial<Record<ListId, { set: string; value: string; label: string }>> = {
  country: { set: "countriesRegions", value: "code", label: "displayName" }, unit: { set: "unitsOfMeasure", value: "code", label: "displayName" },
  payment_terms: { set: "paymentTerms", value: "code", label: "displayName" }, item_group: { set: "inventoryPostingGroups", value: "code", label: "description" },
  warehouse: { set: "locations", value: "code", label: "displayName" },
  // Outside the countries with sales tax these two hold the VAT business and VAT product posting groups.
  tax_group: { set: "taxAreas", value: "code", label: "displayName" }, item_tax_group: { set: "taxGroups", value: "code", label: "displayName" },
  main_account: { set: "accounts", value: "number", label: "displayName" }, dimension_name: { set: "dimensions", value: "code", label: "displayName" },
  currency: { set: "currencies", value: "code", label: "displayName" },
};

export function createBcTarget(deps: { now?: () => Date; random?: () => number } = {}): TargetAdapter {
  const now = deps.now ?? (() => new Date());
  const random = deps.random ?? Math.random;
  return {
    type: "bc",
    // The item journal has no API, so the value of the stock cannot be read back.
    unreadable: ["stock"],
    // One $batch call of Business Central takes 100 operations, and one call takes one block of 100 journal line numbers.
    batch: 100,
    supports: (object) => object in FIELD_NAMES,
    fieldName: (object, field) => FIELD_NAMES[object]?.[field] ?? null,

    async test(client) {
      try {
        const list = await listCompanies(client);
        const companies: SourceCompany[] = [];
        for (const c of list) companies.push({ code: c.name, name: c.displayName?.trim() || c.name, currency: list.length <= 20 ? await companyCurrency(client, c) : null });
        return { ok: true, companies };
      } catch (e) {
        return { ok: false, message: cut(e instanceof Error ? e.message : "Business Central could not be reached.") };
      }
    },

    async listValues(client, list, company) {
      if (!company) return [];
      try {
        const c = await findCompany(client, company);
        if (!c) return [];
        const base = `${API}/${co(c)}`;
        if (list === "dimension_value") {
          const dims = await all<{ code: string; dimensionValues?: { code: string; displayName?: string }[] }>(client, `${base}/dimensions${query({ expand: "dimensionValues" })}`);
          return dims.flatMap((d) => (d.dimensionValues ?? []).map((v) => ({ value: `${d.code}=${v.code}`, label: v.displayName?.trim() || v.code })));
        }
        const spec = LISTS[list];
        // Customer and vendor posting groups have no API to read.
        if (!spec) return [];
        const rows = (await all<Record<string, string>>(client, `${base}/${spec.set}${query({ select: `${spec.value},${spec.label}` })}`))
          .filter((r) => (r[spec.value] ?? "").trim()).map((r) => ({ value: r[spec.value], label: r[spec.label]?.trim() || r[spec.value] }));
        if (list === "currency") {
          // The company currency is not in the currency table.
          const own = await companyCurrency(client, c);
          if (own && !rows.some((r) => r.value.toUpperCase() === own.toUpperCase())) rows.unshift({ value: own, label: own });
        }
        return rows;
      } catch { return []; }
    },

    async ensureCompany(client, company) {
      const name = company.new_code.trim();
      if (!name) throw new OnlineError("The company has no code.", 400);
      if (name.length > COMPANY_NAME_MAX) throw new OnlineError(`A company name in Business Central has at most ${COMPANY_NAME_MAX} characters; ${name} has ${name.length}.`, 400);
      if (await findCompany(client, name)) return { created: false };
      const any = (await listCompanies(client))[0];
      if (!any) throw new OnlineError("Business Central needs one existing company to create another one.", 400);
      // The API makes the name from the display name, so the code goes in first and the long name follows.
      const made = await client.post<BcCompany>(`${AUTOMATION}/${co(any)}/automationCompanies`, { displayName: name });
      forget(client);
      const display = company.new_name.trim();
      if (made?.id && display && display !== name) await client.patch(`${AUTOMATION}/${co(any)}/automationCompanies(${made.id})`, { displayName: cut(display, 250) }, { "If-Match": "*" });
      return { created: true };
    },

    async start(client, p) {
      const company = await companyOf(client, p.company);
      if (!p.records.length) return { ticket: encodeTicket(blank(p.object, company)) };
      const { ctx, journal } = await context(client, company, p, now());
      const spec = API_SPECS[p.object];
      if (spec) return { ticket: encodeTicket(await viaApi(client, company, spec, p, ctx, now(), random)) };
      const made = plan(p.object, p.records, ctx);
      if (!made) throw new OnlineError(`Business Central does not take ${p.object}.`, 400);
      const pkg = await send(client, company, p, made.data, now(), random);
      return {
        ticket: encodeTicket({
          ...blank(p.object, company), step: "import", pkg, keys: p.records.map((r) => r.key), tables: made.tables, verify: made.verify, refs: made.refs,
          dims: made.dims.some(Boolean) ? made.dims : [], journal: journal?.id ?? null,
        }),
      };
    },

    async poll(client, ticket) {
      const t = decodeTicket(ticket);
      if (t.step === "done" || !t.pkg) return { status: "done", errors: t.errors };
      const state = await packageState(client, t.company, t.pkg.id);
      if (state.importStatus === "Error") return { status: "failed", message: cut(`Business Central could not read the file: ${state.importError || "no reason given"}`) };
      if (state.importStatus !== "Completed") return { status: "running", ticket };
      // Part of the file may have arrived. Where that can be read back, only what is missing counts as failed; calling all of it
      // failed would send journal lines a second time.
      if (state.applyStatus === "Error" && !t.verify) return { status: "failed", message: cut(`Business Central could not apply the file: ${state.applyError || "no reason given"}`) };
      if (state.applyStatus === "Error") return finish(client, t, state);
      if (state.applyStatus === "Completed") return finish(client, t, state);
      // "No" = not asked yet. When we asked before and lost the answer, the status has moved on and we only wait.
      if (state.applyStatus === "No") await applyPackage(client, t.company, t.pkg.id);
      return { status: "running", ticket: encodeTicket({ ...t, step: "apply" }) };
    },

    async totals(client, company, tag) {
      const c = await companyOf(client, company);
      const sum = { debit: 0, credit: 0, customers: 0, vendors: 0, bank: 0 };
      const journal = await findJournal(client, c, batchName(tag));
      const lines = journal ? await all<{ amount?: number; comment?: string | null }>(client, `${API}/${co(c)}/journals(${journal.id})/journalLines${query({ select: "amount,comment" })}`) : [];
      for (const l of lines) {
        const [mark, kind, own] = String(l.comment ?? "").split("|");
        if (mark !== MARK) continue;
        // The API shows the amount of a line in the currency of the line. For a line in another currency the amount in company currency
        // is the one we wrote into the comment when the line was made.
        const amount = own ? Number(own) : Number(l.amount ?? 0);
        if (!Number.isFinite(amount)) continue;
        if (kind === "L") { if (amount >= 0) sum.debit += amount; else sum.credit -= amount; }
        else if (kind === "C") sum.customers += amount;
        else if (kind === "V") sum.vendors -= amount;
        else if (kind === "B") sum.bank += amount;
      }
      // Stock is left out: the item journal has no API to read it back.
      const round = (n: number): number => roundTo(n, 6);
      const out: Totals = { debit: round(sum.debit), credit: round(sum.credit), customers: round(sum.customers), vendors: round(sum.vendors), bank: round(sum.bank) };
      return out;
    },
  };
}

export const bcTarget: TargetAdapter = createBcTarget();
