// Supabase returns at most 1000 rows per request, whatever .limit() asks for, and very long
// "in (...)" lists make the request address too long. These helpers read everything in parts.
// Pure (no imports), so they can be unit-tested directly.
export const PAGE_ROWS = 1000;
export const IN_CHUNK = 100;

type Result = { data: any[] | null; error: any };

// build() must return a fresh query each time, with a stable order (end with a unique column such as id).
export async function fetchAll(build: () => { range: (from: number, to: number) => PromiseLike<Result> }): Promise<{ data: any[]; error: any }> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await build().range(from, from + PAGE_ROWS - 1);
    if (error) return { data: rows, error };
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE_ROWS) return { data: rows, error: null };
  }
}

// Same, for rows that belong to a list of ids. Rows of one id always stay together and in the query's order.
export async function fetchAllIn(ids: string[], build: (chunk: string[]) => { range: (from: number, to: number) => PromiseLike<Result> }): Promise<{ data: any[]; error: any }> {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += IN_CHUNK) chunks.push(ids.slice(start, start + IN_CHUNK));
  const parts = await Promise.all(chunks.map(chunk => fetchAll(() => build(chunk))));
  return { data: parts.flatMap(part => part.data), error: parts.find(part => part.error)?.error ?? null };
}
