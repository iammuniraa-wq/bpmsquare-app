// PostgREST answers at most 1,000 rows; this reads them all.
type Page = PromiseLike<{ data: unknown[] | null; error: { code?: string; message: string } | null }>;
export async function fetchAllRows<T>(page: (from: number, to: number) => Page, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < size) return out;
  }
}
