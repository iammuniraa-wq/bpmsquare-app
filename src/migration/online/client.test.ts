import { describe, expect, it } from "vitest";
import { OnlineError } from "../contract";
import type { FetchLike } from "../contract";
import { bcSource } from "../sources/bc";
import { foSource } from "../sources/fo";
import { checkConfig, createOnlineClient, errorLine } from "./client";

type Call = { url: string; init?: RequestInit };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const token = (n = 1, expires = 3600): Response => json({ access_token: `tok-${n}`, expires_in: expires });

const FO = { url: "https://acme-uat.sandbox.operations.dynamics.com", directory_id: "11111111-2222-3333-4444-555555555555", client_id: "app" };
const BC = { url: "Production", directory_id: "contoso.com", client_id: "app" };
const secrets = { client_secret: "s3cret-value" };

function rig(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => { calls.push({ url, init }); return handler({ url, init }, calls.length); };
  return { calls, fetch };
}
const bearer = (c: Call): string | undefined => (c.init?.headers as Record<string, string>)?.authorization;
const tokens = (calls: Call[]): number => calls.filter((c) => c.url.includes("login.microsoftonline.com")).length;

describe("sign-in", () => {
  it("asks the v2.0 token endpoint with the resource scope and reuses the token", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ value: [] })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await client.get("/data/Customers");
    await client.get("/data/Vendors");
    expect(tokens(r.calls)).toBe(1);
    expect(r.calls[0].url).toBe("https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token");
    const body = new URLSearchParams(String(r.calls[0].init?.body));
    expect(body.get("scope")).toBe("https://acme-uat.sandbox.operations.dynamics.com/.default");
    expect(body.get("grant_type")).toBe("client_credentials");
    expect(bearer(r.calls[1])).toBe("Bearer tok-1");
  });

  it("uses the Business Central scope and base", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ value: [] })));
    const client = await createOnlineClient({ product: "bc", config: BC, secrets, fetch: r.fetch });
    expect(new URLSearchParams(String(r.calls[0].init?.body)).get("scope")).toBe("https://api.businesscentral.dynamics.com/.default");
    expect(client.base).toBe("https://api.businesscentral.dynamics.com/v2.0/Production");
    await client.get("/api/v2.0/companies");
    expect(r.calls[1].url).toBe("https://api.businesscentral.dynamics.com/v2.0/Production/api/v2.0/companies");
  });

  it("signs in again shortly before the token ends", async () => {
    let t = 1_000_000;
    let n = 0;
    const r = rig((c) => (c.url.includes("login.") ? token(++n, 600) : json({ value: [] })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, now: () => new Date(t) });
    t += 400_000;
    await client.get("/data/A");
    expect(tokens(r.calls)).toBe(1);
    t += 100_000;
    await client.get("/data/A");
    expect(tokens(r.calls)).toBe(2);
    expect(bearer(r.calls.at(-1)!)).toBe("Bearer tok-2");
  });

  it("signs in once more after a 401, then gives up", async () => {
    let n = 0;
    const r = rig((c) => (c.url.includes("login.") ? token(++n) : bearer(c) === "Bearer tok-2" ? json({ value: [1] }) : json({ error: { message: "expired" } }, 401)));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(client.get("/data/A")).resolves.toEqual({ value: [1] });
    const always = rig((c) => (c.url.includes("login.") ? token() : json({ error: { message: "denied" } }, 401)));
    const c2 = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: always.fetch });
    await expect(c2.get("/data/A")).rejects.toMatchObject({ status: 401, retryable: false });
    expect(tokens(always.calls)).toBe(2);
  });

  it("explains a failed sign-in without the secret", async () => {
    const r = rig(() => json({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret s3cret-value provided." }, 401));
    const e = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(OnlineError);
    expect((e as OnlineError).message).toContain("AADSTS7000215");
    expect((e as OnlineError).message).not.toContain("s3cret-value");
  });
});

describe("retries and errors", () => {
  it("waits for Retry-After on 429 and tries again", async () => {
    const waits: number[] = [];
    let n = 0;
    const r = rig((c) => (c.url.includes("login.") ? token() : ++n === 1 ? json({}, 429, { "retry-after": "2" }) : json({ ok: true })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, sleep: async (ms) => { waits.push(ms); } });
    await expect(client.get("/data/A")).resolves.toEqual({ ok: true });
    expect(waits).toEqual([2000]);
  });

  it("ends with a retryable error when the wait is longer than the time limit", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ error: { message: "slow down" } }, 429, { "retry-after": "120" })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, sleep: async () => {} });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 429, retryable: true });
  });

  it("hands a 429 on with its Retry-After when the client is paced", async () => {
    let n = 0;
    const r = rig((c) => (c.url.includes("login.") ? token() : (n += 1, json({ error: { message: "slow down" } }, 429, { "retry-after": "45" }))));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, sleep: async () => {}, retryOn429: false });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 429, retryable: true, retryAfter: 45 });
    expect(n).toBe(1);
  });

  it("keeps the Retry-After on the error when the wait is too long", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({}, 429, { "retry-after": "120" })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, sleep: async () => {} });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 429, retryAfter: 120 });
  });

  it("retries 5xx a few times, then reports it as retryable", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ error: { message: "boom" } }, 503)));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch, sleep: async () => {}, retryBudgetMs: 60_000 });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 503, retryable: true });
    expect(r.calls.filter((c) => c.url.includes("/data/A")).length).toBe(4);
  });

  it("does not retry a 400", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ error: { message: "bad column" } }, 400)));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 400, retryable: false, message: "bad column" });
    expect(r.calls.length).toBe(2);
  });

  it("turns a network failure into a retryable error", async () => {
    let first = true;
    const fetch: FetchLike = async (url) => { if (url.includes("login.")) return token(); if (first) { first = false; } throw new Error("socket hang up"); };
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch, sleep: async () => {} });
    await expect(client.get("/data/A")).rejects.toMatchObject({ retryable: true });
  });

  it("reads the inner message first and cuts at 300 characters", () => {
    expect(errorLine(JSON.stringify({ error: { message: "An exception occurred", innererror: { message: "Account 1100 is blocked" } } }), 400)).toBe("Account 1100 is blocked");
    const long = errorLine(JSON.stringify({ error: { message: "x".repeat(900) } }), 400);
    expect(long.length).toBeLessThanOrEqual(300);
    expect(errorLine("<html>oops</html>", 502)).toBe("The system answered with status 502.");
    expect(errorLine(JSON.stringify({ error: { message: "Bearer abc.def.ghi failed" } }), 400)).toBe("Bearer *** failed");
  });
});

