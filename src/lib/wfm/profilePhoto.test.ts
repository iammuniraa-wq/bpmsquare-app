import { describe, it, expect, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

const {
  preparePhoto, readPhotoVersions, storeProfilePhoto, removeProfilePhoto, canManagePhoto, PhotoError, MAX_PHOTO_BYTES, timesheetPhotos,
} = await import("./profilePhoto");

const T = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const E = "00000000-0000-4000-8000-000000000001";

const png = (w = 40, h = 40) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 80, b: 40 } } }).png().toBuffer();
const code = async (p: Promise<unknown>) => { try { await p; return 0; } catch (e) { return e instanceof PhotoError ? e.status : -1; } };

describe("preparePhoto refuses anything but a modest raster photo", () => {
  it("SVG, GIF and wrong magic bytes are refused", async () => {
    expect(await code(preparePhoto(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')))).toBe(415);
    expect(await code(preparePhoto(new TextEncoder().encode("GIF89a\u0001\u0000\u0001\u0000")))).toBe(415);
    expect(await code(preparePhoto(new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b])))).toBe(415);
  });

  it("over 1 MB is refused before decoding", async () => {
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(await code(preparePhoto(big))).toBe(413);
  });

  it("more than 16 MP is refused", async () => {
    expect(await code(preparePhoto(await png(5000, 4000)))).toBe(415);
  });

  it("re-encodes to 512 and 96 px WebP and drops EXIF", async () => {
    const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#336699" } })
      .jpeg().withExif({ IFD0: { Copyright: "secret-gps-here" } }).toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const { full, thumb } = await preparePhoto(jpeg);
    const fm = await sharp(full).metadata();
    const tm = await sharp(thumb).metadata();
    expect([fm.format, fm.width, fm.height, fm.exif]).toEqual(["webp", 512, 512, undefined]);
    expect([tm.format, tm.width, tm.height]).toEqual(["webp", 96, 96]);
  });
});

/** A tiny admin client: one table, one bucket, recording storage calls. */
function admin(opts: { missing?: boolean; row?: { storage_path: string; thumb_path: string } | null } = {}) {
  const calls: { op: string; paths: string[] }[] = [];
  let row = opts.row ?? null;
  const missingErr = { code: "42P01", message: 'relation "wfm_employee_photos" does not exist' };
  const table = () => {
    const filters: Record<string, unknown> = {};
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (k: string, v: unknown) => { filters[k] = v; return b; };
    b.in = () => b;
    b.limit = async () => (opts.missing ? { data: null, error: missingErr } : { data: row ? [{ employee_id: E, updated_at: "2026-12-01T00:00:00Z" }] : [], error: null });
    b.maybeSingle = async () => (opts.missing ? { data: null, error: missingErr } : { data: filters.tenant_id === T ? row : null, error: null });
    b.upsert = async (r: { storage_path: string; thumb_path: string }) => { row = r; return { error: null }; };
    b.delete = () => ({ eq: () => ({ eq: async () => { row = null; return { error: null }; } }) });
    return b;
  };
  const bucket = {
    upload: async (p: string) => { calls.push({ op: "upload", paths: [p] }); return { error: null }; },
    remove: async (paths: string[]) => { calls.push({ op: "remove", paths }); return { error: null }; },
  };
  return { client: { from: table, storage: { from: () => bucket } } as never, calls, row: () => row };
}

describe("storage of the photo", () => {
  it("while 0294 is pending: photos are off and an upload says so (503)", async () => {
    const a = admin({ missing: true });
    expect((await readPhotoVersions(a.client, T, [E])).enabled).toBe(false);
    expect(await code(storeProfilePhoto(a.client, T, E, await png(), "u1"))).toBe(503);
    expect(a.calls).toEqual([]);
  });

  it("stores under the tenant's profile-photo folder and removes only the old own files", async () => {
    const a = admin({ row: { storage_path: `${B}/profile-photo/${E}/x.webp`, thumb_path: `${T}/profile-photo/${E}/old_t.webp` } });
    await storeProfilePhoto(a.client, T, E, await png(), "u1");
    const uploads = a.calls.filter((c) => c.op === "upload").flatMap((c) => c.paths);
    expect(uploads).toHaveLength(2);
    for (const p of uploads) expect(p.startsWith(`${T}/profile-photo/${E}/`) && p.endsWith(".webp")).toBe(true);
    expect(a.calls.filter((c) => c.op === "remove").flatMap((c) => c.paths)).toEqual([`${T}/profile-photo/${E}/old_t.webp`]);
  });

  it("remove never touches a hostile path, and is quiet without a row", async () => {
    const a = admin({ row: { storage_path: `${T}/profile-photo/${E}/../../${B}/x.webp`, thumb_path: `${T}/face-enroll/${E}/f.jpg` } });
    expect(await removeProfilePhoto(a.client, T, E)).toBe(true);
    expect(a.calls).toEqual([]);
    expect(await removeProfilePhoto(admin().client, T, E)).toBe(false);
  });
});

describe("who may change or see a photo", () => {
  const scope = { unrestricted: false, employeeIds: ["e2"], siteIds: [], selfEmployeeId: "sup" };
  it("own, a supervisor's people, any for an admin; never a colleague", () => {
    expect(canManagePhoto({ role: "member", isSupervisor: false, employee: { id: "e1" } }, null, "e1")).toBe(true);
    expect(canManagePhoto({ role: "member", isSupervisor: false, employee: { id: "e1" } }, null, "e2")).toBe(false);
    expect(canManagePhoto({ role: "member", isSupervisor: true, employee: { id: "sup" } }, scope, "e2")).toBe(true);
    expect(canManagePhoto({ role: "member", isSupervisor: true, employee: { id: "sup" } }, scope, "e3")).toBe(false);
    expect(canManagePhoto({ role: "admin", isSupervisor: true, employee: null }, null, "e3")).toBe(true);
  });
});

describe("timesheetPhotos (Excel)", () => {
  function photoAdmin(ids: string[], opts: { missing?: boolean; hang?: string } = {}) {
    let active = 0;
    let peak = 0;
    const thumb = sharp({ create: { width: 96, height: 96, channels: 3, background: "#808080" } }).webp().toBuffer();
    const from = () => {
      const f: Record<string, unknown> = {};
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (k: string, v: unknown) => { f[k] = v; return b; };
      b.in = () => b;
      b.limit = async () => (opts.missing ? { data: null, error: { code: "42P01", message: "missing" } } : { data: ids.map((id) => ({ employee_id: id, updated_at: "2026-12-01T00:00:00Z" })), error: null });
      b.maybeSingle = async () => ({ data: { storage_path: `${T}/profile-photo/${f.employee_id}/a.webp`, thumb_path: `${T}/profile-photo/${f.employee_id}/a_t.webp` }, error: null });
      return b;
    };
    const download = async (p: string) => {
      active++; peak = Math.max(peak, active);
      try {
        if (opts.hang && p.includes(opts.hang)) await new Promise(() => {});
        await new Promise((r) => setTimeout(r, 5));
        return { data: new Blob([new Uint8Array(await thumb)]), error: null };
      } finally { active--; }
    };
    return { client: { from, storage: { from: () => ({ download }) } } as never, peak: () => peak };
  }

  it("converts to PNG, at most 5 at a time, and skips a hung photo after the timeout", async () => {
    const ids = Array.from({ length: 23 }, (_, i) => `e${i}`);
    const a = photoAdmin(ids, { hang: "/e7/" });
    const out = await timesheetPhotos(a.client, T, [...ids, "nophoto"], { timeoutMs: 200 });
    expect(out.size).toBe(22);
    expect(out.has("e7")).toBe(false);
    expect(a.peak()).toBeLessThanOrEqual(5);
    expect((await sharp(out.get("e0")!).metadata()).format).toBe("png");
  });

  it("a missing photo table gives no photos and no error", async () => {
    expect((await timesheetPhotos(photoAdmin(["e1"], { missing: true }).client, T, ["e1"])).size).toBe(0);
  });
});
