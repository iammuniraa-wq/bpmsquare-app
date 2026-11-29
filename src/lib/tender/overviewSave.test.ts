import { describe, expect, it } from "vitest";
import { changedKeys, markSaved, overviewBaseline, overviewPatches, rebaseForm, toLocalInput, type OverviewForm } from "./overviewSave";

// The one Save of the tender Overview: only what the person changed is sent, an untouched bid end date is never re-sent, a failed
// request leaves its fields unsaved, and a refresh of the page never wipes an edit.

const deal = { title: "Valves for Plant 4", description: "Supply of valves", contact_id: "", owner_id: "u1", source: "direct", team: [{ user_id: "u1", role: "sales" }] };
const tender = { tender_no: "ARB-1", issuer_name: "Saudi Aramco", issuer_account_id: "acc1", portal: "ariba", addenda_count: 2, bid_bond_amount: 96000, bid_bond_currency: "SAR", bid_bond_expiry: "2027-06-30" };
// Seconds on the stored date: the datetime-local value drops them.
const CLOSING = "2026-10-30T09:00:42.000Z";
const base = (): OverviewForm => overviewBaseline(deal, tender, toLocalInput(CLOSING));

describe("what one Save sends", () => {
  it("nothing changed: no request at all", () => {
    expect(changedKeys(base(), base())).toEqual([]);
    expect(overviewPatches(base(), base())).toEqual({ tender: null, deal: null });
  });

  it("a tender number alone goes to the tender route alone, and the untouched bid end date is not in the body", () => {
    const out = overviewPatches({ ...base(), tender_no: "ARB-2" }, base());
    expect(out.deal).toBeNull();
    expect(out.tender).toEqual({ keys: ["tender_no"], body: { tender_no: "ARB-2" } });
  });

  it("a changed bid end date is sent as an instant; set back to what it was, it is not sent", () => {
    const local = toLocalInput("2026-11-02T10:30:00.000Z");
    const out = overviewPatches({ ...base(), closing_at: local }, base());
    expect(out.tender?.body).toEqual({ closing_at: "2026-11-02T10:30:00.000Z" });
    expect(overviewPatches({ ...base(), closing_at: toLocalInput(CLOSING) }, base()).tender).toBeNull();
    expect(overviewPatches({ ...base(), closing_at: "" }, base()).tender?.body).toEqual({ closing_at: null });
  });

  it("the three blocks go in one press: tender fields in one body, deal fields in the other, each with only its changes", () => {
    const form = { ...base(), addenda_count: 3, bid_bond_currency: "", title: "New title", team: [] };
    const out = overviewPatches(form, base());
    expect(out.tender).toEqual({ keys: ["addenda_count", "bid_bond_currency"], body: { addenda_count: 3, bid_bond_currency: null } });
    expect(out.deal).toEqual({ keys: ["title", "team"], body: { title: "New title", team: [] } });
  });

  it("a guarantee amount alone does not re-send the currency or the expiry; emptied, it goes as null", () => {
    expect(overviewPatches({ ...base(), bid_bond_amount: "120000.5" }, base()).tender?.body).toEqual({ bid_bond_amount: "120000.5" });
    expect(overviewPatches({ ...base(), bid_bond_amount: "" }, base()).tender?.body).toEqual({ bid_bond_amount: null });
  });

  it("owner and team are sent only when changed (the server re-checks them against the members when they are)", () => {
    const out = overviewPatches({ ...base(), description: "x" }, base());
    expect(Object.keys(out.deal!.body)).toEqual(["description"]);
    const same = overviewPatches({ ...base(), team: [{ user_id: "u1", role: "sales" }] }, base());
    expect(same.deal).toBeNull();
    expect(overviewPatches({ ...base(), owner_id: "", contact_id: "c1" }, base()).deal?.body).toEqual({ contact_id: "c1", owner_id: null });
  });
});

describe("after a save and after a refresh", () => {
  it("the first request went through and the second failed: the tender fields are saved, the deal fields stay unsaved", () => {
    const form = { ...base(), tender_no: "ARB-2", title: "New title" };
    const patches = overviewPatches(form, base());
    const afterTender = markSaved(base(), form, patches.tender!.keys);
    expect(changedKeys(form, afterTender)).toEqual(["title"]);
    expect(overviewPatches(form, afterTender)).toEqual({ tender: null, deal: { keys: ["title"], body: { title: "New title" } } });
  });

  it("what the server made of a saved value replaces it, so nothing is left unsaved", () => {
    const form = { ...base(), tender_no: "  ARB-2 ", bid_bond_currency: "usd", bid_bond_amount: "5.005" };
    const saved = markSaved(base(), form, ["tender_no", "bid_bond_currency", "bid_bond_amount"]);
    const server = overviewBaseline(deal, { ...tender, tender_no: "ARB-2", bid_bond_currency: "USD", bid_bond_amount: 5.01 }, toLocalInput(CLOSING));
    const next = rebaseForm(form, saved, server);
    expect([next.tender_no, next.bid_bond_currency, next.bid_bond_amount]).toEqual(["ARB-2", "USD", "5.01"]);
    expect(changedKeys(next, server)).toEqual([]);
  });

  it("a refresh from another action keeps an unsaved edit and brings new server values to the untouched fields", () => {
    const form = { ...base(), issuer_name: "Aramco Overseas" };
    const server = overviewBaseline({ ...deal, owner_id: "u2" }, { ...tender, addenda_count: 5 }, toLocalInput(CLOSING));
    const next = rebaseForm(form, base(), server);
    expect(next.issuer_name).toBe("Aramco Overseas");
    expect([next.addenda_count, next.owner_id]).toEqual([5, "u2"]);
    expect(changedKeys(next, server)).toEqual(["issuer_name"]);
  });

  it("the bid end date arriving after mount is not an edit", () => {
    const beforeMount = overviewBaseline(deal, tender, "");
    const next = rebaseForm(beforeMount, beforeMount, base());
    expect(next.closing_at).toBe(toLocalInput(CLOSING));
    expect(changedKeys(next, base())).toEqual([]);
  });
});
