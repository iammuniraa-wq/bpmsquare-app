import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Every place the server touches storage is listed here with how its path is kept inside the caller's workspace.
// A new storage call fails this test until it is added: use isOwnStoragePath (src/lib/storagePath.ts) for any path that
// comes from a row or a request, or say why the path cannot be steered.

const CHECKED = "isOwnStoragePath";
/** "checked": paths from a row or request go through isOwnStoragePath. Any other text is the reason none is needed there. */
const CALLS: Record<string, { calls: number; how: string }> = {
  "app/api/standard-quotes/[id]/attachments/route.ts": { calls: 3, how: "checked" },
  "app/api/standard-quotes/[id]/attachments/[attId]/route.ts": { calls: 1, how: "checked" },
  "app/api/standard-quotes/[id]/attachments/[attId]/lines/route.ts": { calls: 1, how: "checked" },
  "app/api/sales-orders/[id]/attachments/route.ts": { calls: 2, how: "checked" },
  "app/api/sales-orders/[id]/attachments/[aid]/route.ts": { calls: 2, how: "checked" },
  "app/api/sales-orders/[id]/route.ts": { calls: 1, how: "checked" },
  "lib/quality/filesServer.ts": { calls: 4, how: "own check: pathBelongsTo before every signed link and every remove of a path read from a row; uploads build their own path" },
  "app/api/cases/[id]/photos/route.ts": { calls: 3, how: "checked" },
  "app/api/rfqs/[id]/attachments/route.ts": { calls: 1, how: "checked" },
  "app/api/estimates/ai/intake/route.ts": { calls: 1, how: "checked" },
  "app/api/wfm/presence/route.ts": { calls: 1, how: "checked" },
  "lib/estimator/drawing/server.ts": { calls: 1, how: "checked" },
  "lib/recordApprovals/server.ts": { calls: 3, how: "checked" },
  "lib/inbox/files.ts": { calls: 1, how: "checked" },
  "lib/inbox/convert.ts": { calls: 5, how: "checked" },
  "lib/rfq/extract.ts": { calls: 1, how: "checked" },
  "lib/tender/boq/server.ts": { calls: 3, how: "checked" },
  "lib/tender/roomServer.ts": { calls: 5, how: "checked" },
  "lib/cad/extractionServer.ts": { calls: 2, how: "own check: pathBelongsTo (lib/drawings/files.ts) on the revision file and on the geometry path, which is built from the tenant, drawing and revision ids, never read from a row" },
  "lib/drawings/server.ts": { calls: 1, how: "own check: pathBelongsTo (lib/drawings/files.ts) runs in the route before this signs" },
  "lib/drawings/storage.ts": { calls: 1, how: "own check: callers pass paths already checked with pathBelongsTo (lib/drawings/files.ts)" },
  "lib/drawings/writes.ts": { calls: 6, how: "own check: pathBelongsTo (lib/drawings/files.ts) before every read, hash and remove" },
  "lib/site/server.ts": { calls: 3, how: "own check: pathBelongsTo (lib/site/files.ts) before every signed link; uploads build their own path" },
  "components/drawings/api.ts": { calls: 1, how: "browser upload to a signed URL the server issued for a path it chose; the bucket has no policy" },
  "lib/wfm/faceEnrollment.ts": { calls: 1, how: "checked" },
  "lib/wfm/profilePhoto.ts": { calls: 5, how: "checked" },
  "app/api/wfm/cron/retention/route.ts": { calls: 1, how: "own check: isOwnSelfiePath (lib/wfm/retention.ts)" },
  "lib/inbox/purge.ts": { calls: 1, how: "own check: ownsPath; the table has no member policy" },
  "lib/inbox/ingest.ts": { calls: 2, how: "paths built here from the channel's tenant, a new id and the sniffed type" },
  "lib/rfq/server.ts": { calls: 1, how: "upload only: path built from the session tenant, a new id and the validated type" },
  "lib/companyAssetUpload.ts": { calls: 2, how: "upload only: session tenant, fixed folder, extension from the validated type" },
  "app/api/admin/upload-logo/route.ts": { calls: 2, how: "platform admin upload: fixed folder, extension from the validated type" },
  "app/api/wfm/punch/selfie/route.ts": { calls: 1, how: "upload only: session tenant and employee, the verified event id" },
  "app/api/wfm/kiosk/punch/route.ts": { calls: 1, how: "upload only: the device's tenant and a verified employee" },
  "app/api/wfm/face/enrollments/route.ts": { calls: 2, how: "uploads built here; the remove is the rollback of those same paths" },
};

const SRC = path.resolve(__dirname, "..");

function storageFiles(): Map<string, { calls: number; unbound: number; source: string }> {
  const out = new Map<string, { calls: number; unbound: number; source: string }>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      // Files under a "testing" folder are in-memory fakes of storage, never the real client.
      if (!/\.(ts|tsx)$/.test(e.name) || /\.test\.|testFakeDb/.test(e.name) || /[\\/]testing[\\/]/.test(p)) continue;
      const source = readFileSync(p, "utf8");
      const buckets = source.match(/\.storage\s*\.from\(/g)?.length ?? 0;
      if (buckets === 0) continue;
      const calls = source.match(/\.storage\s*\.from\([^()]*\)\s*\.\w+\(/g)?.length ?? 0;
      out.set(path.relative(SRC, p).replace(/\\/g, "/"), { calls, unbound: buckets - calls, source });
    }
  };
  walk(SRC);
  return out;
}

describe("service-role storage calls stay inside the caller's workspace", () => {
  const found = storageFiles();

  it("every file that touches storage is listed with the same number of calls", () => {
    expect(Object.fromEntries([...found].map(([f, v]) => [f, v.calls]).sort())).toEqual(Object.fromEntries(Object.entries(CALLS).map(([f, v]) => [f, v.calls]).sort()));
  }, 30_000);

  it("no file keeps a bucket in a variable, where this test could not see what is done with it", () => {
    expect([...found].filter(([, v]) => v.unbound > 0).map(([f]) => f)).toEqual([]);
  }, 30_000);

  it("every file marked checked really calls the shared check", () => {
    expect(Object.entries(CALLS).filter(([f, v]) => v.how === "checked" && !found.get(f)?.source.includes(`${CHECKED}(`)).map(([f]) => f)).toEqual([]);
  }, 30_000);
});
