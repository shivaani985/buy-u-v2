const TAB_ROUTE_MAP: Record<string, string> = {
  entrepreneurship: "/admin/entrepreneurship",
  users: "/admin/users",
  listings: "/admin/listings",
  "free-items": "/admin/free-items",
  reports: "/admin/reports",
  reviews: "/admin/reviews",
  catalog: "/admin/catalogue",
  catalogue: "/admin/catalogue",
  audit: "/admin/audit-logs",
  "audit-logs": "/admin/audit-logs",
};

const FINANCE_ROUTE_MAP: Record<string, string> = {
  overview: "/admin/financials",
  payments: "/admin/payments",
  refunds: "/admin/refunds",
  withdrawals: "/admin/withdrawals",
};

/**
 * Resolves legacy `/admin?...` deep links (e.g. from historical notifications or bookmarks)
 * into their dedicated App Router routes while preserving query parameters.
 * Returns `null` when the request should remain on `/admin` (Dashboard).
 */
export function resolveLegacyAdminRedirect(
  sp: Record<string, string | undefined>
): string | null {
  const dispute = sp.dispute?.trim();
  if (dispute) {
    const qs = new URLSearchParams({ dispute }).toString();
    return `/admin/disputes?${qs}`;
  }

  const finance = sp.finance?.trim().toLowerCase();
  if (finance && FINANCE_ROUTE_MAP[finance]) {
    return FINANCE_ROUTE_MAP[finance];
  }

  const rawTab = sp.tab?.trim().toLowerCase();
  if (rawTab && rawTab !== "analytics" && TAB_ROUTE_MAP[rawTab]) {
    const targetPath = TAB_ROUTE_MAP[rawTab];
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === "tab" || v === undefined || v === "") continue;
      next.set(k, v);
    }
    const qs = next.toString();
    return qs ? `${targetPath}?${qs}` : targetPath;
  }

  const report = sp.report?.trim();
  if (report) {
    const qs = new URLSearchParams({ report }).toString();
    return `/admin/reports?${qs}`;
  }

  return null;
}
