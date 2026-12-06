import { describe, expect, it } from "vitest";
import { isOwnStoragePath, storagePathFromPublicUrl } from "./storagePath";

const T = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("isOwnStoragePath", () => {
  it.each([
    [`${T}/quote-1/0b6f.pdf`, []],
    [`${T}/rfq/r1/0b6f.xlsx`, ["rfq", "r1"]],
    [`${T}/emp-1/2026-08/ev-1.jpg`, []],
    [`${T}/face-enroll/emp-1/0b6f.jpg`, ["face-enroll"]],
    // Older case photos took their extension from the file's name, so they can hold spaces.
    [`${T}/case-1/1722500000000-abcd1234.IMG 2041`, ["case-1"]],
    [`${T}/inbox/e1/seed-site-boundary.pdf`, []],
  ])("accepts a real stored path: %s", (path, folders) => {
    expect(isOwnStoragePath(path, T, ...folders)).toBe(true);
  });

  it.each([
    ["another workspace", `${B}/quote-1/x.pdf`],
    ["a longer id that starts the same", `${T}0/quote-1/x.pdf`],
    ["climbing out", `${T}/quote-1/../../${B}/q/x.pdf`],
    ["climbing into another bucket", `${T}/q/../../../wfm/${B}/x.jpg`],
    ["a single dot segment", `${T}/./x.pdf`],
    ["an encoded climb", `${T}/q/%2e%2e/%2e%2e/${B}/x.pdf`],
    ["an encoded slash", `${T}%2f..%2f${B}/x.pdf`],
    ["a backslash", `${T}/q\\..\\..\\${B}\\x.pdf`],
    ["a tab that URL parsing drops", `${T}/q/.\t./.\t./${B}/x.pdf`],
    ["a newline", `${T}/q/.\n./x.pdf`],
    ["a leading slash", `/${T}/q/x.pdf`],
    ["a trailing slash", `${T}/q/`],
    ["an empty segment", `${T}//x.pdf`],
    ["a query cut", `${T}/q/x.pdf?download=1`],
    ["a fragment cut", `${T}/q/x.pdf#a`],
    ["only the folder", T],
    ["an empty string", ""],
  ])("refuses %s", (_what, path) => {
    expect(isOwnStoragePath(path, T)).toBe(false);
  });

  it("refuses another record's folder when one is named, and anything that is not a string", () => {
    expect(isOwnStoragePath(`${T}/quote-2/x.pdf`, T, "quote-1")).toBe(false);
    expect(isOwnStoragePath(`${T}/quote-1`, T, "quote-1")).toBe(false);
    for (const v of [null, undefined, 4, ["a"], { path: T }]) expect(isOwnStoragePath(v, T)).toBe(false);
  });

  it("refuses when the workspace or folder itself is unusable", () => {
    expect(isOwnStoragePath("/x.pdf", "")).toBe(false);
    expect(isOwnStoragePath(`${T}/a/x.pdf`, T, "")).toBe(false);
    expect(isOwnStoragePath(`${T}/../x.pdf`, T, "..")).toBe(false);
    expect(isOwnStoragePath(`${T}/a/b/x.pdf`, T, "a/b")).toBe(false);
  });

  it("is needed: URL parsing really does resolve these into another folder, and a prefix check passes them", () => {
    const base = "https://p.example/storage/v1/object/sign/order-attachments/";
    for (const climb of [`${T}/o1/../../${B}/o9/x.pdf`, `${T}/o1/%2e%2e/%2E%2E/${B}/o9/x.pdf`, `${T}/o1/.\t./.\t./${B}/o9/x.pdf`]) {
      expect(climb.startsWith(`${T}/o1/`)).toBe(true);
      expect(new URL(base + climb).pathname).toBe(`/storage/v1/object/sign/order-attachments/${B}/o9/x.pdf`);
      expect(isOwnStoragePath(climb, T, "o1")).toBe(false);
    }
  });
});

describe("storagePathFromPublicUrl", () => {
  const url = (p: string) => `https://p.supabase.co/storage/v1/object/public/case-photos/${p}`;

  it("reads the object path of a stored public address, decoded once", () => {
    expect(storagePathFromPublicUrl(url(`${T}/c1/17-ab.jpg`), "case-photos")).toBe(`${T}/c1/17-ab.jpg`);
    expect(storagePathFromPublicUrl(url(`${T}/c1/17-ab.IMG%202041`), "case-photos")).toBe(`${T}/c1/17-ab.IMG 2041`);
  });

  it("does not hide a climb: it is returned as written and then refused", () => {
    const p = storagePathFromPublicUrl(url(`${T}/c1/../../${B}/c9/x.jpg`), "case-photos");
    expect(isOwnStoragePath(p, T, "c1")).toBe(false);
    expect(isOwnStoragePath(storagePathFromPublicUrl(url(`${T}/c1/%2e%2e/%2e%2e/${B}/x.jpg`), "case-photos"), T, "c1")).toBe(false);
  });

  it("is null for another bucket, an outside address, a bad encoding or nothing", () => {
    expect(storagePathFromPublicUrl(url("x").replace("case-photos", "logos"), "case-photos")).toBeNull();
    expect(storagePathFromPublicUrl("https://images.example.com/a.jpg", "case-photos")).toBeNull();
    expect(storagePathFromPublicUrl(url("%E0%A4%A"), "case-photos")).toBeNull();
    expect(storagePathFromPublicUrl(null, "case-photos")).toBeNull();
  });
});
