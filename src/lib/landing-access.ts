const memberSections = new Set([
  "account", "cart", "checkout", "favourites", "free-items", "listing", "listings",
  "marketplace", "messages", "notifications", "orders", "requests", "rewards", "sell", "seller", "services", "store",
]);

/** Route-level guest gating. Existing page and action authorization still checks roles and ownership. */
export function guestRouteAccess(pathname: string): "member" | "admin" | "api" | "public" {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // The router handles malformed encodings.
  }
  const canonical = decoded.replace(/\/+$/, "") || "/";
  const section = canonical.split("/")[1] ?? "";
  if (section === "admin") return canonical === "/admin/login" ? "public" : "admin";
  if (section === "api") {
    return canonical === "/api/payments/toyyibpay/callback" ||
      canonical === "/api/internal/rewards-worker" ||
      canonical === "/api/internal/email-worker" ||
      /^\/api\/landing-preview\/[0-9a-f]{64}$/.test(canonical) ? "public" : "api";
  }
  return memberSections.has(section) ? "member" : "public";
}
