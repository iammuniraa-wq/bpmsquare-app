// The one Save of a tender deal's Overview tab. Pure. The tab edits fields of two records (the deal and its tender block) in three
// blocks; one press sends only what the person changed. That matters on the server: a re-sent closing_at restarts the reminder
// schedule (the datetime-local round trip drops seconds, so an untouched date would not compare equal), a re-sent owner or team is
// re-checked against the workspace members, and every re-sent field is one more line the change history has to rule out.

export type OverviewTeam = { user_id: string; role: string }[];

/** What the Overview's inputs hold: text as typed, ids as "" when empty, closing_at as the value of a datetime-local input. */
export type OverviewForm = {
  tender_no: string; issuer_name: string; issuer_account_id: string; portal: string; closing_at: string;
  addenda_count: number; bid_bond_amount: string; bid_bond_currency: string; bid_bond_expiry: string;
  title: string; description: string; contact_id: string; owner_id: string; source: string; team: OverviewTeam;
};
export type OverviewKey = keyof OverviewForm;

export const OVERVIEW_TENDER_KEYS = ["tender_no", "issuer_name", "issuer_account_id", "portal", "closing_at", "addenda_count", "bid_bond_amount", "bid_bond_currency", "bid_bond_expiry"] as const satisfies readonly OverviewKey[];
export const OVERVIEW_DEAL_KEYS = ["title", "description", "contact_id", "owner_id", "source", "team"] as const satisfies readonly OverviewKey[];
const ALL_KEYS: readonly OverviewKey[] = [...OVERVIEW_TENDER_KEYS, ...OVERVIEW_DEAL_KEYS];

/** A timestamptz as the value of a datetime-local input, in the browser's own zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The form as the server has it. `closingLocal` is the bid end date already turned into the browser's zone ("" before mount). */
export function overviewBaseline(
  deal: { title: string; description: string; contact_id: string; owner_id: string; source: string; team: OverviewTeam },
  tender: { tender_no: string | null; issuer_name: string | null; issuer_account_id: string | null; portal: string | null; addenda_count: number | null; bid_bond_amount: number | null; bid_bond_currency: string | null; bid_bond_expiry: string | null },
  closingLocal: string,
): OverviewForm {
  return {
    tender_no: tender.tender_no ?? "", issuer_name: tender.issuer_name ?? "", issuer_account_id: tender.issuer_account_id ?? "", portal: tender.portal ?? "",
    closing_at: closingLocal, addenda_count: tender.addenda_count ?? 0,
    bid_bond_amount: tender.bid_bond_amount != null ? String(tender.bid_bond_amount) : "", bid_bond_currency: tender.bid_bond_currency ?? "", bid_bond_expiry: tender.bid_bond_expiry ?? "",
    title: deal.title, description: deal.description, contact_id: deal.contact_id, owner_id: deal.owner_id, source: deal.source,
    team: deal.team.map((t) => ({ user_id: t.user_id, role: t.role })),
  };
}

const same = (a: unknown, b: unknown) => a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** The fields whose value differs from the baseline. */
export function changedKeys(form: OverviewForm, base: OverviewForm): OverviewKey[] {
  return ALL_KEYS.filter((k) => !same(form[k], base[k]));
}

function wire(k: OverviewKey, form: OverviewForm): unknown {
  switch (k) {
    case "closing_at": {
      if (!form.closing_at) return null;
      const d = new Date(form.closing_at);
      // An unreadable date goes as typed, so the server answers with its own message.
      return Number.isNaN(d.getTime()) ? form.closing_at : d.toISOString();
    }
    case "addenda_count": return form.addenda_count;
    case "bid_bond_amount": return form.bid_bond_amount === "" ? null : form.bid_bond_amount;
    case "title": case "description": case "source": return form[k];
    case "team": return form.team;
    default: return form[k] || null;
  }
}

export type OverviewPatch = { keys: OverviewKey[]; body: Record<string, unknown> };

/** The request bodies of one Save: only changed fields, and no request at all for a record nothing changed on. */
export function overviewPatches(form: OverviewForm, base: OverviewForm): { tender: OverviewPatch | null; deal: OverviewPatch | null } {
  const changed = new Set(changedKeys(form, base));
  const part = (keys: readonly OverviewKey[]): OverviewPatch | null => {
    const mine = keys.filter((k) => changed.has(k));
    return mine.length === 0 ? null : { keys: mine, body: Object.fromEntries(mine.map((k) => [k, wire(k, form)])) };
  };
  return { tender: part(OVERVIEW_TENDER_KEYS), deal: part(OVERVIEW_DEAL_KEYS) };
}

/** After a request succeeded: what was sent becomes the baseline of those fields, so they stop counting as unsaved. */
export function markSaved(base: OverviewForm, sent: OverviewForm, keys: readonly OverviewKey[]): OverviewForm {
  const next = { ...base } as Record<OverviewKey, unknown>;
  for (const k of keys) next[k] = sent[k];
  return next as OverviewForm;
}

/**
 * New values arrived from the server (after a save, or after another action on the page refreshed it). A field the person has not
 * touched takes the server's value, which is also how a saved field picks up what the server made of it (trimmed text, an upper-cased
 * currency). A field with an unsaved edit keeps the edit.
 */
export function rebaseForm(form: OverviewForm, prevBase: OverviewForm, nextBase: OverviewForm): OverviewForm {
  const next = { ...form } as Record<OverviewKey, unknown>;
  for (const k of ALL_KEYS) if (same(form[k], prevBase[k])) next[k] = nextBase[k];
  return next as OverviewForm;
}
