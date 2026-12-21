// A small stand-in for the PostgREST client that really behaves like the database behind it: it filters, orders, answers at most 1,000 rows,
// keeps the unique keys of 0281_data_migration.sql (including the one-running-run index), checks the (tenant_id, project_id) foreign key,
// applies column defaults, hands numeric columns back as strings and lets two requests interleave. Every request is written to `log`.

type Row = Record<string, unknown>;
type Err = { code: string; message: string };
type Unique = { name: string; cols: string[]; where?: (r: Row) => boolean };
type Table = { cols: Record<string, { def?: () => unknown; notNull?: boolean }>; unique: Unique[]; child?: boolean; numeric?: string[]; identity?: string };

export type LogEntry = { table: string; op: string; eq: Record<string, unknown>; ins: Record<string, number>; rows: number; selectCols: string; tenants: unknown[]; projects: unknown[] };
export type FakeOptions = { now: () => Date; missing?: "42P01" | "PGRST205"; /** Columns that do not exist yet (a migration that has not run): a select or a write that names one is refused like PostgREST does. */ without?: string[]; hooks?: { beforeInsert?: (table: string, rows: Row[]) => void } };

const uid = (): string => globalThis.crypto.randomUUID();
const col = (notNull = false, def?: () => unknown) => ({ notNull, def });

