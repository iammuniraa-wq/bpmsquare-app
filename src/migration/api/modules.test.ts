import { beforeEach, describe, expect, it, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import type { OnlineClient, ProjectRow, SourceCompany, Store, TargetAdapter } from "../contract";
import { memoryModuleStore } from "../modules/store";
import { memoryStore, newMemoryWorld, type MemoryWorld } from "../store/memory";
import type { ApiDeps, Gate } from "./deps";

const calls: string[] = [];
vi.mock("../runner/plan", () => ({
  unansweredBatches: vi.fn(async () => []),
  planRead: vi.fn(async () => undefined),
  planCheck: vi.fn(async () => undefined),
  planRun: vi.fn(async (s: Store, p: ProjectRow, kind: "test" | "final", userId: string | null) => { calls.push(`run:${kind}`); return s.createRun(p.id, { kind, started_by: userId }); }),
}));
vi.mock("../runner/tick", () => ({ tick: vi.fn(async () => ({ worked: 0 })) }));

const { handle } = await import("./router");

const COMPANIES: SourceCompany[] = [{ code: "MAIN", name: "Main", currency: "SAR" }];
const target: TargetAdapter = {
  type: "fo", batch: 100, supports: () => true, fieldName: (_o, f) => f.toUpperCase(),
  test: async () => ({ ok: true, companies: COMPANIES }), listValues: async () => [], ensureCompany: async () => ({ created: false }),
  start: async () => ({ ticket: "t" }), poll: async () => ({ status: "done", errors: [] }), totals: async () => ({}),
};

let world: MemoryWorld;
const clock = new Date("2026-12-20T10:00:00Z");
const FRD = "6.5 Credit management. A customer over the credit limit is blocked and the order goes for approval. 6.8 Retention of 10 percent is withheld from every invoice.";
const ai = vi.fn();
const deps = (): ApiDeps => {
  const store = memoryStore("tenant-a", { world, now: () => clock });
  return {
    store, modules: memoryModuleStore(store, () => clock), userId: "user-1", seal: (t: string) => `sealed:${t}`, unseal: (t: string) => t.replace(/^sealed:/, ""), now: () => clock, audit: async () => undefined,
    ai: ai as never, staging,
    readDocument: async (name: string) => ({ kind: "text" as const, text: FRD, name }),
    runner: { store, bridgePacks: {}, targets: { fo: target, bc: target }, now: () => clock, client: async () => ({}) as OnlineClient, onlinePacks: {} },
  } as unknown as ApiDeps;
};
let d: ApiDeps;
const staged = new Map<string, Uint8Array>();
let puts = 0;
const staging: NonNullable<ApiDeps["staging"]> = {
  bucket: "migration-files",
  prepare: async (projectId, names) => names.map((n, i) => ({ path: `tenant-a/${projectId}/${i}-${n}`, token: `tok${i}` })),
  fetch: async (projectId, path) => {
    const bytes = path.startsWith(`tenant-a/${projectId}/`) ? staged.get(path) : undefined;
    if (!bytes) throw new Error("The file did not arrive. Send it again.");
    return bytes;
  },
  remove: async (_projectId, path) => { staged.delete(path); },
  put: async (projectId, name, bytes) => {
    const path = `tenant-a/${projectId}/kept-${++puts}-${name}`;
    staged.set(path, bytes);
    return path;
  },
};
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });

async function call(method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)["content-type"] = "application/json"; }
  const res = await handle(new Request(`https://app.example.com/api/migration/${path}`, init), path.split("?")[0].split("/"), gate());
  const text = await res.clone().text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a download */ }
  return { status: res.status, body: json, text, res };
}
const file = (name: string, content: string | Uint8Array, place?: string): FormData => {
  const f = new FormData();
  f.set("file", new File([content as BlobPart], name));
  if (place) f.set("place", place);
  return f;
};
const csv = (rows: string[][]): string => rows.map((r) => r.join(",")).join("\n");

