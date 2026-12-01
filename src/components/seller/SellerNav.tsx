"use client";

/**
 * Legacy horizontal Seller Hub pill navigation is superseded by the shared
 * SellerSidebar inside SellerDashboardLayout (SH01 — Soft Contemporary Workspace).
 * Retained as a no-op export so unmigrated seller subpages remain compatible
 * without rendering duplicate navigation.
 */
export function SellerNav(_props: { newOrderCount?: number }) {
  return null;
}
