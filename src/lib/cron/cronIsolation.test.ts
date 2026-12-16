import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// bpmsquarecore.md section 0: every scheduled job walks the workspaces through runPerTenant, so one workspace cannot
// break, delay or starve another. A new cron that does not fails here.

const ROOT = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Not converted yet. Each line says what still protects it and what is missing; remove the line when it is done. */
const NOT_YET: Record<string, string> = {
  "/api/crew/cron/plan": "no per-workspace turn or time budget in planAll",
  "/api/crew/cron/work": "the queue claim still looks at the oldest runs across all workspaces",
  "/api/crew/cron/retention": "one pass over all workspaces",
  "/api/events/cron/score-leads": "own loop: per-workspace try, time budget, longest waiting first, stamped before the work",
  "/api/rfqs/cron/mailbox": "own loop: per-mailbox try and time budget, stamped before the work; no per-mailbox time limit",
  "/api/rfqs/cron/reminders": "no per-workspace turn or time budget",
  "/api/inbox/cron/mailbox": "own loop: per-mailbox try and time budget, stamped before the work; no per-mailbox time limit",
  "/api/migration/cron": "the Migration router walks the workspaces that have the module and each project in turn with its own time budget; not on runPerTenant",
  "/api/tenders/cron/reminders": "no per-workspace turn",
  "/api/tenders/cron/room-digest": "no per-workspace turn",
};

/** The route itself, or one of the libraries it imports, uses the shared runner. */
function usesRunner(route: string): boolean {
  const src = read(route);
  if (src.includes("runPerTenant(")) return true;
  return [...src.matchAll(/from "@\/(lib\/[^"]+)"/g)]
    .map((m) => `src/${m[1]}.ts`)
    .some((p) => existsSync(join(ROOT, p)) && read(p).includes("runPerTenant("));
}

describe("every scheduled job keeps the workspaces apart", () => {
  const paths = (JSON.parse(read("vercel.json")) as { crons: { path: string }[] }).crons.map((c) => c.path);

  it("goes through runPerTenant, or says here why not yet", () => {
    for (const path of paths) {
      const route = `src/app${path.split("?")[0]}/route.ts`;
      expect(existsSync(join(ROOT, route)), route).toBe(true);
      if (NOT_YET[path]) continue;
      expect(usesRunner(route), `${path} must use runPerTenant`).toBe(true);
    }
  });

  it("the list of exceptions has nothing stale in it", () => {
    for (const path of Object.keys(NOT_YET)) {
      expect(paths, path).toContain(path);
      expect(usesRunner(`src/app${path}/route.ts`), `${path} is converted: take it off the list`).toBe(false);
    }
  });
});
