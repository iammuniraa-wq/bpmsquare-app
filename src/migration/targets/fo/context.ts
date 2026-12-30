import type { ConnectionContext, OnlineClient } from "../../contract";
import * as read from "./read";

// Who the connection writes as and in which company its session works, read only. D365 numbers a new record from the session's company, so this is
// shown before the first numbered record goes (modules/context.ts). Every request here is a GET; nothing is written to any company.
//
// The session's company is read from the session itself: a list read WITHOUT cross-company answers only the session's company (see read.path), so the
// dataAreaId of its first record is that company. That is D365's own behaviour, not a guess about a user setting.
// UNVERIFIED: the lists that map the connection's application (client) id to its D365 user (/data/AADApplications answered 404), the fields of
// SystemUsers (UserID, UserName, Company), and the list and field that say whether a number sequence takes typed numbers.

type Row = Record<string, unknown>;
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());
const NAME = /^[A-Za-z][A-Za-z0-9_]{1,59}$/;
const ID = /^[A-Za-z0-9-]{8,64}$/;

const APP_LISTS: { set: string; client: string; user: string }[] = [
  { set: "SysAADClientTables", client: "AADClientId", user: "UserId" },
  { set: "EntraApplications", client: "ClientId", user: "UserId" },
  { set: "AADClientApplications", client: "AADClientId", user: "UserId" },
];
const SEQUENCE_REFS = "NumberSequencesV2References";
const SEQUENCES: { set: string; code: string; manual: string }[] = [{ set: "NumberSequencesV2", code: "NumberSequenceCode", manual: "Manual" }];

/** A list's rows, or null when D365 does not give it. A 429 or a server error is passed on, so the reading waits and tries again. */
const rows = (client: OnlineClient, path: string, pages = 1): Promise<Row[] | null> => read.soft(() => read.list(client, path, pages), null as Row[] | null);
const yes = (v: unknown): boolean | null => {
  const s = str(v).toLowerCase();
  if (s === "yes" || s === "true" || s === "1") return true;
  if (s === "no" || s === "false" || s === "0") return false;
  return null;
};

async function sessionCompany(client: OnlineClient, sets: readonly string[]): Promise<string | null> {
  for (const set of sets.filter((s) => NAME.test(s))) {
    const r = await rows(client, `/data/${set}?$top=1&$select=dataAreaId`);
    const co = str(r?.[0]?.dataAreaId);
    if (co) return co.toUpperCase();
  }
  return null;
}

async function userOf(client: OnlineClient, clientId: string | null): Promise<{ id: string; name: string | null; company: string | null } | null> {
  if (!clientId || !ID.test(clientId)) return null;
  for (const l of APP_LISTS) {
    const r = await rows(client, read.path(l.set, { filter: `${l.client} eq ${q(clientId)}`, select: [l.client, l.user] }));
    const id = str(r?.[0]?.[l.user]);
    if (!id) continue;
    const u = await rows(client, read.path("SystemUsers", { filter: `UserID eq ${q(id)}`, select: ["UserID", "UserName", "Company"] }));
    return { id, name: str(u?.[0]?.UserName) || null, company: str(u?.[0]?.Company).toUpperCase() || null };
  }
  return null;
}

export async function context(client: OnlineClient, p: { clientId: string | null; companies: string[]; sequences: string[]; sets: string[] }): Promise<ConnectionContext> {
  const [session, user] = [await sessionCompany(client, p.sets), await userOf(client, p.clientId)];
  const sequences: ConnectionContext["sequences"] = {};
  for (const raw of p.companies) {
    const co = raw.toUpperCase();
    const refs = (await rows(client, read.path(SEQUENCE_REFS, { filter: `ScopeValue eq ${q(raw)}`, select: ["DataTypeName", "NumberSequenceCode"] }), 20)) ?? null;
    sequences[co] = {};
    for (const type of p.sequences) {
      const code = refs ? str(refs.find((r) => str(r.DataTypeName).toLowerCase() === type.toLowerCase())?.NumberSequenceCode) || null : null;
      let manual: boolean | null = null;
      for (const s of code ? SEQUENCES : []) {
        const found = await rows(client, read.path(s.set, { filter: `${s.code} eq ${q(code!)}`, select: [s.code, s.manual] }));
        manual = found?.length ? yes(found[0][s.manual]) : null;
        if (manual !== null) break;
      }
      sequences[co][type] = { code, manual };
    }
  }
  const company = session ?? user?.company ?? null;
  const name = user ? (user.name ? `${user.name} (${user.id})` : user.id) : null;
  const message = company ? null
    : !p.sets.length ? "No list to tell the company by."
    : "D365 gave no record without naming every company, and the user of the connection could not be read.";
  return { user: name, company, how: session ? "session" : user?.company ? "user" : null, message, sequences };
}
