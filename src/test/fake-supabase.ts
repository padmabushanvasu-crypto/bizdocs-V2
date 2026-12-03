// Test helper: a chainable stand-in for the Supabase query builder that records
// every call, so tests can assert which tables were read, how they were
// filtered, and that nothing was written.

export interface RecordedQuery {
  table: string;
  calls: { method: string; args: unknown[] }[];
}

export type FakeHandler = (q: RecordedQuery) => { data?: unknown[] | null; error?: { message: string } | null };

export function createFakeSupabase(handler: FakeHandler) {
  const queries: RecordedQuery[] = [];
  const rpcCalls: string[] = [];

  const from = (table: string) => {
    const q: RecordedQuery = { table, calls: [] };
    queries.push(q);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
              try {
                const res = handler(q);
                let data = res.data ?? null;
                const range = q.calls.find((c) => c.method === "range");
                if (data && range) data = data.slice(range.args[0] as number, (range.args[1] as number) + 1);
                return Promise.resolve({ data, error: res.error ?? null }).then(resolve, reject);
              } catch (e) {
                return Promise.reject(e).then(resolve, reject);
              }
            };
          }
          return (...args: unknown[]) => {
            q.calls.push({ method: prop, args });
            return builder;
          };
        },
      }
    );
    return builder;
  };

  return {
    client: {
      from,
      rpc: (name: string) => {
        rpcCalls.push(name);
        return Promise.resolve({ data: null, error: null });
      },
    },
    queries,
    rpcCalls,
  };
}

export const WRITE_METHODS = ["insert", "update", "delete", "upsert"];

export function hasCall(q: RecordedQuery, method: string, firstArg?: unknown, secondArg?: unknown): boolean {
  return q.calls.some(
    (c) =>
      c.method === method &&
      (firstArg === undefined || c.args[0] === firstArg) &&
      (secondArg === undefined || c.args[1] === secondArg)
  );
}

/**
 * Applies the recorded eq / in / is(null) / lt / gt / like filters to a row
 * list, so a test can hold one small dataset and let each query select from
 * it the way the database would. Other calls (select, order, range) are ignored
 * here; range is applied by the fake itself.
 */
export function applyFilters<T extends Record<string, unknown>>(q: RecordedQuery, rows: T[]): T[] {
  let out = rows;
  for (const c of q.calls) {
    const [col, val] = c.args as [string, unknown];
    if (c.method === "eq") out = out.filter((r) => r[col] === val);
    else if (c.method === "in") out = out.filter((r) => (val as unknown[]).includes(r[col]));
    else if (c.method === "is" && val === null) out = out.filter((r) => r[col] == null);
    else if (c.method === "lt") out = out.filter((r) => r[col] != null && (r[col] as string | number) < (val as string | number));
    else if (c.method === "gt") out = out.filter((r) => r[col] != null && (r[col] as string | number) > (val as string | number));
    else if (c.method === "like" || c.method === "ilike") {
      const pattern = String(val);
      const needle = pattern.replace(/%/g, "").toLowerCase();
      out = out.filter((r) => {
        const v = String(r[col] ?? "").toLowerCase();
        if (pattern.startsWith("%") && pattern.endsWith("%")) return v.includes(needle);
        if (pattern.startsWith("%")) return v.endsWith(needle);
        if (pattern.endsWith("%")) return v.startsWith(needle);
        return v === needle;
      });
    }
  }
  return out;
}
