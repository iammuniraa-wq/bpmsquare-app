import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Finance reads and writes with the service role, which ignores RLS (MULTI_TENANT_GUARDRAILS.md): every table query in a
// Finance file must name the tenant in the same statement. An insert carries tenant_id in its row; an rpc passes p_tenant.

const ROOTS = ["src/lib/finance", "src/app/api/finance", "src/app/api/import", "src/app/api/export", "src/app/api/update", "src/app/(app)/finance"];
function walk(dir: string): string[] {
  const abs = join(process.cwd(), dir);
  let names: string[];
  try { names = readdirSync(abs); } catch { return []; }
  return names.flatMap((n) => {
    const p = join(dir, n).replaceAll("\\", "/");
    if (statSync(join(process.cwd(), p)).isDirectory()) return !dir.startsWith("src/app/api/") || dir.includes("fin") || n.startsWith("fin_") ? walk(p) : [];
    return /\.tsx?$/.test(n) && !n.endsWith(".test.ts") ? [p] : [];
  });
}
const files = ROOTS.flatMap((r) => walk(r));

describe("Finance tenant scope", () => {
  it("finds the Finance files", () => {
    expect(files.length).toBeGreaterThan(30);
  });
  it("names the tenant in every query", () => {
    const misses: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(process.cwd(), f), "utf8");
      for (const m of text.matchAll(/\.from\("(\w+)"\)/g)) {
        const rest = text.slice(m.index!, text.indexOf(";", m.index!) + 1);
        if (/tenant_id|\.insert\(/.test(rest)) continue;
        if (m[1] === "tenants" && rest.includes('.eq("id", tenantId)')) continue;
        misses.push(`${f}: .from("${m[1]}")`);
      }
      for (const m of text.matchAll(/\.rpc\("(fin_\w+)"/g)) {
        const rest = text.slice(m.index!, text.indexOf(";", m.index!) + 1);
        if (!rest.includes("p_tenant")) misses.push(`${f}: rpc ${m[1]} without p_tenant`);
      }
    }
    expect(misses).toEqual([]);
  });
});
