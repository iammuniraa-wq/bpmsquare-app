import { describe, expect, it } from "vitest";
import { DEFAULT_TENDER_STAGES } from "@/lib/constants";
import { RICH_TENDER_FACTS, richTenderBar, richTenderClient, richTenderPrimary, richTenderReference, richTenderTone } from "./richHeader";
import { tenderPrimary } from "./headerAction";
import { tenderSteps, type StepFacts } from "./steps";
import { RICH_OUTCOME_LABEL, RICH_TENDER_COPY } from "./richCopy";
import { RICH_TENDER_TAB_ORDER, resolveRichTenderTab, type RichTenderTabId } from "./tabs";

const facts = (over: Partial<StepFacts> = {}): StepFacts => ({
  stage: "estimating", outcome: "open", bids: 0, approvedGo: true, canEdit: true, project: null,
  hasBoq: true, boqLines: 40, unpriced: 0, stale: 0, decisionStanding: "go", closingAt: null, projectId: null, ...over,
});
const primary = (over: Partial<StepFacts> = {}) => {
  const f = facts(over);
  return richTenderPrimary({ tenderButton: tenderPrimary(f), next: tenderSteps(f).next, unpriced: f.unpriced });
};

describe("the stage bar", () => {
  it("has 6 segments and names the current stage for each open stage", () => {
    const names = ["Received", "Bid/No-bid", "Estimating", "Submitted", "Clarifications"];
    ["received", "bid_no_bid", "estimating", "submitted", "clarifications"].forEach((s, i) => {
      const b = richTenderBar(s);
      expect(b.labels).toHaveLength(6);
      expect(b.current).toBe(i);
      expect(b.labels[i]).toBe(names[i]);
      expect(b.allDone).toBe(false);
    });
  });
  it("puts a closed tender on the last segment, named by its result", () => {
    expect(richTenderBar("awarded", "Awarded")).toMatchObject({ current: 5, allDone: true });
    expect(richTenderBar("awarded", "Awarded").labels[5]).toBe("Awarded");
    expect(richTenderBar("bid_lost", "Lost")).toMatchObject({ current: 5, allDone: false });
    expect(richTenderBar("no_bid", "No-bid").labels[5]).toBe("No-bid");
  });
  it("reads an unknown stage as the first", () => {
    expect(richTenderBar("custom").current).toBe(0);
  });
  it("has one tone for every real stage", () => {
    for (const s of DEFAULT_TENDER_STAGES) expect(richTenderTone(s.value)).toBeTruthy();
    expect(richTenderTone("awarded")).toBe("green");
    expect(richTenderTone("bid_lost")).toBe("red");
  });
});

describe("the one primary button", () => {
  it("Received: Propose bid decision", () => {
    expect(primary({ stage: "received", approvedGo: null, decisionStanding: null })).toMatchObject({ kind: "header", label: "Propose bid decision" });
  });
  it("a waiting proposal: Review bid decision", () => {
    expect(primary({ stage: "bid_no_bid", proposalPending: true, approvedGo: false })).toMatchObject({ kind: "header", label: "Review bid decision" });
  });
  it("Bid/No-bid, no go yet: Propose bid decision", () => {
    expect(primary({ stage: "bid_no_bid", approvedGo: false, decisionStanding: null })).toMatchObject({ kind: "header", label: "Propose bid decision" });
  });
  it("Bid/No-bid with an approved go, no BOQ: Add the BOQ", () => {
    expect(primary({ stage: "bid_no_bid", hasBoq: false, boqLines: 0 })).toMatchObject({ kind: "tab", tab: "boq", label: "Add the BOQ" });
  });
  it("Estimating, no BOQ: Add the BOQ", () => {
    expect(primary({ hasBoq: false, boqLines: 0 })).toMatchObject({ kind: "tab", tab: "boq", label: "Add the BOQ", openAdd: true });
  });
  it("Estimating, unpriced lines: Price N lines, filtered to Unpriced", () => {
    expect(primary({ unpriced: 28 })).toMatchObject({ kind: "tab", tab: "boq", filter: "unpriced", label: "Price 28 lines" });
    expect(primary({ unpriced: 1 })).toMatchObject({ label: "Price 1 line" });
  });
  it("Estimating, all priced: Go to Bid", () => {
    expect(primary({})).toMatchObject({ kind: "tab", tab: "bid", label: "Go to Bid" });
    expect(richTenderPrimary({ tenderButton: null, next: { primary: { kind: "tab", tab: "bid", label: "x", guide: "g" } } as never, unpriced: 0, bidTab: "Submission" })).toMatchObject({ label: "Go to Submission" });
  });
  it("Submitted and Clarifications: Record the outcome", () => {
    expect(primary({ stage: "submitted", bids: 1 })).toMatchObject({ kind: "header", label: "Record the outcome" });
    expect(primary({ stage: "clarifications", bids: 1 })).toMatchObject({ kind: "header", label: "Record the outcome" });
  });
  it("Awarded: create or open the contract project", () => {
    expect(primary({ stage: "awarded", outcome: "won", project: { existing: false, canCreate: true } })).toMatchObject({ kind: "header", label: "Create contract project" });
    expect(primary({ stage: "awarded", outcome: "won", project: { existing: true, canCreate: true }, projectId: "p1" })).toMatchObject({ kind: "header", label: "Open contract project" });
  });
  it("Lost and No-bid: none", () => {
    expect(primary({ stage: "bid_lost", outcome: "lost" })).toBeNull();
    expect(primary({ stage: "no_bid", outcome: "dropped" })).toBeNull();
  });
});

