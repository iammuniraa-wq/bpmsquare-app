import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import type { BidPerson } from "@/lib/tender/technical/types";
import { resolveDeal } from "../competitors/load";
import { promptText } from "../promptSafe";

export type BidEnv = {
  /** The session's workspace and person; the opened request must be the same ones. */
  tenantId: string;
  userId: string;
  /** The tender on the person's screen, when one is open. openBidRequest still checks it belongs to the workspace. */
  openDealId: string | null;
};

export type Opened = { ok: true; req: TenderDealRequest; ref: string } | { ok: false; message: string };

/** The tender the person named or has open, through the same door as the technical-bid screens (openBidRequest). */
export async function openDeal(env: BidEnv, named: string | null, write: boolean): Promise<Opened> {
  const found = await resolveDeal(createAdminSupabase(), env.tenantId, { deal: named, competitor: null }, env.openDealId);
  if (!found.ok) return { ok: false, message: found.message };
  const opened = await openBidRequest(found.id, write);
  if (!opened.ok) {
    return { ok: false, message: opened.status === 404 ? "There is no technical bid this person can open for that record: it is not a tender of this workspace." : opened.error };
  }
  if (opened.req.tenantId !== env.tenantId || opened.req.userId !== env.userId) return { ok: false, message: "That tender cannot be opened here." };
  return { ok: true, req: opened.req, ref: opened.req.opp.ref ?? "this tender" };
}

export const cleanArg = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export type PersonFound = { ok: true; person: BidPerson } | { ok: false; message: string };

/** One member of this workspace by the name the person used; never a guess between two. */
export function findPerson(name: string, people: readonly BidPerson[], me: string): PersonFound {
  const q = fold(name);
  if (q === "me" || q === "myself" || q === "i") {
    const mine = people.find((p) => p.user_id === me);
    if (mine) return { ok: true, person: mine };
  }
  const exact = people.filter((p) => fold(p.name) === q);
  const words = q.split(" ");
  const partial = people.filter((p) => { const parts = fold(p.name).split(" "); return words.every((w) => parts.some((x) => x.startsWith(w))); });
  const hits = exact.length ? exact : partial;
  if (hits.length === 1) return { ok: true, person: hits[0] };
  const list = (hits.length ? hits : people).slice(0, 15).map((p) => promptText(p.name, 60)).join(", ");
  return {
    ok: false,
    message: hits.length ? `Several colleagues match "${promptText(name, 60)}": ${list}. Ask which one.` : `Nobody called "${promptText(name, 60)}" is in this workspace. Colleagues: ${list}.`,
  };
}

/** One row by its id or its title: exact first, then the only one containing the words. */
export function findByTitle<T extends { id: string; title: string }>(wanted: string, rows: readonly T[]): { ok: true; row: T } | { ok: false; several: string[] } {
  const q = fold(wanted);
  const byId = rows.find((r) => r.id.toLowerCase() === q);
  if (byId) return { ok: true, row: byId };
  const exact = rows.filter((r) => fold(r.title) === q);
  const hits = exact.length ? exact : rows.filter((r) => fold(r.title).includes(q));
  if (hits.length === 1) return { ok: true, row: hits[0] };
  return { ok: false, several: hits.slice(0, 8).map((r) => r.title.slice(0, 120)) };
}
