import { describe, expect, it } from "vitest";
import { matchAccountByName, searchWords } from "./accountNameMatch";

const accounts = [
  { id: "a1", name: "Al-Osais Contracting Co." },
  { id: "a2", name: "Najd Precast Ltd" },
  { id: "a3", name: "Saudi Binladin Group" },
  { id: "a4", name: "Al Rajhi Construction" },
  { id: "a5", name: "Al Rajhi Trading" },
];

describe("matchAccountByName", () => {
  it("finds the account when the email leaves out the legal form (the PCBS test-round case)", () => {
    expect(matchAccountByName("Al-Osais Contracting", accounts)).toEqual({ item: accounts[0], exact: true });
    expect(matchAccountByName("AL OSAIS CONTRACTING COMPANY", accounts)?.item.id).toBe("a1");
    expect(matchAccountByName("Najd Precast", accounts)?.item.id).toBe("a2");
  });
  it("takes a clear whole-word match as likely, not exact", () => {
    expect(matchAccountByName("Binladin", accounts)).toEqual({ item: accounts[2], exact: false });
    expect(matchAccountByName("Al-Osais", accounts)).toEqual({ item: accounts[0], exact: false });
  });
  it("does not guess between two equally close accounts", () => {
    expect(matchAccountByName("Al Rajhi", accounts)).toBeNull();
  });
  it("does not match on a part of a word or an unrelated name", () => {
    expect(matchAccountByName("Osa", accounts)).toBeNull();
    expect(matchAccountByName("Dammam Build Co.", accounts)).toBeNull();
    expect(matchAccountByName("", accounts)).toBeNull();
    expect(matchAccountByName("Co.", [{ id: "x", name: "Something Else" }])).toBeNull();
  });
});

describe("searchWords", () => {
  it("searches with the distinctive words first, never the trade or legal ones", () => {
    expect(searchWords("Al-Osais Contracting Co.")).toEqual(["osais"]);
    expect(searchWords("Najd Precast Ltd")).toEqual(["najd"]);
    expect(searchWords("Contracting Co.")).toEqual(["contracting"]);
  });
  it("only ever returns letters and digits, safe inside an ilike pattern", () => {
    for (const w of searchWords("100% Build_ers (Riyadh), Ltd")) expect(w).toMatch(/^[\p{L}\p{N}]+$/u);
  });
});
