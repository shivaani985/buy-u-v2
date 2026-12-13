// LOGIC: DEFAULT IN-STOCK FILTER — Keeps "In stock only" ON by default and saves manual OFF per user session
export const IN_STOCK_PREF_COOKIE = "buyu_in_stock_pref";

export function getInStockScope(userId: string | null | undefined): string {
  return userId ? `u:${userId}` : "guest";
}

/**
 * Resolves the Marketplace "In stock only" toggle state:
 * - Explicit URL param wins (`inStock=0` -> OFF, `inStock=1` -> ON).
 * - Otherwise, respects the current user's session cookie (`<scope>:0` -> OFF).
 * - Defaults to ON (`true`) for fresh sessions or when switching accounts.
 */
export function resolveMarketplaceInStock(input: {
  urlParam?: string | null;
  cookieValue?: string | null;
  userId?: string | null;
}): boolean {
  if (input.urlParam === "0") return false;
  if (input.urlParam === "1") return true;
  const scope = getInStockScope(input.userId);
  if (input.cookieValue === `${scope}:0`) return false;
  return true;
}

export function buildInStockOffCookieHeader(userId: string | null | undefined): string {
  const value = encodeURIComponent(`${getInStockScope(userId)}:0`);
  return `${IN_STOCK_PREF_COOKIE}=${value}; path=/; SameSite=Lax`;
}

export function buildClearInStockCookieHeader(): string {
  return `${IN_STOCK_PREF_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}
