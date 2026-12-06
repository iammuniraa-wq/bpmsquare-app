import { describe, expect, it, vi } from "vitest";
import { D365Client, D365DeadlineError } from "./d365/odata";
import { SapClient, SapDeadlineError } from "./sap_s4/odata";

// A scheduled run gives each workspace a deadline. A slow or throttling ERP must not be waited for beyond it.

const throttled = () => new Response("{}", { status: 429, headers: { "retry-after": "60" } });
const never = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
  init.signal!.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
});

const d365 = (opts: ConstructorParameters<typeof D365Client>[2]) => new D365Client("https://org.crm.dynamics.com/api/data/v9.2", async () => "Bearer x", opts);
const sap = (opts: ConstructorParameters<typeof SapClient>[2]) => new SapClient("https://my1.s4hana.ondemand.com/sap/opu/odata/sap/API_BUSINESS_PARTNER", async () => ({}), opts);

describe("the ERP clients stop at the caller's deadline", () => {
  it("does not sleep out a Retry-After that ends after it", async () => {
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn(async () => throttled());
    await expect(d365({ deadline: Date.now() + 5_000, fetch, sleep }).get("accounts")).rejects.toBeInstanceOf(D365DeadlineError);
    await expect(sap({ deadline: Date.now() + 5_000, fetch, sleep }).get("A_BusinessPartner")).rejects.toBeInstanceOf(SapDeadlineError);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("cuts a read that does not answer", async () => {
    const started = Date.now();
    await expect(d365({ deadline: Date.now() + 80, fetch: never }).get("accounts")).rejects.toBeInstanceOf(D365DeadlineError);
    await expect(sap({ deadline: Date.now() + 80, fetch: never }).get("A_BusinessPartner")).rejects.toBeInstanceOf(SapDeadlineError);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("asks nothing once the time is up", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    await expect(d365({ deadline: Date.now() - 1, fetch }).get("accounts")).rejects.toBeInstanceOf(D365DeadlineError);
    await expect(sap({ deadline: Date.now() - 1, fetch }).get("A_BusinessPartner")).rejects.toBeInstanceOf(SapDeadlineError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not start a write that could not be given its full time", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    await expect(d365({ deadline: Date.now() + 5_000, fetch }).create("accounts", {})).rejects.toBeInstanceOf(D365DeadlineError);
    expect(fetch).not.toHaveBeenCalled();
  });
});
