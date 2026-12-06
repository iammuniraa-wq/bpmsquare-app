import { vi } from "vitest";

// Test harness for the D365 sync engine: an in-memory stand-in for the
// service-role Supabase client and a scripted fetch. Not a test file.

export type Row = Record<string, unknown>;
export type DbError = { message: string; code?: string } | null;

export function fakeDb(seed: Record<string, Row[]> = {}, opts: { failInsert?: (table: string, row: Row) => DbError; failDelete?: (table: string) => DbError } = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  let n = 0;
  const rows = (t: string) => (tables[t] ??= []);

  class Q implements PromiseLike<{ data: unknown; error: DbError }> {
    private filters: ((r: Row) => boolean)[] = [];
    private op: "select" | "insert" | "update" | "delete" = "select";
    private payload: Row = {};
    private wantRows = false;
    private one: "single" | "maybe" | null = null;
    private lim: number | null = null;
    private ord: { col: string; asc: boolean } | null = null;
    private rng: [number, number] | null = null;
    constructor(private table: string) {}
    select() { this.wantRows = true; return this; }
    insert(r: Row | Row[]) { this.op = "insert"; this.payload = r as Row; return this; }
    update(r: Row) { this.op = "update"; this.payload = r; return this; }
    delete() { this.op = "delete"; return this; }
    // "custom_data->>project_id" reads one key of a json column, as PostgREST does.
    eq(c: string, v: unknown) {
      const [col, key] = c.split("->>");
      this.filters.push((r) => (key ? (r[col] as Record<string, unknown> | null | undefined)?.[key] === v : r[c] === v));
      return this;
    }
    like(c: string, pattern: string) {
      let src = "";
      for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === "\\" && (pattern[i + 1] === "%" || pattern[i + 1] === "_")) { src += pattern[++i]; continue; }
        src += ch === "%" ? ".*" : ch === "_" ? "." : ch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      }
      const re = new RegExp(`^${src}$`, "i");
      this.filters.push((r) => typeof r[c] === "string" && re.test(r[c] as string));
      return this;
    }
    in(c: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
    lt(c: string, v: unknown) { this.filters.push((r) => r[c] != null && (r[c] as string) < (v as string)); return this; }
    not(c: string, _op: string, _v: unknown) { this.filters.push((r) => r[c] != null); return this; }
    order(col: string, o?: { ascending?: boolean }) { this.ord = { col, asc: o?.ascending !== false }; return this; }
    limit(n: number) { this.lim = n; return this; }
    range(a: number, b: number) { this.rng = [a, b]; return this; }
    single() { this.one = "single"; return this; }
    maybeSingle() { this.one = "maybe"; return this; }
    then<R1, R2>(res?: ((v: { data: unknown; error: DbError }) => R1 | PromiseLike<R1>) | null, rej?: ((e: unknown) => R2 | PromiseLike<R2>) | null) {
      return Promise.resolve(this.run()).then(res, rej);
    }
    private run(): { data: unknown; error: DbError } {
      const t = rows(this.table);
      const match = (r: Row) => this.filters.every((f) => f(r));
      if (this.op === "insert" && Array.isArray(this.payload)) {
        const made: Row[] = [];
        for (const p of this.payload as unknown as Row[]) {
          const bad = opts.failInsert?.(this.table, p);
          if (bad) return { data: null, error: bad };
          const row: Row = { id: `id-${++n}`, ...p };
          t.push(row);
          made.push(row);
        }
        return { data: this.wantRows ? made : null, error: null };
      }
      if (this.op === "insert") {
        const bad = opts.failInsert?.(this.table, this.payload);
        if (bad) return { data: null, error: bad };
        const row: Row = { id: `id-${++n}`, ...(this.table === "connector_sync_runs" ? { status: "running", started_at: new Date().toISOString() } : {}), ...(this.table === "connector_links" ? { synced_at: new Date().toISOString() } : {}), ...this.payload };
        const dup = (this.table === "connector_links" && t.some((x) => ["tenant_id", "connector_id", "entity", "external_id"].every((k) => x[k] === row[k])))
          || (this.table === "connector_sync_runs" && row.status === "running" && t.some((x) => x.status === "running" && ["tenant_id", "connector_id", "entity"].every((k) => x[k] === row[k])));
        if (dup) return { data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } };
        t.push(row);
        return { data: this.one ? row : this.wantRows ? [row] : null, error: null };
      }
      if (this.op === "update") {
        const hit = t.filter(match);
        for (const r of hit) Object.assign(r, this.payload);
        return { data: this.wantRows ? hit : null, error: null };
      }
      if (this.op === "delete") {
        const bad = opts.failDelete?.(this.table);
        if (bad) return { data: null, error: bad };
        tables[this.table] = t.filter((r) => !match(r));
        return { data: null, error: null };
      }
      let out = t.filter(match);
      if (this.ord) { const { col, asc } = this.ord; out = [...out].sort((a, b) => ((a[col] as string) < (b[col] as string) ? -1 : (a[col] as string) > (b[col] as string) ? 1 : 0) * (asc ? 1 : -1)); }
      if (this.rng) out = out.slice(this.rng[0], this.rng[1] + 1);
      if (this.lim !== null) out = out.slice(0, this.lim);
      if (this.one) return { data: out[0] ?? null, error: null };
      return { data: out, error: null };
    }
  }
  return { client: { from: (t: string) => new Q(t) } as never, tables };
}

export const TENANT = "t-1";

export function seedConnector(over: { product?: string; company?: string; entities?: Record<string, unknown> } = {}) {
  const product = over.product ?? "dataverse";
  return {
    tenant_connectors: [{
      tenant_id: TENANT, connector_id: "dynamics365", status: "connected", last_error: null,
      config: { product, auth_mode: "client_secret", environment_url: product === "fo" ? "https://x.operations.dynamics.com" : "https://org.crm.dynamics.com", directory_id: "contoso.com", client_id: "00000000-0000-0000-0000-000000000000", company: over.company, schedule: "off", entities: over.entities ?? {} },
      credentials: { access_token: "tok", expires_at: String(Date.now() + 3_600_000) },
    }],
    tenants: [{ id: TENANT, features: { accounts: true, contacts: true, suppliers: true, products: true, wfm_projects: true, fence_projects: true } }],
  } as Record<string, Row[]>;
}

/** Scripted OData server: each call gets the next handler result. */
export function stubFetch(handler: (url: URL, call: number, init: RequestInit) => { value: Row[]; next?: string } | { status: number; body?: unknown }) {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
    const url = new URL(u);
    calls.push(url);
    const r = handler(url, calls.length - 1, init);
    if ("status" in r) return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
    return new Response(JSON.stringify({ value: r.value, ...(r.next ? { "@odata.nextLink": r.next } : {}) }), { status: 200 });
  });
  return calls;
}


export const acct = (id: string, name: string, modified = "2026-10-01T10:00:00Z") => ({ accountid: id, accountnumber: `N-${id}`, name, modifiedon: modified });
