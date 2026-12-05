import { afterEach, describe, expect, it, vi } from "vitest";

// Only a few browsers run at once in the shared process, a few more wait, and the rest are told it is busy.

let open = 0;
let most = 0;
const finish: (() => void)[] = [];

vi.mock("puppeteer", () => ({
  launch: async () => {
    most = Math.max(most, ++open);
    return {
      newPage: async () => ({
        goto: () => new Promise((resolve) => finish.push(() => resolve({ ok: () => true }))),
        pdf: async () => new Uint8Array([37]),
      }),
      close: async () => { open--; },
    };
  },
}));

const { renderPdf, PdfBusyError, PDF_LIMITS } = await import("./renderPdf");

const margin = { top: "0", bottom: "0", left: "0", right: "0" };
const print = (host: string) =>
  renderPdf({ source: { kind: "url", url: `https://${host}/p` }, margin, settle: false })
    .then(() => "ok", (e) => (e instanceof PdfBusyError ? "busy" : "other"));
const tick = () => new Promise((done) => setTimeout(done, 20));

// Renders are started and finished one at a time: the test runner can miss a mock when the same module is first
// imported twice at the same moment.
async function fill() {
  const first = print("a.test");
  await vi.waitFor(() => expect(finish).toHaveLength(1), { timeout: 5_000 });
  const second = print("a.test");
  await vi.waitFor(() => expect(finish).toHaveLength(2), { timeout: 5_000 });
  return [first, second];
}
const drain = async () => {
  for (let i = 0; i < 20; i++) { finish.shift()?.(); await tick(); }
};
const defaults = { ...PDF_LIMITS };
afterEach(() => { Object.assign(PDF_LIMITS, defaults); finish.length = 0; most = 0; });

describe("the browser limit", () => {
  it("runs two at once, holds a bounded line and refuses the rest, one site never taking the whole line", async () => {
    const running = await fill();
    const queued = Array.from({ length: PDF_LIMITS.waitingPerSite + 2 }, () => print("a.test"));
    const other = print("b.test");
    await tick();
    expect(most).toBe(PDF_LIMITS.running);
    await drain();
    const done = await Promise.all([...running, ...queued]);
    expect(done.filter((r) => r === "ok")).toHaveLength(PDF_LIMITS.running + PDF_LIMITS.waitingPerSite);
    expect(done.filter((r) => r === "busy")).toHaveLength(2);
    expect(await other).toBe("ok");
    expect(most).toBe(PDF_LIMITS.running);
    expect(open).toBe(0);
  }, 30_000);

  it("stops waiting after the wait limit", async () => {
    PDF_LIMITS.waitMs = 30;
    const running = await fill();
    expect(await print("a.test")).toBe("busy");
    await drain();
    expect(await Promise.all(running)).toEqual(["ok", "ok"]);
  }, 30_000);

  it("closes a render that never finishes and gives its turn to the next", async () => {
    PDF_LIMITS.renderMs = 200;
    expect(await print("a.test")).toBe("busy");
    expect(await print("a.test")).toBe("busy");
    expect(await print("a.test")).toBe("busy");
    expect(open).toBe(0);
    PDF_LIMITS.renderMs = defaults.renderMs;
    finish.length = 0;
    const next = print("a.test");
    await vi.waitFor(() => expect(finish).toHaveLength(1), { timeout: 5_000 });
    await drain();
    expect(await next).toBe("ok");
  }, 30_000);
});
