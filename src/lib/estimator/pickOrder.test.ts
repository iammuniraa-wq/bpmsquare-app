import { describe, it, expect } from "vitest";
import { orderEstimatePicks } from "./pickOrder";

const e = (id: string, account_id: string | null, opportunity_id: string | null = null) => ({ id, account_id, opportunity_id });

describe("orderEstimatePicks", () => {
  const list = [e("a", "x"), e("b", "acc"), e("c", "y", "deal"), e("d", null), e("f", "acc", "deal"), e("g", "acc")];
  it("this deal's estimates first, then this customer's, the rest apart; order kept within each", () => {
    const r = orderEstimatePicks(list, { opportunityId: "deal", accountId: "acc" });
    expect(r.related.map((x) => x.id)).toEqual(["c", "f", "b", "g"]);
    expect(r.others.map((x) => x.id)).toEqual(["a", "d"]);
  });
  it("without a deal, the customer's come first", () => {
    const r = orderEstimatePicks(list, { accountId: "acc" });
    expect(r.related.map((x) => x.id)).toEqual(["b", "f", "g"]);
  });
  it("with no context everything is 'others'", () => {
    const r = orderEstimatePicks(list, {});
    expect(r.related).toEqual([]);
    expect(r.others).toHaveLength(6);
  });
});
