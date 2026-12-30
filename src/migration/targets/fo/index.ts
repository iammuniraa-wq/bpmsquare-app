import { OnlineError, type ObjectId, type OnlineClient, type TargetAdapter } from "../../contract";
import { follow, encodeTicket, journalNumbers, send } from "./dmf";
import { setting, SPECS, type Ctx } from "./entities";
import * as read from "./read";
import { entityFields, entityFieldsByName, PUBLIC_ENTITY } from "./model";
import { context as connectionContext } from "./context";
import { count, facts, pushEntity, records } from "./facts";
import { insert, readKeys, update } from "./write";

// Finance & Operations as the new system. Records go in through Data management packages (dmf.ts); OData is used only for small reads,
// for creating a company and for reading the totals back (read.ts). Journals arrive unposted.

const cut = (s: string): string => (s.length > 300 ? s.slice(0, 299) + "…" : s);

async function context(client: OnlineClient, p: Parameters<TargetAdapter["start"]>[1]): Promise<Ctx> {
  const needs = new Set(SPECS[p.object].needs);
  const ctx: Ctx = {
    company: p.company, tag: p.tag, cutover: p.cutover, extra: p.extra, chart: null, currency: null, ledgerFormat: null, defaultFormat: null,
    warehouseSite: new Map(), sites: new Set(), journalName: null, offsetAccount: null, stockJournalName: null, stockOffsetAccount: null, journalNo: journalNumbers(p.tag, p.company),
  };
  if (needs.has("ledger")) Object.assign(ctx, await read.ledger(client, p.company));
  if (needs.has("formats")) {
    const f = await read.formats(client);
    ctx.ledgerFormat = f.ledger;
    ctx.defaultFormat = f.fallback;
  }
  if (needs.has("sites")) Object.assign(ctx, await read.sites(client, p.company));
  // What the user fixed on the Fields tab wins over what the new system offers.
  const name = setting(p.extra, "JournalName");
  const offset = setting(p.extra, "OffsetAccount");
  if (needs.has("journal")) {
    const j = name && offset ? { name, offset } : await read.journalName(client, p.company, name, ctx.ledgerFormat);
    ctx.journalName = j.name;
    ctx.offsetAccount = offset ?? j.offset;
  }
  if (needs.has("stockJournal")) {
    const j = name && offset ? { name, offset } : await read.stockJournalName(client, p.company, name, ctx.ledgerFormat);
    ctx.stockJournalName = j.name;
    ctx.stockOffsetAccount = offset ?? j.offset;
  }
  return ctx;
}

export const foTarget: TargetAdapter = {
  type: "fo",
  // One package per call. The ticket carries the record keys so a refusal can be led back, which is what bounds the size.
  batch: 2000,
  supports: (object: ObjectId) => object in SPECS,
  fieldName: (object, field) => SPECS[object]?.fields[field] ?? null,
  entityFields,
  entityFieldsByName,
  facts,
  count,
  records,
  context: connectionContext,
  writer: { insert, update, keys: readKeys },
  pushEntity,
  entityOf: (object) => PUBLIC_ENTITY[object] ?? null,

  async test(client) {
    const started = Date.now();
    try {
      return { ok: true, companies: await read.companies(client) };
    } catch (e) {
      const slow = e instanceof OnlineError && e.status === 0 && /within/.test(e.message);
      console.error(`migration fo test: company list failed after ${Date.now() - started} ms`, e instanceof Error ? e.message : e);
      return {
        ok: false,
        message: slow
          ? "D365 signed in but did not send its list of companies within 60 seconds. A test system that was asleep can take a minute: press Test again."
          : cut(e instanceof Error ? e.message : "The new system did not answer"),
      };
    }
  },

  listValues: (client, list, company) => read.listValues(client, list, company),
  dimensionOrder: async (client) => (await read.formats(client)).fallback,

  async ensureCompany(client, company) {
    const code = company.new_code;
    const found = await read.list(client, read.path("LegalEntities", { filter: `LegalEntityId eq '${code.replace(/'/g, "''")}'`, select: ["LegalEntityId"] }));
    if (found.some((r) => String(r.LegalEntityId).toUpperCase() === code.toUpperCase())) return { created: false };
    // UNVERIFIED: that LegalEntities takes a new company with only its code and name. The ledger (chart of accounts, currency, fiscal
    // calendar) is set up by the client afterwards; a load that needs it says so.
    await client.post("/data/LegalEntities", { LegalEntityId: code, Name: company.new_name || code });
    return { created: true };
  },

  async start(client, p) {
    const spec = SPECS[p.object];
    if (!spec) throw new OnlineError(`Finance & Operations does not take ${p.object}`, 400);
    const ctx = await context(client, p);
    let built;
    try {
      built = spec.build(p.records, ctx);
    } catch (e) {
      // Set-up the whole load depends on is missing; trying again does not help.
      throw e instanceof OnlineError ? e : new OnlineError(e instanceof Error ? e.message : String(e), 400);
    }
    return { ticket: encodeTicket(await send(client, { object: p.object, company: p.company, tag: p.tag, keys: p.records.map((r) => r.key), built })) };
  },

  poll: (client, ticket) => follow(client, ticket),
  totals: (client, company, tag) => read.totals(client, company, tag),
};
