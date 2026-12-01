/**
 * Reusable deterministic server-side pagination, filtering & search helpers
 * for Buy-U Admin Console lists.
 */

export interface AdminListQuery {
  page: number;
  pageSize: number;
  q: string;
  status: string;
}

export interface AdminPaginatedSlice<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  q: string;
  status: string;
  error?: string;
}

export function parseAdminListQuery(
  params: Record<string, string | undefined>,
  prefix: string,
  defaultPageSize = 20
): AdminListQuery {
  const rawPage = Number(params[`${prefix}Page`] ?? "1");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const q = (params[`${prefix}Q`] ?? "").trim().slice(0, 120);
  const status = (params[`${prefix}Status`] ?? "all").trim().toLowerCase() || "all";
  return { page, pageSize: defaultPageSize, q, status };
}

export function paginateAdminItems<T>(
  allItems: T[],
  query: AdminListQuery,
  error?: string
): AdminPaginatedSlice<T> {
  if (error) {
    return {
      items: [],
      page: 1,
      pageSize: query.pageSize,
      totalCount: 0,
      totalPages: 1,
      q: query.q,
      status: query.status,
      error,
    };
  }
  const totalCount = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / query.pageSize));
  const safePage = Math.min(query.page, totalPages);
  const start = (safePage - 1) * query.pageSize;
  return {
    items: allItems.slice(start, start + query.pageSize),
    page: safePage,
    pageSize: query.pageSize,
    totalCount,
    totalPages,
    q: query.q,
    status: query.status,
  };
}

/**
 * Strict deterministic paginated table fetch that surfaces errors instead of
 * silently returning empty/truncated arrays.
 */
export async function fetchAllStrict<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 50
): Promise<{ data: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await fetchPage(from, to);
    if (res.error) {
      return { data: [], error: res.error.message || "Database read failed." };
    }
    const batch = res.data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) {
      return { data: rows, error: null };
    }
  }
  // Probe 1 row past the configured ceiling so > maxPages * pageSize fails explicitly instead of silently truncating
  const overflowCheck = await fetchPage(maxPages * pageSize, maxPages * pageSize);
  if (overflowCheck.error) {
    return { data: [], error: overflowCheck.error.message || "Database read failed." };
  }
  if ((overflowCheck.data ?? []).length > 0) {
    return {
      data: [],
      error: `Dataset exceeded the ${maxPages * pageSize}-row admin fetch limit.`,
    };
  }
  return { data: rows, error: null };
}
