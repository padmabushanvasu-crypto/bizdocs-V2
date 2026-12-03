// Shared read helpers for display-only screens. READ-ONLY by construction:
// nothing here can insert, update, delete or call an RPC.
//
// PostgREST silently caps a response at about 1,000 rows
// (STOCK_LIFECYCLE_GOVERNANCE.md §6). Every list read goes through
// fetchAllPages so it either returns the complete list or throws — never a
// short list that looks complete.

export const PAGE = 1000;
export const MAX_PAGES = 20;
/** Keeps .in() lists bounded: 100 UUIDs is about 3.7 KB of URL. */
export const ID_CHUNK = 100;

// The generated Supabase types do not cover the views these screens read, so
// query builders are passed around untyped (the codebase convention) and each
// result is given a row type by the caller.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Query = any;

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Runs a query page by page. `build` must return a fresh, deterministically
 * ordered query each call. Throws on any error, and if the page cap is hit.
 */
export async function fetchAllPages<T>(label: string, build: () => Query): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read ${label}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
  throw new Error(`${label} has more than ${PAGE * MAX_PAGES} rows; refusing to show a partial list.`);
}
