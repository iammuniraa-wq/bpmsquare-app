import { describe, expect, it } from "vitest";
import type { BidAction, BidFile } from "@/lib/tender/technical/types";
import { closingMove } from "./view";

const file = (id: string, addendum_no: number | null, name = `${id}.pdf`) => ({ id, kind: "client", name, doc_type: null, addendum_no, created_at: "2026-12-04T10:00:00Z" }) as BidFile;
const fact = (title: string, due_date: string, source_file_id: string, over: Partial<BidAction> = {}) =>
  ({ id: title, kind: "fact", title, detail: null, due_date, status: "suggested", source_file_id, source_quote: null, ...over }) as BidAction;

const files = [file("vol1", null), file("add1", 1)];
// The two titles the model wrote on the live sample tender.
const original = fact("Bid closing 24 December 2026, 14:00 Riyadh time", "2026-12-24", "vol1");
const moved = fact("Bid closing extended to 31 December 2026, 14:00", "2026-12-31", "add1");

describe("the closing date an addendum states", () => {
  it("is offered with its time when the tender still holds the old one", () => {
    expect(closingMove([original, moved], files, "2026-12-24")).toEqual({ day: "2026-12-31", time: "14:00", addendumNo: 1 });
  });

  it("is quiet once the tender holds it", () => {
    expect(closingMove([original, moved], files, "2026-12-31")).toBeNull();
  });

  it("ignores the original documents, dismissed lines and other deadlines", () => {
    expect(closingMove([original], files, "2026-12-20")).toBeNull();
    expect(closingMove([{ ...moved, status: "dismissed" }], files, "2026-12-24")).toBeNull();
    expect(closingMove([fact("Clarifications deadline moved to 20 December 2026", "2026-12-20", "add1"), fact("Bid validity closing date 150 days", "2027-05-30", "add1")], files, "2026-12-24")).toBeNull();
  });

  it("takes the newest addendum, and knows one by its name when no number was typed", () => {
    const more = [...files, file("add2", 2), file("x", null, "Corrigendum 3.pdf")];
    expect(closingMove([moved, fact("Tender submission deadline", "2027-01-07", "add2")], more, "2026-12-24")).toEqual({ day: "2027-01-07", time: null, addendumNo: 2 });
    expect(closingMove([fact("Closing date revised", "2027-01-10", "x")], more, "2026-12-24")?.day).toBe("2027-01-10");
  });
});