describe("the key facts and reference", () => {
  it("are four, in the phone order (bid ends, decision, client, value)", () => {
    expect([...RICH_TENDER_FACTS]).toEqual(["closing", "decision", "client", "value"]);
  });
  it("the client is the issuer account, else the issuer, else the account", () => {
    expect(richTenderClient({ issuerAccount: { id: "a", name: "Aramco" }, issuerName: "X", accountName: "Y" })).toEqual({ name: "Aramco", accountId: "a" });
    expect(richTenderClient({ issuerAccount: null, issuerName: " Ministry ", accountName: "Y" })).toEqual({ name: "Ministry", accountId: null });
    expect(richTenderClient({ issuerAccount: null, issuerName: null, accountName: "Y" })).toEqual({ name: "Y", accountId: null });
  });
  it("the reference is our ref then the tender number", () => {
    expect(richTenderReference("OPP-1", "ARB-4")).toBe("OPP-1 · ARB-4");
    expect(richTenderReference("OPP-1", null)).toBe("OPP-1");
  });
});

describe("the Rich tabs", () => {
  // A tender without the technical bid module has no bid plan, breakdown or technical tab.
  const technical: RichTenderTabId[] = ["overview", "breakdown", "technical"];
  const every: RichTenderTabId[] = [...RICH_TENDER_TAB_ORDER];
  const all = every.filter((t) => !technical.includes(t));
  it("are eight, the work first; the technical bid module adds three", () => {
    expect(every).toEqual(["overview", "breakdown", "boq", "costing", "technical", "bid", "room", "competitors", "related", "activity", "details"]);
    expect(all).toEqual(["boq", "costing", "bid", "room", "competitors", "related", "activity", "details"]);
  });
  it("open on the BOQ, or on Bid once closed", () => {
    expect(resolveRichTenderTab(undefined, all)).toBe("boq");
    expect(resolveRichTenderTab(undefined, all, true)).toBe("bid");
  });
  it("open a technical tender on its bid plan, and Overview then means the plan", () => {
    expect(resolveRichTenderTab(undefined, every, false, "overview")).toBe("overview");
    expect(resolveRichTenderTab("overview", every)).toBe("overview");
    expect(resolveRichTenderTab("technical", every)).toBe("technical");
    expect(resolveRichTenderTab("boq", ["overview", "technical", "bid", "details"])).toBe("overview");
  });
  it("send old names to their new home", () => {
    expect(resolveRichTenderTab("overview", all)).toBe("details");
    expect(resolveRichTenderTab("interactions", all)).toBe("activity");
    expect(resolveRichTenderTab("history", all)).toBe("activity");
    expect(resolveRichTenderTab("lines", all)).toBe("boq");
    expect(resolveRichTenderTab("quotes", all)).toBe("bid");
  });
  it("fall back to the BOQ for a tab the tender does not have", () => {
    expect(resolveRichTenderTab("costing", all.filter((t) => t !== "costing"))).toBe("boq");
    expect(resolveRichTenderTab("room", all.filter((t) => t !== "room"))).toBe("boq");
  });
});

describe("the Rich words", () => {
  it("rename the confusing ones and never say deal for a tender", () => {
    expect(RICH_OUTCOME_LABEL.dropped).toBe("Withdrawn");
    expect(RICH_TENDER_COPY.files).toBe("Files");
    expect(RICH_TENDER_COPY.agreed).toBe("Agreed");
    for (const [k, v] of Object.entries(RICH_TENDER_COPY)) {
      if (k === "dealSection") continue; // the Details section that holds the deal record fields
      expect(v).not.toMatch(/\bdeal\b/i);
      expect(v).not.toMatch(/Interactions|Documents we send/);
    }
  });
});