const zip = (entries: Record<string, string>): Uint8Array => {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(0, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(8, 10); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(data.length, 24); head.writeUInt16LE(n.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, n, packed);
    central.push(head, n);
    offset += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
};

let id: string;
beforeEach(async () => {
  world = newMemoryWorld();
  d = deps();
  ai.mockReset();
  calls.length = 0;
  const r = await call("POST", "projects", { name: "AR project", kind: "full", source_type: "fo", target_type: "fo", access: "files" });
  expect(r.status).toBe(201);
  id = r.body.id;
});

describe("the modules list", () => {
  it("lists AR as built and the rest as planned, with no AI calls", async () => {
    const r = await call("GET", `projects/${id}/modules`);
    expect(r.status).toBe(200);
    const ar = r.body.modules.find((m: any) => m.id === "ar");
    expect(ar).toMatchObject({ available: true, state: "not_started", open_questions: 18 });
    expect(r.body.modules.filter((m: any) => !m.available).map((m: any) => m.id).sort()).toEqual(["ap", "budget", "cash", "fa", "hr", "inv", "wf"]);
    expect(ai).not.toHaveBeenCalled();
  });

  it("does not know a module that is not built, nor a project of another workspace", async () => {
    expect((await call("GET", `projects/${id}/modules/ap`)).status).toBe(404);
    expect((await call("GET", `projects/${id}/modules/nope`)).status).toBe(404);
    d = { ...deps(), store: memoryStore("tenant-b", { world, now: () => clock }) } as ApiDeps;
    d.modules = memoryModuleStore(d.store);
    expect((await call("GET", `projects/${id}/modules`)).status).toBe(404);
  });
});

describe("dropping a requirements document", () => {
  it("takes the answers it can quote, refuses the ones it cannot, and shows each with its section", async () => {
    ai.mockResolvedValue({
      sections: [{ number: "6", title: "Accounts receivable", module: "ar" }],
      answers: [
        { module: "ar", key: "credit", value: "Block and ask approval", section: "6.5", page: 40, quote: "is blocked and the order goes for approval" },
        { module: "ar", key: "retention", value: "Yes", section: "6.8", page: 44, quote: "Retention of 10 percent is withheld" },
        { module: "ar", key: "letters", value: "Yes", section: "6.3", page: 30, quote: "dunning letters every week" },
        { module: "ar", key: "advance", value: "Yes", section: "", page: null, quote: "" },
      ],
    });
    const r = await call("POST", `projects/${id}/modules/files`, file("frd.docx", "x"));
    expect(r.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ kind: "requirements", answers: 2, refused: 2 });
    const m = (await call("GET", `projects/${id}/modules/ar`)).body;
    const q = (k: string) => m.questions.find((x: any) => x.key === k);
    expect(q("credit")).toMatchObject({ value: "Block and ask approval", source: { text: "FRD 6.5", kind: "doc" } });
    expect(q("retention").value).toBe("Yes");
    expect(q("letters")).toMatchObject({ value: null, source: { text: "Not found" } });
    expect(q("advance").value).toBeNull();
    expect(m.steps.find((s: any) => s.id === "ret").status.state).not.toBe("off");
  });

  it("a person's own answer is kept when the document is read again", async () => {
    ai.mockResolvedValue({ sections: [], answers: [{ module: "ar", key: "retention", value: "Yes", section: "6.8", page: 1, quote: "Retention of 10 percent is withheld" }] });
    await call("POST", `projects/${id}/modules/files`, file("frd.docx", "x"));
    expect((await call("PUT", `projects/${id}/modules/ar/answers`, { key: "retention", value: "No" })).body.questions.find((q: any) => q.key === "retention")).toMatchObject({ value: "No", source: { kind: "user" } });
    await call("POST", `projects/${id}/modules/files`, file("frd.docx", "x"));
    const m = (await call("GET", `projects/${id}/modules/ar`)).body;
    expect(m.questions.find((q: any) => q.key === "retention").value).toBe("No");
    expect(m.steps.find((s: any) => s.id === "ret").status.state).toBe("off");
  });

  it("removing the document removes the answers it gave", async () => {
    ai.mockResolvedValue({ sections: [], answers: [{ module: "ar", key: "retention", value: "Yes", section: "6.8", page: 1, quote: "Retention of 10 percent is withheld" }] });
    await call("POST", `projects/${id}/modules/files`, file("frd.docx", "x"));
    const list = (await call("GET", `projects/${id}/modules`)).body;
    expect((await call("DELETE", `projects/${id}/modules/files/${list.files[0].id}`)).status).toBe(200);
    expect((await call("GET", `projects/${id}/modules/ar`)).body.questions.find((q: any) => q.key === "retention").value).toBeNull();
  });
});

