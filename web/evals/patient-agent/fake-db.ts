// An in-memory stand-in for the Supabase client, just wide enough for the WhatsApp
// handler, the six tools and the reply guard. Reads come from fixture tables; writes
// change only these arrays. No network client is ever created here, so an eval run
// cannot touch the live database.

import type { Db } from "@/lib/supabase/admin";

export type Row = Record<string, unknown>;
export type Write = { table: string; op: "insert" | "update" | "delete"; values?: unknown; filters: Filter[] };
type Filter = { col: string; op: "eq" | "gte" | "is"; value: unknown };
type Rpc = (args: Record<string, unknown>) => unknown;

/** Arrays compare in Postgres literal form, so `.eq("substance_ids", "{1,2}")` matches `[1, 2]`. */
function key(v: unknown): string {
  if (Array.isArray(v)) return `{${v.join(",")}}`;
  return v === null || v === undefined ? "\u0000null" : String(v);
}

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every((f) =>
    f.op === "eq" ? key(row[f.col]) === key(f.value) : f.op === "is" ? (row[f.col] ?? null) === f.value : String(row[f.col] ?? "") >= String(f.value),
  );
}

class Query implements PromiseLike<{ data: unknown; error: null }> {
  private filters: Filter[] = [];
  private op: "select" | "insert" | "update" | "delete" = "select";
  private values: Row | Row[] | undefined;
  private orderBy: { col: string; asc: boolean } | undefined;
  private max: number | undefined;
  private one: "single" | "maybe" | undefined;

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  select() {
    return this;
  }
  insert(values: Row | Row[]) {
    this.op = "insert";
    this.values = values;
    return this;
  }
  /** Only the `ignoreDuplicates` form the webhook claim uses: inserts the row unless one with the same key exists. */
  upsert(values: Row, opts: { onConflict: string; ignoreDuplicates: true }) {
    const cols = opts.onConflict.split(",");
    const rows = (this.db.tables[this.table] ??= []);
    if (rows.some((r) => cols.every((c) => key(r[c]) === key(values[c])))) return this;
    return this.insert(values);
  }
  update(values: Row) {
    this.op = "update";
    this.values = values;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push({ col, op: "eq", value });
    return this;
  }
  is(col: string, value: null) {
    this.filters.push({ col, op: "is", value });
    return this;
  }
  /** Accepted and not evaluated: the webhook lease. An eval runs one delivery at a time, so no lease is ever held. */
  or() {
    return this;
  }
  gte(col: string, value: unknown) {
    this.filters.push({ col, op: "gte", value });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, asc: opts?.ascending !== false };
    return this;
  }
  limit(n: number) {
    this.max = n;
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

  private run(): { data: unknown; error: null } {
    const rows = (this.db.tables[this.table] ??= []);
    let out: Row[];
    if (this.op === "insert") {
      const list = (Array.isArray(this.values) ? this.values : [this.values ?? {}]).map((v) => this.db.fill(this.table, v));
      rows.push(...list);
      this.db.writes.push({ table: this.table, op: "insert", values: this.values, filters: [] });
      out = list;
    } else if (this.op === "update") {
      out = rows.filter((r) => matches(r, this.filters));
      for (const r of out) Object.assign(r, structuredClone(this.values));
      this.db.writes.push({ table: this.table, op: "update", values: structuredClone(this.values), filters: this.filters });
    } else if (this.op === "delete") {
      out = rows.filter((r) => matches(r, this.filters));
      this.db.tables[this.table] = rows.filter((r) => !out.includes(r));
      this.db.writes.push({ table: this.table, op: "delete", filters: this.filters });
    } else {
      out = rows.filter((r) => matches(r, this.filters));
    }
    if (this.orderBy) {
      const { col, asc } = this.orderBy;
      out = [...out].sort((a, b) => (String(a[col] ?? "") < String(b[col] ?? "") ? -1 : String(a[col] ?? "") > String(b[col] ?? "") ? 1 : 0) * (asc ? 1 : -1));
    }
    if (this.max !== undefined) out = out.slice(0, this.max);
    const copy = structuredClone(out);
    if (this.one) return { data: copy[0] ?? null, error: null };
    return { data: copy, error: null };
  }

  then<A = { data: unknown; error: null }, B = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onfulfilled, onrejected);
  }
}

export class FakeDb {
  readonly writes: Write[] = [];
  readonly rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  private seq = 1;

  constructor(
    readonly tables: Record<string, Row[]>,
    private readonly rpcs: Record<string, Rpc>,
  ) {}

  /** Defaults a real table would fill in. */
  fill(table: string, values: Row): Row {
    const row: Row = { ...structuredClone(values) };
    if (row.id === undefined) row.id = table === "conversation" ? `conv-${this.seq++}` : this.seq++;
    if (table === "conversation") {
      row.status ??= "open";
      row.started_at ??= new Date().toISOString();
      row.rule_checks ??= [];
      row.outcome ??= null;
      row.heads_up_id ??= null;
      row.provider_ref ??= null;
    }
    return row;
  }

  from(table: string) {
    return new Query(this, table);
  }

  async rpc(name: string, args: Record<string, unknown>) {
    this.rpcCalls.push({ name, args });
    const fn = this.rpcs[name];
    if (!fn) return { data: null, error: { message: `rpc ${name} has no fixture` } };
    return { data: fn(args), error: null };
  }

  /** Typed as the real client for the product code; only the calls above exist. */
  asDb(): Db {
    return this as unknown as Db;
  }
}