export function createFakeDb(opts: FakeOptions) {
  const iso = (): string => opts.now().toISOString();
  const child = (extra: Record<string, ReturnType<typeof col>>, unique: Unique[], more: Partial<Table> = {}): Table => ({
    cols: { id: col(true, uid), tenant_id: col(true), project_id: col(true), ...extra }, unique: [{ name: "pk", cols: ["id"] }, ...unique], child: true, ...more,
  });
  let seq = 0;
  const tables: Record<string, Table> = {
    dm_projects: {
      cols: {
        id: col(true, uid), tenant_id: col(true), ref: col(true), name: col(true), kind: col(true, () => "full"), source_type: col(true), target_type: col(true), access: col(true),
        stage: col(true, () => "setup"), cutover: col(), options: col(true, () => ({})), signed_off_by: col(), signed_off_at: col(), signed_off_run: col(), created_by: col(),
        created_at: col(true, iso), updated_at: col(true, iso),
      },
      unique: [{ name: "pk", cols: ["id"] }, { name: "dm_projects_tenant_id_id_key", cols: ["tenant_id", "id"] }, { name: "dm_projects_tenant_id_ref_key", cols: ["tenant_id", "ref"] }],
    },
    dm_systems: child({
      role: col(true), product: col(true), config: col(true, () => ({})), secrets: col(), status: col(true, () => "new"), message: col(), checked_at: col(), info: col(true, () => ({})), updated_at: col(true, iso),
    }, [{ name: "dm_systems_project_id_role_key", cols: ["project_id", "role"] }]),
    dm_bridges: child({
      token_hash: col(true), last_seen_at: col(), version: col(), machine: col(), schema: col(), revoked_at: col(), created_at: col(true, iso),
    }, [{ name: "dm_bridges_token_hash_key", cols: ["token_hash"] }]),
    dm_companies: child({
      old_code: col(true), old_name: col(true, () => ""), old_currency: col(), mode: col(true, () => "as_is"), new_code: col(true, () => ""), new_name: col(true, () => ""), new_currency: col(),
      key_prefix: col(true, () => ""), restart_numbers: col(true, () => true),
    }, [{ name: "dm_companies_project_id_old_code_key", cols: ["project_id", "old_code"] }]),
    dm_objects: child({
      object: col(true), included: col(true, () => true), fields: col(true, () => []), columns: col(true, () => []), total: col(true, () => 0), ready: col(true, () => 0), waiting: col(true, () => 0),
      loaded: col(true, () => 0), failed: col(true, () => 0), read_at: col(),
    }, [{ name: "dm_objects_project_id_object_key", cols: ["project_id", "object"] }]),
    dm_values: child({
      list: col(true), old_value: col(true), new_value: col(), origin: col(true, () => "auto"), used: col(true, () => 0),
    }, [{ name: "dm_values_project_id_list_old_value_key", cols: ["project_id", "list", "old_value"] }]),
    dm_target_values: child({ list: col(true), value: col(true), label: col(true, () => "") }, [{ name: "dm_target_values_project_id_list_value_key", cols: ["project_id", "list", "value"] }]),
    dm_records: child({
      object: col(true), old_company: col(true), old_key: col(true), new_company: col(), new_key: col(), title: col(true, () => ""), raw: col(true), data: col(),
      state: col(true, () => "read"), problems: col(true, () => []), loaded_run: col(), updated_at: col(true, iso),
    }, [{ name: "dm_records_project_id_object_old_company_old_key_key", cols: ["project_id", "object", "old_company", "old_key"] }]),
    dm_runs: child({
      no: col(true), kind: col(true), status: col(true, () => "running"), tag: col(true), started_by: col(), started_at: col(true, iso), finished_at: col(), loaded: col(true, () => 0),
      failed: col(true, () => 0), message: col(),
    }, [{ name: "dm_runs_project_id_no_key", cols: ["project_id", "no"] }, { name: "dm_runs_one_running", cols: ["project_id"], where: (r) => r.status === "running" }]),
    dm_totals: child({ run_id: col(), metric: col(true), company: col(true), old_amount: col(), new_amount: col() }, [], { numeric: ["old_amount", "new_amount"] }),
    dm_module_files: child({
      name: col(true), kind: col(true), size: col(true, () => 0), module: col(), step: col(), row_count: col(true, () => 0), columns: col(true, () => []), summary: col(true, () => ({})), created_by: col(), created_at: col(true, iso),
    }, [{ name: "dm_module_files_project_id_name_key", cols: ["project_id", "name"] }]),
    dm_module_answers: child({
      module: col(true), key: col(true), value: col(), source: col(true), answered_by: col(), answered_at: col(true, iso), detail: col(), later_at: col(),
    }, [{ name: "dm_module_answers_project_id_module_key_key", cols: ["project_id", "module", "key"] }]),
    dm_module_steps: child({
      module: col(true), step: col(true), status: col(true, () => "todo"), file_name: col(), columns: col(true, () => []), row_count: col(true, () => 0), rows_sealed: col(), mapping: col(true, () => []),
      proposal: col(), model: col(), checked: col(), extra: col(true, () => ({})), done_by: col(), done_at: col(), updated_at: col(true, iso),
      source_sealed: col(), source_at: col(), source_count: col(), there_sealed: col(), there_at: col(),
    }, [{ name: "dm_module_steps_project_id_module_step_key", cols: ["project_id", "module", "step"] }]),
    dm_jobs: child({
      run_id: col(), seq: col(true, () => ++seq), kind: col(true), worker: col(true, () => "server"), object: col(), company: col(), metric: col(), status: col(true, () => "queued"),
      attempts: col(true, () => 0), not_before: col(true, iso), state: col(true, () => ({})), message: col(), created_at: col(true, iso),
    }, []),
  };
  const data: Record<string, Row[]> = Object.fromEntries(Object.keys(tables).map((t) => [t, []]));
  const log: LogEntry[] = [];
  const clone = <T,>(v: T): T => structuredClone(v);
  const cmp = (a: unknown, b: unknown): number => (a === b ? 0 : a === null || a === undefined ? -1 : b === null || b === undefined ? 1 : (a as string) < (b as string) ? -1 : 1);

  const eqv = (a: unknown, b: unknown): boolean => (a === b || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b)));
  const makeErr = (code: string, message: string): Err => ({ code, message });

  function checkRow(table: string, row: Row, ignore?: Row): Err | null {
    const def = tables[table];
    for (const [c, d] of Object.entries(def.cols)) if (d.notNull && (row[c] === null || row[c] === undefined)) return makeErr("23502", `null value in column "${c}" of relation "${table}" violates not-null constraint`);
    for (const u of def.unique) {
      if (u.where && !u.where(row)) continue;
      const clash = data[table].find((o) => o !== ignore && (!u.where || u.where(o)) && u.cols.every((c) => eqv(o[c], row[c])));
      if (clash) return makeErr("23505", `duplicate key value violates unique constraint "${u.name}"`);
    }
    if (def.child && !data.dm_projects.some((p) => p.id === row.project_id && p.tenant_id === row.tenant_id)) return makeErr("23503", `insert or update on table "${table}" violates foreign key constraint`);
    if (row.run_id && !data.dm_runs.some((r) => r.id === row.run_id)) return makeErr("23503", `run_id of "${table}" violates foreign key constraint`);
    return null;
  }
  function toDb(table: string, input: Row): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(input)) {
      if (!(k in tables[table].cols)) throw new Error(`fake: unknown column ${table}.${k}`);
      out[k] = tables[table].numeric?.includes(k) && typeof v === "number" ? v.toFixed(4) : clone(v);
    }
    return out;
  }
  function withDefaults(table: string, input: Row): Row {
    const out = toDb(table, input);
    for (const [c, d] of Object.entries(tables[table].cols)) if (out[c] === undefined) out[c] = d.def ? d.def() : null;
    return out;
  }
  const cascade = (projectId: unknown): void => {
    for (const [t, def] of Object.entries(tables)) if (def.child) data[t] = data[t].filter((r) => r.project_id !== projectId);
  };

  type Filter = (r: Row) => boolean;
  class Query implements PromiseLike<{ data: unknown; error: Err | null; count?: number | null }> {
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private filters: Filter[] = [];
    private eqs: Record<string, unknown> = {};
    private ins: Record<string, number> = {};
    private orders: { col: string; asc: boolean }[] = [];
    private lim: number | null = null;
    private rng: [number, number] | null = null;
    private payload: Row[] = [];
    private patch: Row = {};
    private returning = false;
    private one: "single" | "maybe" | null = null;
    private head = false;
    private wantCount = false;
    private conflict: string[] = [];
    private selectCols = "*";
    constructor(private table: string) {}

    select(cols = "*", o?: { count?: string; head?: boolean }) {
      this.selectCols = cols;
      if (this.op !== "select") this.returning = true;
      if (o?.count) this.wantCount = true;
      if (o?.head) this.head = true;
      return this;
    }
    insert(rows: Row | Row[]) {
      this.op = "insert";
      this.payload = Array.isArray(rows) ? rows : [rows];
      return this;
    }
    upsert(rows: Row | Row[], o?: { onConflict?: string }) {
      this.op = "upsert";
      this.payload = Array.isArray(rows) ? rows : [rows];
      this.conflict = (o?.onConflict ?? "id").split(",");
      return this;
    }
    update(p: Row) {
      this.op = "update";
      this.patch = p;
      return this;
    }
    delete() {
      this.op = "delete";
      return this;
    }
    eq(c: string, v: unknown) {
      this.eqs[c] = v;
      const path = c.split("->>");
      this.filters.push((r) => (path.length === 2 ? String((r[path[0]] as Row | null)?.[path[1]] ?? "") === String(v ?? "") : (r[c] ?? null) === (v ?? null)));
      return this;
    }
    neq(c: string, v: unknown) {
      this.filters.push((r) => r[c] !== v);
      return this;
    }
    in(c: string, vs: unknown[]) {
      this.ins[c] = vs.length;
      if (vs.length > 200) throw new Error(`fake: .in("${c}") with ${vs.length} values; keep lists at 200 or fewer`);
      this.filters.push((r) => vs.includes(r[c]));
      return this;
    }
    is(c: string, v: null) {
      this.filters.push((r) => (r[c] ?? null) === v);
      return this;
    }
    gt(c: string, v: string) {
      this.filters.push((r) => cmp(r[c], v) > 0);
      return this;
    }
    or(expr: string) {
      const parts = expr.split(",").map((p) => /^(\w+)\.ilike\.\*(.*)\*$/.exec(p));
      if (parts.some((p) => !p)) throw new Error(`fake: cannot read or(${expr})`);
      this.filters.push((r) => parts.some((p) => String(r[(p as RegExpExecArray)[1]] ?? "").toLowerCase().includes((p as RegExpExecArray)[2].toLowerCase())));
      return this;
    }
    order(c: string, o?: { ascending?: boolean }) {
      this.orders.push({ col: c, asc: o?.ascending !== false });
      return this;
    }
    limit(n: number) {
      this.lim = n;
      return this;
    }
    range(a: number, b: number) {
      this.rng = [a, b];
      return this;
    }
    single() {
      this.one = "single";
      return this;
    }
    maybeSingle() {
      this.one = "maybe";
      return this;
    }

    then<A, B>(ok?: ((v: { data: unknown; error: Err | null; count?: number | null }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
      return Promise.resolve().then(() => Promise.resolve()).then(() => this.exec()).then(ok, bad);
    }

    private exec(): { data: unknown; error: Err | null; count?: number | null } {
      const t = this.table;
      if (opts.missing === "PGRST205") return { data: null, error: makeErr("PGRST205", `Could not find the table 'public.${t}' in the schema cache`) };
      if (!tables[t] || opts.missing) return { data: null, error: makeErr("42P01", `relation "${t}" does not exist`) };
      const named = [...this.selectCols.split(",").map((c) => c.trim()), ...this.payload.flatMap((p) => Object.keys(p)), ...Object.keys(this.patch)];
      const gone = opts.without?.find((c) => named.includes(c));
      if (gone) return { data: null, error: makeErr("42703", `column ${t}.${gone} does not exist`) };
      const rowsIn = this.op === "insert" || this.op === "upsert" ? this.payload.length : 0;
      log.push({ table: t, op: this.op, eq: { ...this.eqs }, ins: { ...this.ins }, rows: rowsIn, selectCols: this.selectCols, tenants: [...new Set(this.payload.map((p) => p.tenant_id))], projects: [...new Set(this.payload.map((p) => p.project_id))] });
      if (rowsIn > 500) throw new Error(`fake: ${rowsIn} rows in one statement; keep batches at 500 or fewer`);
      const match = (): Row[] => data[t].filter((r) => this.filters.every((f) => f(r)));
      const shape = (rows: Row[]): Row[] => {
        const cols = this.selectCols === "*" ? null : this.selectCols.split(",").map((c) => c.trim());
        return rows.map((r) => clone(cols ? Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) : r));
      };
      const finish = (rows: Row[], count?: number): { data: unknown; error: Err | null; count?: number | null } => {
        if (this.one) {
          if (rows.length > 1) return { data: null, error: makeErr("PGRST116", "multiple rows returned") };
          if (rows.length === 0 && this.one === "single") return { data: null, error: makeErr("PGRST116", "no rows returned") };
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null, count };
      };

      if (this.op === "select") {
        let rows = match();
        for (const o of [...this.orders].reverse()) rows = [...rows].sort((a, b) => (o.asc ? 1 : -1) * cmp(a[o.col], b[o.col]));
        if (this.orders.length === 0) rows = [...rows];
        const total = rows.length;
        if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
        if (this.lim !== null) rows = rows.slice(0, this.lim);
        rows = rows.slice(0, 1000);
        if (this.head) return { data: null, error: null, count: total };
        return finish(shape(rows), this.wantCount ? total : undefined);
      }
      if (this.op === "insert" || this.op === "upsert") {
        opts.hooks?.beforeInsert?.(t, this.payload);
        const keyCols = this.conflict;
        const seen = new Set<string>();
        const staged: Row[] = [];
        const touched: Row[] = [];
        for (const p of this.payload) {
          const converted = toDb(t, p);
          if (this.op === "upsert") {
            const key = JSON.stringify(keyCols.map((c) => converted[c]));
            if (seen.has(key)) return { data: null, error: makeErr("21000", "ON CONFLICT DO UPDATE command cannot affect row a second time") };
            seen.add(key);
            const hit = data[t].find((o) => keyCols.every((c) => eqv(o[c], converted[c])));
            if (hit) {
              const next = { ...hit, ...converted };
              const e = checkRow(t, next, hit);
              if (e) return { data: null, error: e };
              staged.push(next);
              touched.push(hit);
              continue;
            }
          }
          const row = withDefaults(t, p);
          const e = checkRow(t, row);
          if (e) return { data: null, error: e };
          // Rows of one statement may not clash with each other either.
          const inner = staged.find((s) => tables[t].unique.some((u) => (!u.where || (u.where(s) && u.where(row))) && u.cols.every((c) => eqv(s[c], row[c]))));
          if (inner) return { data: null, error: makeErr("23505", "duplicate key value violates unique constraint (same statement)") };
          staged.push(row);
          touched.push(row);
        }
        // All or nothing, like one statement.
        const live = new Set(data[t]);
        const replace = new Map<Row, Row>();
        const added: Row[] = [];
        staged.forEach((row, i) => (live.has(touched[i]) ? replace.set(touched[i], row) : added.push(row)));
        data[t] = [...data[t].map((r) => replace.get(r) ?? r), ...added];
        return this.returning ? finish(shape(staged)) : { data: null, error: null };
      }
      if (this.op === "update") {
        const rows = match();
        const patch = toDb(t, this.patch);
        const next = rows.map((r) => ({ r, n: { ...r, ...patch } }));
        for (const { r, n } of next) {
          const e = checkRow(t, n, r);
          if (e) return { data: null, error: e };
        }
        for (const { r, n } of next) data[t][data[t].indexOf(r)] = n;
        return this.returning ? finish(shape(next.map((x) => x.n))) : { data: null, error: null };
      }
      const rows = match();
      data[t] = data[t].filter((r) => !rows.includes(r));
      if (t === "dm_projects") for (const r of rows) cascade(r.id);
      if (t === "dm_runs") for (const r of rows) for (const c of ["dm_totals", "dm_jobs"]) data[c] = data[c].filter((x) => x.run_id !== r.id);
      return this.returning ? finish(shape(rows)) : { data: null, error: null };
    }
  }

  const client = { from: (t: string) => new Query(t) };
  return { client, log, data, tables };
}