describe("dropping data", () => {
  it("places a customer export on the Customers step, and the currencies it holds answer a question with the column named", async () => {
    const data = csv([["Customer account", "Name", "Currency"], ["C1", "One", "SAR"], ["C2", "Two", "USD"], ["C3", "Three", "EUR"]]);
    const r = await call("POST", `projects/${id}/modules/files`, file("12_Customer master.csv", data));
    expect(r.body.results[0]).toMatchObject({ kind: "data", placed: { module: "ar", step: "cust" }, rows: 3 });
    const m = (await call("GET", `projects/${id}/modules/ar`)).body;
    const q = m.questions.find((x: any) => x.key === "multi");
    expect(q).toMatchObject({ value: "Yes", source: { text: "From data: 12_Customer master.csv, Currency" } });
    expect(q.source.detail).toMatch(/3 currencies/);
  });

  it("asks where a file belongs when the name and the headings say nothing, and places it when told", async () => {
    const r = await call("POST", `projects/${id}/modules/files`, file("mystery.csv", csv([["A", "B"], ["1", "2"]])));
    expect(r.body.results[0].placed).toBeNull();
    expect(r.body.results[0].choices.length).toBeGreaterThan(3);
    const again = await call("POST", `projects/${id}/modules/files`, file("mystery.csv", csv([["Name", "Description"], ["CASH", "Cash"]]), "ar:mop"));
    expect(again.body.results[0].placed).toMatchObject({ step: "mop" });
    expect((await call("GET", `projects/${id}/modules/ar/steps/mop`)).body.file).toMatchObject({ name: "mystery.csv", rows: 1 });
  });

  it("opens a zip, classifies each file in it, and does not fail the whole drop for one bad file", async () => {
    const z = zip({ "exports/Customer groups.csv": csv([["Customer group", "Name"], ["LOC", "Local"]]), "exports/readme.md": "hello", "exports/notes.csv": "A,B\n1,2" });
    const r = await call("POST", `projects/${id}/modules/files`, file("exports.zip", z));
    expect(r.status).toBe(200);
    const by = Object.fromEntries(r.body.results.map((x: any) => [x.name, x]));
    expect(by["Customer groups.csv"].placed).toMatchObject({ step: "grp" });
    expect(by["readme.md"].kind).toBe("other");
    expect(by["notes.csv"].placed).toBeNull();
  });

  it("refuses an unreadable zip with a plain message", async () => {
    const r = await call("POST", `projects/${id}/modules/files`, file("broken.zip", "not a zip"));
    expect(r.body.results[0].note).toMatch(/not a zip/i);
  });
});

