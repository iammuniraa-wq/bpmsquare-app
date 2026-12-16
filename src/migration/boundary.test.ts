// The Migration product must stay liftable: only src/migration/host may import from BPMSquare, and nothing outside may reach into it except the thin
// page and route files. If this fails, put the BPMSquare call in host/ instead.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(ROOT, "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? (f === "node_modules" ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : [];
});
const imports = (file: string): string[] => [...readFileSync(file, "utf8").matchAll(/(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*|vi\.mock\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
const PACKAGES = /^(react|react-dom(\/.*)?|next\/(navigation|link|server|dynamic|headers)|server-only|vitest|exceljs|read-excel-file(\/.*)?|@supabase\/supabase-js|node:.+)$/;

describe("the migration product stands on its own", () => {
  const own = files(ROOT);
  it("imports BPMSquare only in host/", () => {
    const bad: string[] = [];
    for (const f of own) {
      const rel = relative(ROOT, f).replace(/\\/g, "/");
      if (rel.startsWith("host/")) continue;
      for (const i of imports(f)) {
        const inside = i.startsWith(".") && !relative(ROOT, resolve(dirname(f), i)).startsWith("..");
        if (!inside && !PACKAGES.test(i)) bad.push(`${rel}: ${i}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("is reached from outside only by its page and route files", () => {
    const bad = files(SRC).filter((f) => !f.startsWith(ROOT)).filter((f) => imports(f).some((i) => i.startsWith("@/migration")))
      .map((f) => relative(SRC, f).replace(/\\/g, "/")).filter((f) => !/^app\/(\(app\)|api)\/migration\//.test(f));
    expect(bad).toEqual([]);
  }, 120_000);
});
