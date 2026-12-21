import { describe, expect, it } from "vitest";
import { OnlineError } from "../contract";
import type { OnlineClient } from "../contract";
import { paced } from "./pace";

function fake(script: (n: number) => unknown) {
  let n = 0;
  const log: number[] = [];
  const client = {
    product: "fo", base: "https://x",
    get: async () => { n += 1; log.push(clock.t); const r = script(n); if (r instanceof Error) throw r; return r; },
    post: async () => ({}), patch: async () => ({}), putBytes: async () => undefined, getBytes: async () => new Uint8Array(),
  } as unknown as OnlineClient;
  return { client, log };
}
const clock = { t: 0 };
const opts = () => ({ now: () => clock.t, sleep: async (ms: number) => { clock.t += ms; } });

describe("paced", () => {
  it("leaves at least a second between two requests", async () => {
    clock.t = 10_000;
    const f = fake(() => ({}));
    const p = paced(f.client, opts());
    await Promise.all([p.client.get("/a"), p.client.get("/b"), p.client.get("/c")]);
    expect(f.log).toEqual([10_000, 11_000, 12_000]);
  });
  it("runs one request at a time, in order", async () => {
    clock.t = 0;
    const order: string[] = [];
    const client = { product: "fo", base: "", get: async (path: string) => { order.push(`start ${path}`); await Promise.resolve(); order.push(`end ${path}`); return {}; } } as unknown as OnlineClient;
    const p = paced(client, opts());
    await Promise.all([p.client.get("/a"), p.client.get("/b")]);
    expect(order).toEqual(["start /a", "end /a", "start /b", "end /b"]);
  });
  it("waits as long as D365 asked after a 429, and refuses to send before that", async () => {
    clock.t = 0;
    const f = fake((n) => (n === 1 ? new OnlineError("slow down", 429, true, 12) : {}));
    const p = paced(f.client, opts());
    await expect(p.client.get("/a")).rejects.toMatchObject({ status: 429, retryAfter: 12 });
    expect(p.notBefore()).toBe(12_000);
    clock.t = 5000;
    await expect(p.client.get("/b")).rejects.toMatchObject({ status: 429, retryable: true, retryAfter: 7 });
    expect(f.log).toHaveLength(1);
    clock.t = 12_000;
    await expect(p.client.get("/c")).resolves.toEqual({});
    expect(p.notBefore()).toBeNull();
  });
  it("waits 30 seconds when D365 gave no number", async () => {
    clock.t = 0;
    const f = fake((n) => (n === 1 ? new OnlineError("slow down", 429, true) : {}));
    const p = paced(f.client, opts());
    await expect(p.client.get("/a")).rejects.toMatchObject({ retryAfter: 30 });
    expect(p.notBefore()).toBe(30_000);
  });
  it("lets other errors through without a wait", async () => {
    clock.t = 0;
    const f = fake(() => new OnlineError("bad", 400));
    const p = paced(f.client, opts());
    await expect(p.client.get("/a")).rejects.toMatchObject({ status: 400 });
    expect(p.notBefore()).toBeNull();
  });
});
