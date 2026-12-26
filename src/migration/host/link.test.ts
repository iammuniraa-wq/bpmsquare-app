import { afterEach, describe, expect, it, vi } from "vitest";
import { assertLink, readLink, resolveLink, SIGN_IN_PAGE } from "./link";

// Public and private IP literals, so no name has to be looked up.
const FILE = "https://93.184.216.34/files/customers.csv";
const answers = (...list: Response[]) => {
  const fetch = vi.fn(async () => list.shift() as Response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

describe("a link that must not be asked", () => {
  it.each([
    ["plain http", "http://93.184.216.34/a.csv", /https/],
    ["a private address", "https://10.0.0.5/a.csv", /private/],
    ["this machine", "https://127.0.0.1/a.csv", /private/],
    ["a password in the address", "https://me:secret@93.184.216.34/a.csv", /password/],
    ["another port", "https://93.184.216.34:8443/a.csv", /port/],
    ["a very long address", `https://93.184.216.34/${"a".repeat(2000)}.csv`, /too long/],
  ])("%s is refused before any request", async (_n, url, why) => {
    const fetch = answers();
    await expect(readLink(url)).rejects.toThrow(why);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the answer", () => {
  it("is the file with its name, store and host", async () => {
    answers(new Response("Name\nA\n", { headers: { "content-type": "text/csv" } }));
    const f = await readLink(FILE);
    expect(f).toMatchObject({ name: "customers.csv", store: "Web", host: "93.184.216.34" });
    expect(new TextDecoder().decode(f.bytes)).toBe("Name\nA\n");
  });
  it("refuses a redirect to a private address", async () => {
    const fetch = answers(new Response(null, { status: 302, headers: { location: "https://192.168.1.1/x.csv" } }));
    await expect(readLink(FILE)).rejects.toThrow(/private/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("refuses a web page, whatever it says it is", async () => {
    answers(new Response("<p>hello</p>", { headers: { "content-type": "text/html; charset=utf-8" } }));
    await expect(readLink(FILE)).rejects.toThrow(SIGN_IN_PAGE);
    answers(new Response("\n <!DOCTYPE html><html></html>", { headers: { "content-type": "text/csv" } }));
    await expect(readLink(FILE)).rejects.toThrow(SIGN_IN_PAGE);
    answers(new Response("no", { status: 403 }));
    await expect(readLink(FILE)).rejects.toThrow(SIGN_IN_PAGE);
  });
  it("stops at the size limit even when the length is not said", async () => {
    answers(new Response("x".repeat(50)));
    await expect(readLink(FILE, { maxBytes: 20 })).rejects.toThrow(/25 MB/);
  });
  it("gives up after the time limit", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: unknown, init: RequestInit) => new Promise((_r, no) => init.signal?.addEventListener("abort", () => no(new Error("aborted"))))));
    await expect(readLink(FILE, { timeoutMs: 20 })).rejects.toThrow(/too long/);
  });
});

describe("the stores", () => {
  const to = (u: string) => resolveLink(new URL(u)).url;
  it("rewrites Google, Dropbox and Box addresses to the download", () => {
    expect(to("https://drive.google.com/file/d/1AbCdEfGhIjKl/view?usp=sharing")).toBe("https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKl");
    expect(to("https://drive.google.com/open?id=1AbCdEfGhIjKl")).toBe("https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKl");
    expect(to("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKl/edit#gid=0")).toBe("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKl/export?format=xlsx");
    expect(to("https://docs.google.com/document/d/1AbCdEfGhIjKl/edit")).toBe("https://docs.google.com/document/d/1AbCdEfGhIjKl/export?format=docx");
    expect(to("https://www.dropbox.com/s/abc/list.xlsx?dl=0")).toBe("https://www.dropbox.com/s/abc/list.xlsx?dl=1");
    expect(to("https://app.box.com/shared/static/abc.xlsx")).toBe("https://app.box.com/shared/static/abc.xlsx");
  });
  it("says why a link cannot be read", () => {
    expect(() => to("https://app.box.com/s/abc")).toThrow(/direct link/);
    expect(() => to("https://1drv.ms/x/abc")).toThrow(/personal OneDrive/);
    expect(() => to("https://contoso.sharepoint.com/:x:/s/a/b")).toThrow(/Microsoft 365/);
    expect(() => to("https://drive.google.com/drive/folders/1AbCdEfGhIjKl")).toThrow(/folder/);
    expect(() => to("https://93.184.216.34/page")).toThrow(/must end/);
  });
  it("accepts an ordinary public link", async () => {
    await expect(assertLink(FILE)).resolves.toBeInstanceOf(URL);
  });
});
