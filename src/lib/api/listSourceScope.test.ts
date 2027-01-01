import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIST_SOURCES } from "./listSources";
import { OBJECT_FEATURE } from "../objectFeatures";
import { EXPLICIT_SCOPE_ONLY, scopeAllows } from "@/app/api/v1/_auth";
import { scopeForListSource } from "./listSourceScope";

// /api/v1/ask takes a LIST_SOURCES key from the caller. Before 2027-01-01 it authorised the raw key, and the Finance keys
// (ledger_accounts, ...) are spelled with underscores while the explicit-only scopes are hyphenated -- a "*" key could read
// the ledger. Every Finance source must resolve to an explicit-only scope, and the wildcard must never reach it.

const star = { read: true, write: false, objects: ["*"] } as never;

describe("Talk to data sources and their API scope", () => {
  const finance = Object.keys(LIST_SOURCES).filter((k) => OBJECT_FEATURE[k] === "finance" || OBJECT_FEATURE[scopeForListSource(k)] === "finance");
  it("finds the Finance sources", () => {
    expect(finance.sort()).toEqual(["journal_entries", "ledger_accounts", "ledger_lines", "open_items", "payments", "supplier_bills"]);
  });
  it("every Finance source reads under an explicit-only scope, which a \"*\" key does not hold", () => {
    for (const k of finance) {
      expect(EXPLICIT_SCOPE_ONLY.has(scopeForListSource(k)), k).toBe(true);
      expect(scopeAllows(star, scopeForListSource(k), false), k).toBe(false);
    }
  });
  it("every explicit-only source keeps its gate through the mapping", () => {
    for (const k of Object.keys(LIST_SOURCES)) {
      if (EXPLICIT_SCOPE_ONLY.has(k)) expect(scopeForListSource(k)).toBe(k);
    }
  });
  it("every place that hands a LIST_SOURCES key to authorizeApi maps it first", () => {
    const api = join(process.cwd(), "src/app/api");
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n === "route.ts") files.push(p); } };
    walk(api);
    for (const f of files) {
      const s = readFileSync(f, "utf8");
      if (!s.includes("LIST_SOURCES[") || !s.includes("authorizeApi(")) continue;
      expect(s, f).not.toMatch(/authorizeApi\(req, object\)/);
      expect(s, f).toMatch(/authorizeApi\(req, (scopeForListSource\(|"[\w-]+")/);
    }
  });
});
