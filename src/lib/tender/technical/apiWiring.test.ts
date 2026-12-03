import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ bodies: [] as string[] }));
vi.mock("@/lib/net/safeHost", () => ({
  fetchPublic: vi.fn(async (_url: string, init: { body: string }) => { sent.bodies.push(init.body); return { ok: true, status: 200 }; }),
}));

import { LIST_SOURCES } from "@/lib/api/listSources";
import { canReadChangeType, shapeChangeEvent, webhookTypeFilter } from "@/lib/api/changeFeedScope";
import { deliverWebhook, type WebhookRow } from "@/lib/webhooks/dispatch";
import { fakeAdmin, T1 } from "@/lib/middleware/testHarness";
import { featureForObject } from "@/lib/objectFeatureMap";
import { FEATURE_DEPENDENCIES, FEATURE_GROUP } from "@/lib/moduleDependencies";
import { EXPERIMENTAL_FEATURE_KEYS } from "@/lib/admin/tenantStudio";
import { talkModel } from "@/lib/talk/model";
import type { createAdminSupabase } from "@/lib/supabase-server";

const root = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
const KEYS = ["tender_requirements", "tender_actions", "tender_documents", "tender_schedule", "tender_register"];
const TABLES = ["tender_bid_setup", "tender_requirements", "tender_bid_files", "tender_bid_actions", "tender_schedule_activities", "tender_bid_register"];

const change = (object_type: string, changes: unknown) => ({
  id: "00000000-0000-4000-8000-000000000001", object_type, object_id: "o", object_label: "L", action: "update", changes, actor_email: null, created_at: "2026-12-03T10:00:00Z",
});
const AMOUNTS = [
  { field: "register_amount", from: 1000, to: 987654 },
  { field: "register_amount Ground water", from: null, to: 987654 },
  { field: "requirement Method statement", from: "todo", to: "ready" },
];

describe("the internal register amount never leaves through the change feed", () => {
  beforeEach(() => { sent.bodies.length = 0; });

  it("is stripped from the tender's history, and an amount or storage detail from a row logged directly", () => {
    expect(shapeChangeEvent(change("opportunity_tenders", AMOUNTS)).changes).toEqual([AMOUNTS[2]]);
    expect(shapeChangeEvent(change("tender_bid_register", [{ field: "amount", from: 1, to: 2 }])).changes).toEqual([]);
    expect(shapeChangeEvent(change("tender_bid_files", [{ field: "storage_path", from: null, to: "a/b" }, { field: "sha256", from: null, to: "x" }])).changes).toEqual([]);
  });

  it("says that an override reason or an answer text changed, never what it says", () => {
    const out = shapeChangeEvent(change("opportunity_tenders", [
      { field: "submission block overridden", from: "Mandatory items are open", to: "Client agreed on the phone" },
      { field: "submission override removed", from: "Client agreed on the phone", to: null },
      { field: 'requirement "Method statement" answer note', from: null, to: "We will use sheet piles" },
    ])).changes;
    expect(JSON.stringify(out)).not.toMatch(/phone|sheet piles/);
    expect(out).toHaveLength(3);
  });

  it("an event webhook that names the tender history gets it without the amount, and an all-objects one gets none of it", async () => {
    const world = () => fakeAdmin({ change_log: [{ ...change("opportunity_tenders", AMOUNTS), tenant_id: T1 }], webhooks: [], webhook_deliveries: [] }).client as unknown as ReturnType<typeof createAdminSupabase>;
    const hook = (object_types: string[]): WebhookRow => ({ id: "w1", tenant_id: T1, url: "https://hooks.example.com/in", secret: "plain", object_types, cursor_ts: null, cursor_id: null, failure_count: 0 });
    await deliverWebhook(world(), hook(["opportunity_tenders"]));
    expect(sent.bodies).toHaveLength(1);
    expect(sent.bodies[0]).toContain("Method statement");
    expect(sent.bodies[0]).not.toContain("987654");
    await deliverWebhook(world(), hook(["*"]));
    expect(sent.bodies).toHaveLength(1);
  });

  it("every technical table is reachable only through the tenders scope", () => {
    for (const t of TABLES) {
      expect(canReadChangeType({ read: true, write: false, objects: ["*"] }, t), t).toBe(false);
      expect(canReadChangeType({ read: true, write: false, objects: ["tenders"] }, t), t).toBe(true);
      expect(webhookTypeFilter(["*"]).types, t).toContain(t);
    }
  });
});

describe("module wiring", () => {
  it("every table and list source belongs to technical_bid", () => {
    for (const name of [...TABLES, ...KEYS]) expect(featureForObject(name), name).toBe("technical_bid");
  });

  it("is a platform-admin flag, off for a new workspace, grouped under Sales and needing GCC tender deals", () => {
    expect(EXPERIMENTAL_FEATURE_KEYS).toContain("technical_bid");
    expect(FEATURE_GROUP.technical_bid).toBe("sales");
    expect(FEATURE_DEPENDENCIES).toContainEqual(expect.objectContaining({ key: "technical_bid", needs: "gcc_tender", strength: "hard" }));
    expect(read("src/app/admin/tenants/new/NewTenantForm.tsx")).toMatch(/technical_bid: false/);
    expect(read("src/app/admin/tenants/[id]/TenantEditor.tsx")).toMatch(/key: "technical_bid"/);
  });
});

describe("the machine surfaces", () => {
  it("the five lists are queryable, never named for a bid or a cost, and carry no amount or storage field", () => {
    for (const key of KEYS) {
      expect(LIST_SOURCES[key], key).toBeTruthy();
      expect(key).not.toMatch(/bid|cost/);
      for (const f of LIST_SOURCES[key].fields) expect(f.path, `${key}.${f.path}`).not.toMatch(/amount|storage|sha|cost|summary|url/i);
    }
    for (const key of ["tender_requirements", "tender_actions"]) {
      const model = talkModel(key)!;
      const known = new Set(LIST_SOURCES[key].fields.map((f) => f.path));
      for (const d of model.dimensions) expect(known.has(d.path), `${key}.${d.path}`).toBe(true);
      expect(model.measure).toBeNull(); // points are marks, and the answer would print a sum as money
    }
  });

  it("the six MCP tools are GETs on the six endpoints, which the index and OpenAPI name", () => {
    const mcp = JSON.parse(read("mcp-server/mcp.json")) as { tools: { name: string; method: string; path: string; description: string; inputSchema: { required?: string[] } }[] };
    const want: [string, string][] = [
      ["get_tender_requirements", "requirements"], ["get_tender_bid_actions", "bid-actions"], ["get_tender_bid_documents", "bid-documents"],
      ["get_tender_bid_schedule", "bid-schedule"], ["get_tender_bid_reviews", "bid-reviews"], ["get_tender_bid_readiness", "bid-readiness"],
    ];
    const index = read("src/app/api/v1/route.ts");
    const spec = read("src/lib/api/openapi.ts");
    for (const [name, segment] of want) {
      const tool = mcp.tools.find((t) => t.name === name)!;
      expect(tool, name).toBeTruthy();
      expect(`${tool.method} ${tool.path}`).toBe(`GET /api/v1/tenders/{id}/${segment}`);
      expect(tool.inputSchema.required).toEqual(["id"]);
      expect(tool.description).toContain('scoped to "tenders"');
      expect(index).toContain(`"GET /api/v1/tenders/:id/${segment}"`);
      expect(spec).toContain(`paths["/tenders/{id}/${segment}"]`);
    }
  });
});