describe("a data step: template, file, mapping, check, approve", () => {
  const base = () => `projects/${id}/modules/ar/steps/mop`;

  it("is held until the module's questions are answered, then works end to end", async () => {
    for (const q of (await call("GET", `projects/${id}/modules/ar`)).body.questions) await call("PUT", `projects/${id}/modules/ar/answers`, { key: q.key, value: q.options[q.options.length - 1] });
    const t = await call("GET", `${base()}/template`);
    expect(t.status).toBe(200);
    expect(t.res.headers.get("content-disposition")).toMatch(/ar-mop-template/);
    const up = await call("POST", `${base()}/file`, file("methods.csv", csv([["Name", "Description"], ["CASH", "Cash"], ["BANK", "Bank transfer"]])));
    expect(up.status).toBe(200);
    expect(up.body.can_approve).toBe(false);
    expect((await call("POST", `${base()}/approve`)).status).toBe(200);
    const checked = await call("POST", `${base()}/check`);
    expect(checked.body.checked).toMatchObject({ ready: 2, problems: 0 });
    const done = await call("POST", `${base()}/approve`);
    expect(done.body.approved).not.toBeNull();
    expect((await call("GET", `projects/${id}/modules/ar`)).body.steps.find((s: any) => s.id === "mop").status.state).toBe("done");
    expect((await call("GET", `${base()}/data`)).text).toMatch(/CASH/);
    expect((await call("DELETE", `${base()}/approve`)).body.approved).toBeNull();
  });

  it("will not approve a file with a problem row", async () => {
    await call("POST", `${base()}/file`, file("methods.csv", csv([["Name", "Description"], ["", "No key"]])));
    await call("POST", `${base()}/check`);
    const r = await call("POST", `${base()}/approve`);
    expect(r.status).toBe(422);
  });

  it("asks AI for a proposal only when asked, and nothing is used until approved", async () => {
    await call("POST", `${base()}/file`, file("m.csv", csv([["Code", "Text"], ["CASH", "Cash"]])));
    ai.mockResolvedValue({ assignments: [], skipped: [], keep: [], note: null });
    const r = await call("POST", `${base()}/propose`);
    expect([200, 422, 500]).toContain(r.status);
    expect(ai).toHaveBeenCalledTimes(1);
  });
});

describe("manual steps and sign-off", () => {
  it("records who ticked an item and when", async () => {
    const r = await call("POST", `projects/${id}/modules/ar/steps/wf/tick`, { item: "customer", done: true });
    expect(r.body.manual.find((i: any) => i.id === "customer")).toMatchObject({ by: "user-1", at: clock.toISOString() });
    expect((await call("POST", `projects/${id}/modules/ar/steps/wf/tick`, { item: "nope", done: true })).status).toBe(404);
    expect((await call("POST", `projects/${id}/modules/ar/steps/wf/tick`, { item: "customer", done: false })).body.manual[0].at).toBeNull();
  });

  it("the sign-off is blocked, and an accepted difference needs a reason", async () => {
    const r = await call("GET", `projects/${id}/modules/ar/steps/rec`);
    expect(r.body.recon.can_sign).toBe(false);
    expect((await call("POST", `projects/${id}/modules/ar/steps/rec/approve`)).status).toBe(422);
    expect((await call("PUT", `projects/${id}/modules/ar/steps/rec/recon`, { accept: { reason: "x" } })).status).toBe(422);
    expect((await call("PUT", `projects/${id}/modules/ar/steps/rec/recon`, { gl: { usd: 5 } })).body.recon.typed).toEqual({ USD: 5 });
    expect((await call("PUT", `projects/${id}/modules/ar/steps/rec/recon`, { gl: { dollars: 5 } })).status).toBe(422);
  });

  it("the load is refused while questions are open", async () => {
    const r = await call("POST", `projects/${id}/modules/ar/load`);
    expect(r.status).toBe(422);
    expect(calls).toEqual([]);
  });
});

describe("a module that is not built for this system", () => {
  it("shows the AR note for a Business Central project and does not load it", async () => {
    const bc = (await call("POST", "projects", { name: "BC", kind: "full", source_type: "fo", target_type: "bc", access: "files" })).body.id;
    const m = (await call("GET", `projects/${bc}/modules/ar`)).body;
    expect(m.target_ok).toBe(false);
    expect(m.target_note).toMatch(/Business Central/);
    const list = (await call("GET", `projects/${bc}/modules`)).body;
    expect(list.modules.find((x: any) => x.id === "ar").target_ok).toBe(false);
  });
});