describe("allow list", () => {
  it("checks the connection data", () => {
    expect(checkConfig("fo", FO)).toBeNull();
    expect(checkConfig("fo", { ...FO, url: "https://evil.example.com" })).not.toBeNull();
    expect(checkConfig("fo", { ...FO, url: "https://x.sandbox.operations.eu.dynamics.com" })).toBeNull();
    expect(checkConfig("fo", { ...FO, url: "https://x.cloudax.dynamics.com" })).toBeNull();
    expect(checkConfig("fo", { ...FO, url: "http://x.operations.dynamics.com" })).not.toBeNull();
    expect(checkConfig("fo", { ...FO, url: "https://operations.dynamics.com.evil.io" })).not.toBeNull();
    expect(checkConfig("bc", BC)).toBeNull();
    expect(checkConfig("bc", { ...BC, url: "../x" })).not.toBeNull();
    expect(checkConfig("bc", { ...BC, directory_id: "a/b" })).not.toBeNull();
  });

  it("refuses another host and signs nothing for it", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({})));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(client.get("https://evil.example.com/data/A")).rejects.toThrow(/not allowed/);
    await expect(client.get("https://other.operations.dynamics.com/data/A")).rejects.toThrow(/not allowed/);
    await expect(client.getBytes("https://evil.blob.core.windows.net.evil.io/x", { signed: true })).rejects.toThrow(/not allowed/);
    expect(r.calls.length).toBe(1);
  });

  it("sends no bearer token to a signed storage address, and only to those", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : new Response(new Uint8Array([1, 2, 3]))));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await client.putBytes("https://acct.blob.core.windows.net/c/p.zip?sig=abc", new Uint8Array([9]), { contentType: "application/zip", signed: true, method: "PUT", headers: { "x-ms-blob-type": "BlockBlob" } });
    const put = r.calls.at(-1)!;
    expect(bearer(put)).toBeUndefined();
    expect(put.init?.method).toBe("PUT");
    await expect(client.getBytes("https://acct.blob.core.windows.net/c/p.zip?sig=abc", { signed: false })).rejects.toThrow(/not allowed/);
    const bytes = await client.getBytes("https://acct.blob.core.windows.net/c/p.zip?sig=abc", { signed: true });
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(bearer(r.calls.at(-1)!)).toBeUndefined();
  });

  it("does not follow a redirect", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : new Response(null, { status: 302, headers: { location: "https://evil.example.com" } })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(client.get("/data/A")).rejects.toMatchObject({ status: 302 });
    expect((r.calls.at(-1)!.init as RequestInit).redirect).toBe("manual");
  });
});

