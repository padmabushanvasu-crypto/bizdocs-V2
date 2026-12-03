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
