import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_TENDER_STAGES } from "@/lib/constants";
import { resolveCurrency } from "@/lib/currency";
import { tipTextProblems } from "@/lib/infoTip";
import { buildBoard, DESK_BOARD_SHOWN, type DeskTender } from "@/lib/tenderDesk/rules";
import TenderBoard, { TENDER_BOARD_TIP } from "./TenderBoard";

const tender = (id: string, stage: string, over: Partial<DeskTender> = {}): DeskTender => ({
  id, ref: `OPP-${id}`, title: `Tender ${id}`, stage, outcome: stage === "awarded" ? "won" : stage === "bid_lost" ? "lost" : "open",
  amount: 100, probability: 10, closingAt: null, createdAt: `2026-11-${id.padStart(2, "0")}T00:00:00Z`, closedAt: null, clientName: "Harbor", clientAccountId: null, ...over,
});

describe("the tender pipeline board", () => {
  it("counts every tender, decided ones too, and drops an empty no-bid stage", () => {
    const b = buildBoard([tender("1", "awarded"), tender("2", "awarded"), tender("3", "bid_lost")], DEFAULT_TENDER_STAGES);
    expect(b.total).toBe(3);
    expect(b.lanes.find((l) => l.stage === "awarded")).toMatchObject({ count: 2, value: 200, outcome: "won" });
    expect(b.lanes.find((l) => l.stage === "estimating")).toMatchObject({ count: 0, outcome: "open" });
    expect(b.lanes.map((l) => l.stage)).not.toContain("no_bid");
  });

  it("lists open tenders first by bid end date, then the newest decided ones, six at most", () => {
    const rows = [
      tender("1", "awarded"), tender("9", "awarded"), tender("2", "estimating", { closingAt: "2026-12-20T00:00:00Z" }), tender("3", "received", { closingAt: "2026-12-02T00:00:00Z" }),
      ...["4", "5", "6", "7"].map((i) => tender(i, "bid_lost")),
    ];
    const latest = buildBoard(rows, DEFAULT_TENDER_STAGES).latest;
    expect(latest).toHaveLength(DESK_BOARD_SHOWN);
    expect(latest.slice(0, 3).map((t) => t.id)).toEqual(["3", "2", "9"]);
  });

  it("draws each stage and tender as a link, with won and lost opening their own lists", () => {
    const out = renderToStaticMarkup(createElement(TenderBoard, { board: buildBoard([tender("1", "awarded"), tender("2", "estimating")], DEFAULT_TENDER_STAGES), cur: resolveCurrency({ currency: "SAR" }) }));
    expect(out).toContain("Tender pipeline");
    expect(out).toContain("outcome=won");
    expect(out).toContain("stage=estimating");
    expect(out).toContain('aria-label="Awarded: 1 tender, SAR 100"');
    expect(out).toContain("All 2 tenders");
  });

  it("keeps its explanation behind an i", () => {
    expect(tipTextProblems(TENDER_BOARD_TIP)).toEqual([]);
  });
});