describe("F&O source", () => {
  const base = FO.url;
  it("pages with the server's own link and filters on the company", async () => {
    const r = rig((c) => {
      if (c.url.includes("login.")) return token();
      if (c.url.includes("page2")) return json({ value: [{ CustomerAccount: "C2" }] });
      return json({ value: [{ CustomerAccount: "C1", OrganizationName: "One", extra: { nested: 1 } }], "@odata.nextLink": `${base}/data/CustomersV3?page2` });
    });
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const first = await foSource.read(client, "customers", { company: "usmf", cutover: null, cursor: null });
    const url = decodeURIComponent(r.calls[1].url);
    expect(url).toContain("/data/CustomersV3?cross-company=true&$filter=dataAreaId eq 'usmf'&$select=CustomerAccount,OrganizationName");
    expect(first.rows[0]).toMatchObject({ CustomerAccount: "C1", OrganizationName: "One" });
    expect(first.rows[0]).not.toHaveProperty("extra");
    expect(first.next).toBe(`${base}/data/CustomersV3?page2`);
    const second = await foSource.read(client, "customers", { company: "usmf", cutover: null, cursor: first.next });
    expect(second.rows).toHaveLength(1);
    expect(second.next).toBeNull();
  });

  it("refuses a paging link to another host", async () => {
    const r = rig((c) => (c.url.includes("login.") ? token() : json({ value: [] })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(foSource.read(client, "customers", { company: "usmf", cutover: null, cursor: "https://evil.example.com/next" })).rejects.toThrow(/not allowed/);
  });

  it("lists companies with their currency and returns nothing for balances", async () => {
    const r = rig((c) => {
      if (c.url.includes("login.")) return token();
      if (c.url.includes("/data/LegalEntities")) return json({ value: [{ LegalEntityId: "USMF", Name: "Contoso US" }] });
      return json({ value: [{ PrimaryForLegalEntity: "USMF", AccountingCurrency: "USD" }] });
    });
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    expect(await foSource.companies(client)).toEqual([{ code: "USMF", name: "Contoso US", currency: "USD" }]);
    expect(await foSource.read(client, "ledger_balances", { company: "USMF", cutover: null, cursor: null })).toEqual({ rows: [], next: null });
    expect(await foSource.total(client, "debit", { company: "USMF", cutover: null })).toBeNull();
  });
});

describe("Business Central source", () => {
  const companiesBody = { value: [{ id: "c-1", name: "CRONUS", displayName: "CRONUS International" }] };
  const handler = (c: Call): Response => {
    if (c.url.includes("login.")) return token();
    const u = decodeURIComponent(c.url);
    if (u.endsWith("/companies?$select=id,name")) return json(companiesBody);
    if (u.includes("/companyInformation")) return json({ value: [{ currencyCode: "GBP" }] });
    if (u.includes("/paymentTerms")) return json({ value: [{ id: "t-1", code: "30D" }] });
    if (u.includes("/unitsOfMeasure") || u.includes("/dimensions?")) return json({ value: [] });
    if (u.includes("/customers?")) return json({ value: [{ number: "10000", displayName: "Adatum", addressLine1: "1 Road", city: "Leeds", paymentTermsId: "t-1", currencyCode: "", blocked: " " }], "@odata.nextLink": "https://api.businesscentral.dynamics.com/v2.0/Production/api/v2.0/companies(c-1)/customers?$skiptoken=2" });
    if (u.includes("/salesOrders?")) return json({ value: [{ number: "SO1", customerNumber: "10000", salesOrderLines: [
      { sequence: 10000, lineType: "Item", lineObjectNumber: "1000", description: "Bike", quantity: 5, shippedQuantity: 2, unitPrice: 10, discountPercent: 0, unitOfMeasureCode: "PCS" },
      { sequence: 20000, lineType: "Item", lineObjectNumber: "1001", quantity: 1, shippedQuantity: 1, unitPrice: 5 }] }] });
    if (u.includes("/trialBalance")) return json({ value: [{ number: "1000", accountType: "Posting", balanceAtDateDebit: 100, balanceAtDateCredit: 30 }, { number: "2000", accountType: "Posting", balanceAtDateDebit: 0, balanceAtDateCredit: 70 }, { number: "9", accountType: "Total", balanceAtDateDebit: 5, balanceAtDateCredit: 0 }] });
    return json({ value: [] });
  };

  it("finds the company by name and reads customers with their payment terms", async () => {
    const r = rig(handler);
    const client = await createOnlineClient({ product: "bc", config: BC, secrets, fetch: r.fetch });
    const res = await bcSource.read(client, "customers", { company: "CRONUS", cutover: null, cursor: null });
    expect(res.rows[0]).toMatchObject({ number: "10000", paymentTerms: "30D", currencyCode: "GBP", address: "1 Road", isBlocked: false });
    expect(res.next).toContain("$skiptoken=2");
    expect(decodeURIComponent(r.calls.at(-1)!.url)).toContain("/api/v2.0/companies(c-1)/customers?$select=");
  });

  it("flattens order lines to what is still open", async () => {
    const r = rig(handler);
    const client = await createOnlineClient({ product: "bc", config: BC, secrets, fetch: r.fetch });
    const res = await bcSource.read(client, "sales_order_lines", { company: "CRONUS", cutover: null, cursor: null });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ orderNumber: "SO1", itemNumber: "1000", openQuantity: 3, sequence: 10000 });
  });

  it("builds balances and control totals from the trial balance at the cutover", async () => {
    const r = rig(handler);
    const client = await createOnlineClient({ product: "bc", config: BC, secrets, fetch: r.fetch });
    const res = await bcSource.read(client, "ledger_balances", { company: "CRONUS", cutover: "2025-12-31", cursor: null });
    expect(res.rows).toEqual([{ number: "1000", debit: 70, credit: 0 }, { number: "2000", debit: 0, credit: 70 }]);
    expect(decodeURIComponent(r.calls.at(-1)!.url)).toContain("dateFilter le 2025-12-31");
    expect(await bcSource.total(client, "debit", { company: "CRONUS", cutover: "2025-12-31" })).toBe(70);
    expect(await bcSource.total(client, "credit", { company: "CRONUS", cutover: "2025-12-31" })).toBe(70);
    expect(await bcSource.total(client, "bank", { company: "CRONUS", cutover: null })).toBeNull();
  });

  it("lists companies with their currency", async () => {
    const r = rig((c) => (c.url.includes("/companies?") ? json(companiesBody) : handler(c)));
    const client = await createOnlineClient({ product: "bc", config: BC, secrets, fetch: r.fetch });
    expect(await bcSource.companies(client)).toEqual([{ code: "CRONUS", name: "CRONUS International", currency: "GBP" }]);
  });
});