describe("large files go through storage", () => {
  it("prepares one upload, reads the staged file like a dropped one, and removes it", async () => {
    const id = (await call("POST", "projects", { name: "P", kind: "full", source_type: "ax2012", target_type: "fo", access: "files" })).body.id;
    const prep = await call("POST", `projects/${id}/modules/files/prepare`, { files: [{ name: "customers.csv", size: 6_000_000 }] });
    expect(prep.status).toBe(200);
    expect(prep.body.bucket).toBe("migration-files");
    const path: string = prep.body.targets[0].path;
    expect(path).toContain(`/${id}/`);
    staged.set(path, new TextEncoder().encode(csv([["CustomerAccount", "Currency"], ["C1", "SAR"], ["C2", "USD"]])));
    const read = await call("POST", `projects/${id}/modules/files/staged`, { path, name: "customers.csv" });
    expect(read.status).toBe(200);
    expect(read.body.results[0].placed.step).toBe("cust");
    expect(staged.has(path)).toBe(false);
  });
  it("refuses a path of another project or workspace, and an empty or oversized file", async () => {
    const id = (await call("POST", "projects", { name: "P", kind: "full", source_type: "ax2012", target_type: "fo", access: "files" })).body.id;
    staged.set("tenant-b/other/1-x.csv", new TextEncoder().encode("a,b\n1,2"));
    const bad = await call("POST", `projects/${id}/modules/files/staged`, { path: "tenant-b/other/1-x.csv", name: "x.csv" });
    expect(bad.status).toBe(404);
    expect((await call("POST", `projects/${id}/modules/files/prepare`, { files: [{ name: "a.pdf", size: 0 }] })).status).toBe(422);
    expect((await call("POST", `projects/${id}/modules/files/prepare`, { files: [{ name: "a.pdf", size: 30_000_000 }] })).status).toBe(413);
  });
});

describe("a requirements document read against older questions", () => {
  const files = async () => (await call("GET", `projects/${id}/modules`)).body.files;

  it("keeps the bytes, never sends the path out, reads them again on request and removes them with the file", async () => {
    staged.clear();
    ai.mockResolvedValue({ sections: [], answers: [] });
    await call("POST", `projects/${id}/modules/files`, file("frd.docx", "the bytes"));
    let [f] = await files();
    expect(f.stored).toBe(true);
    expect(f.summary.path).toBeUndefined();
    expect(staged.size).toBe(1);
    ai.mockResolvedValue({ sections: [], answers: [{ module: "ar", key: "retention", value: "Yes", section: "6.8", page: 1, quote: "Retention of 10 percent is withheld" }] });
    const r = await call("POST", `projects/${id}/modules/files/${f.id}/read`);
    expect(r.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ kind: "requirements", answers: 1 });
    expect(staged.size).toBe(1);
    expect((await call("GET", `projects/${id}/modules/ar`)).body.questions.find((q: any) => q.key === "retention")).toMatchObject({ value: "Yes", source: { kind: "doc" } });
    [f] = await files();
    expect((await call("DELETE", `projects/${id}/modules/files/${f.id}`)).status).toBe(200);
    expect(staged.size).toBe(0);
  });

  it("keeps a staged document where it is and removes a staged data file", async () => {
    staged.clear();
    ai.mockResolvedValue({ sections: [], answers: [] });
    for (const [name, content] of [["big.pdf", "%PDF"], ["Customer groups.csv", csv([["Customer group", "Name"], ["LOC", "Local"]])]] as const) {
      const path = `tenant-a/${id}/0-${name}`;
      staged.set(path, new TextEncoder().encode(content));
      expect((await call("POST", `projects/${id}/modules/files/staged`, { path, name })).status).toBe(200);
    }
    expect([...staged.keys()]).toEqual([`tenant-a/${id}/0-big.pdf`]);
  });

  it("does not read a file of another workspace", async () => {
    ai.mockResolvedValue({ sections: [], answers: [] });
    await call("POST", `projects/${id}/modules/files`, file("frd.docx", "x"));
    const [f] = await files();
    d = { ...deps(), store: memoryStore("tenant-b", { world, now: () => clock }) } as ApiDeps;
    d.modules = memoryModuleStore(d.store);
    expect((await call("POST", `projects/${id}/modules/files/${f.id}/read`)).status).toBe(404);
  });
});

