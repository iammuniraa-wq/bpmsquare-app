import { describe, expect, it } from "vitest";
import { isSend, watchRefusedSends } from "./refusedSend";

const ID = "o1";
const answer = (status: number) => (async () => new Response(null, { status })) as typeof fetch;

describe("a refused send", () => {
  it("is a write to this tender's bid, sends, interactions or stage", () => {
    for (const path of ["", "/tender/bids", "/tender/bids/sends", "/tender/interactions"]) {
      expect(isSend(`/api/opportunities/${ID}${path}`, path ? "POST" : "PATCH", ID), path).toBe(true);
    }
    expect(isSend(`https://x.invalid/api/opportunities/${ID}/tender/bids?a=1`, "post", ID)).toBe(true);
    expect(isSend(`/api/opportunities/${ID}/tender/bids`, "GET", ID)).toBe(false);
    expect(isSend(`/api/opportunities/other/tender/bids`, "POST", ID)).toBe(false);
    expect(isSend(`/api/opportunities/${ID}/technical/submission`, "POST", ID)).toBe(false);
  });

  it("is told only for a 409, with the answer left as it was", async () => {
    for (const [status, told] of [[409, 1], [201, 0], [422, 0]] as const) {
      const target = { fetch: answer(status) };
      let calls = 0;
      watchRefusedSends(target, ID, () => { calls += 1; });
      const res = await target.fetch(`/api/opportunities/${ID}/tender/bids/sends`, { method: "POST" });
      expect(res.status).toBe(status);
      expect(calls).toBe(told);
    }
  });

  it("stops watching, and leaves a later wrapper in place", async () => {
    const original = answer(409);
    const target = { fetch: original };
    let calls = 0;
    watchRefusedSends(target, ID, () => { calls += 1; })();
    expect(target.fetch).toBe(original);

    const stop = watchRefusedSends(target, ID, () => { calls += 1; });
    const mine = target.fetch;
    const later = ((input, init) => mine(input, init)) as typeof fetch;
    target.fetch = later;
    stop();
    expect(target.fetch).toBe(later);
    await target.fetch(`/api/opportunities/${ID}/tender/bids`, { method: "POST" });
    expect(calls).toBe(0);
  });
});