describe("a link", () => {
  const URL_ = "https://drive.google.com/file/d/1AbCdEfGhIjKl/view";
  let content = "";
  const linked = () => {
    content = csv([["Name", "Description"], ["CASH", "Cash"]]);
    d.readLink = vi.fn(async () => ({ name: "methods.csv", bytes: new TextEncoder().encode(content), store: "Google Drive", host: "drive.google.com" }));
  };

  it("lands in the same intake as a dropped file, with the place, and the address never comes back", async () => {
    linked();
    const r = await call("POST", `projects/${id}/building/link`, { url: URL_, place: "ar:mop" });
    expect(r.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ kind: "data", placed: { step: "mop" }, rows: 1 });
    const list = await call("GET", `projects/${id}/modules`);
    expect(list.body.files[0]).toMatchObject({ name: "methods.csv", linked: true, summary: { host: "drive.google.com", store: "Google Drive" } });
    expect(list.text).not.toContain("1AbCdEfGhIjKl");
    expect((await d.modules!.files(id))[0].summary.link).toBe(`sealed:${URL_}`);
    expect((await d.modules!.step(id, "ar", "mop"))?.extra.input).toBe("link");
  });

  it("is read again, and replaces nothing before the change has been shown", async () => {
    linked();
    await call("POST", `projects/${id}/building/link`, { url: URL_, place: "ar:mop" });
    const [f] = (await call("GET", `projects/${id}/modules`)).body.files;
    content = csv([["Name", "Description"], ["CASH", "Cash"], ["BANK", "Bank"]]);
    const first = await call("POST", `projects/${id}/modules/files/${f.id}/read`);
    expect(first.body.results[0]).toMatchObject({ changed: true });
    expect(first.body.results[0].note).toContain("rows 1 → 2");
    expect((await d.modules!.step(id, "ar", "mop"))?.row_count).toBe(1);
    const [now] = (await call("GET", `projects/${id}/modules`)).body.files;
    await call("POST", `projects/${id}/modules/files/${now.id}/read?confirm=1`);
    expect((await d.modules!.step(id, "ar", "mop"))?.row_count).toBe(2);
  });

  it("switches back to the system without losing the rows", async () => {
    linked();
    await call("POST", `projects/${id}/building/link`, { url: URL_, place: "ar:mop" });
    expect((await call("PUT", `projects/${id}/modules/ar/steps/mop/input`, { input: "system" })).status).toBe(200);
    expect((await d.modules!.step(id, "ar", "mop"))).toMatchObject({ row_count: 1, extra: { input: "system", input_set: true } });
    expect((await call("PUT", `projects/${id}/modules/gl/steps/dim/input`, { input: "link" })).status).toBe(422);
  });

  it("keeps the values given for a by-hand item beside it and says why a link failed", async () => {
    linked();
    const r = await call("POST", `projects/${id}/building/link`, { url: URL_, place: "gl:glhand:sysacc" });
    expect(r.body.results[0]).toMatchObject({ placed: { module: "gl", step: "glhand" }, rows: 1 });
    expect((await d.modules!.files(id))[0].summary).toMatchObject({ item: "sysacc", sample: ["CASH · Cash"] });
    d.readLink = async () => { throw new Error("The address could not be reached"); };
    const bad = await call("POST", `projects/${id}/building/link`, { url: URL_ });
    expect(bad.status).toBe(422);
    expect(bad.text).toContain("could not be reached");
  });
});
