import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fetchAllStrict } from "../src/lib/admin/pagination.ts";
import {
  computeAdminPlatformAnalytics,
  resolveAnalyticsWindow,
  toMytDayKey,
} from "../src/lib/analytics/metrics.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("1. Admin accounts are excluded from Registered Members, Student/Staff counts, and Measured Active Users", () => {
  const now = Date.parse("2026-11-29T08:00:00Z");
  const stats = computeAdminPlatformAnalytics(
    {
      adminUserIds: ["admin-1"],
      profiles: [
        { id: "admin-1", university_role: "staff", status: "active", created_at: "2026-11-01T00:00:00Z", last_active_at: "2026-11-28T00:00:00Z" },
        { id: "stu-1", university_role: "student", status: "active", created_at: "2026-11-01T00:00:00Z", last_active_at: "2026-11-28T00:00:00Z" },
        { id: "stu-2", university_role: "student", status: "suspended", created_at: "2026-11-02T00:00:00Z", last_active_at: null },
        { id: "staff-1", university_role: "staff", status: "active", created_at: "2026-11-03T00:00:00Z", last_active_at: null },
      ],
      listings: [],
      orders: [],
      orderItems: [],
      checkoutSessions: [],
      legacyPayments: [],
      refunds: [],
      views: [
        { viewer_id: "admin-1", listing_id: "l1", viewed_at: "2026-11-28T05:00:00Z" },
        { viewer_id: "staff-1", listing_id: "l1", viewed_at: "2026-11-28T05:00:00Z" },
      ],
      favourites: [],
      serviceRequests: [],
      freeNotices: [],
      freeClaims: [],
      reviews: [],
      reports: [],
      disputes: [],
    },
    resolveAnalyticsWindow("30d", now)
  );

  assert.equal(stats.overview.totalMembers, 3);
  assert.equal(stats.overview.studentsCount, 2);
  assert.equal(stats.overview.staffCount, 1);
  assert.equal(stats.overview.restrictedCount, 1);
  // stu-1 (last_active_at) + staff-1 (listing_view); admin-1 excluded even though it had both!
  assert.equal(stats.overview.measuredActiveUsers, 2);
});

test("2. Strict payment evidence verification excludes unverified paid_at-only and cancelled orders", () => {
  const now = Date.parse("2026-11-29T08:00:00Z");
  const stats = computeAdminPlatformAnalytics(
    {
      adminUserIds: [],
      profiles: [],
      listings: [],
      orders: [
        // Verified via unified checkout_session
        { id: "o1", buyer_id: "b1", seller_id: "s1", checkout_session_id: "cs1", subtotal_sen: 2000, commission_sen: 40, seller_net_sen: 1960, status: "paid", paid_at: "2026-11-26T10:00:00Z", completed_at: null, created_at: "2026-11-26T10:00:00Z" },
        // Unverified: has paid_at on order, but NO paid checkout_session or legacy payment!
        { id: "o2", buyer_id: "b1", seller_id: "s1", checkout_session_id: "cs-unpaid", subtotal_sen: 5000, commission_sen: 100, seller_net_sen: 4900, status: "paid", paid_at: "2026-11-26T11:00:00Z", completed_at: null, created_at: "2026-11-26T11:00:00Z" },
        // Verified via legacy standalone payment
        { id: "o3", buyer_id: "b2", seller_id: "s1", checkout_session_id: null, subtotal_sen: 1000, commission_sen: 20, seller_net_sen: 980, status: "completed", paid_at: "2026-11-26T12:00:00Z", completed_at: "2026-11-26T13:00:00Z", created_at: "2026-11-26T12:00:00Z" },
      ],
      orderItems: [],
      checkoutSessions: [
        { id: "cs1", status: "paid", payment_status: "paid", paid_at: "2026-11-26T10:00:00Z" },
        { id: "cs-unpaid", status: "pending_payment", payment_status: "unpaid", paid_at: null },
      ],
      legacyPayments: [
        { order_id: "o3", status: "paid", verified_at: "2026-11-26T12:00:00Z" },
      ],
      refunds: [],
      views: [],
      favourites: [],
      serviceRequests: [],
      freeNotices: [],
      freeClaims: [],
      reviews: [],
      reports: [],
      disputes: [],
    },
    resolveAnalyticsWindow("30d", now)
  );

  assert.equal(stats.overview.verifiedTransactions, 2);
  assert.equal(stats.overview.grossProductSalesSen, 3000);
  assert.equal(stats.overview.netProductSalesSen, 3000);
});

test("3. MYT custom date boundaries respect UTC+8 midnight accurately", () => {
  // 2026-11-25T16:00:00Z === 2026-11-26T00:00:00+08:00 (start of Nov 26 MYT)
  // 2026-11-26T15:59:59Z === 2026-11-26T23:59:59+08:00 (end of Nov 26 MYT)
  // 2026-11-26T16:00:00Z === 2026-11-27T00:00:00+08:00 (start of Nov 27 MYT — must be excluded!)
  assert.equal(toMytDayKey("2026-11-25T16:00:00Z"), "2026-11-26");
  assert.equal(toMytDayKey("2026-11-26T15:59:59Z"), "2026-11-26");
  assert.equal(toMytDayKey("2026-11-26T16:00:00Z"), "2026-11-27");

  const win = resolveAnalyticsWindow("custom", Date.now(), "2026-11-26", "2026-11-26");
  assert.equal(win.startMs, Date.parse("2026-11-25T16:00:00.000Z"));
  assert.equal(win.endMs, Date.parse("2026-11-26T15:59:59.999Z"));
});

test("4. fetchAllStrict fails explicitly when dataset exceeds maxPages * pageSize instead of silently truncating", async () => {
  const exact4 = [1, 2, 3, 4];
  const okRes = await fetchAllStrict(async (from, to) => ({
    data: exact4.slice(from, to + 1),
    error: null,
  }), 2, 2);
  assert.equal(okRes.error, null);
  assert.deepEqual(okRes.data, exact4);

  const overflow5 = [1, 2, 3, 4, 5];
  const failRes = await fetchAllStrict(async (from, to) => ({
    data: overflow5.slice(from, to + 1),
    error: null,
  }), 2, 2);
  assert.ok(failRes.error && failRes.error.includes("exceeded"), "Must fail explicitly on overflow");
  assert.deepEqual(failRes.data, []);
});

test("5. Operational navigation, simplified Requires Attention, and corrected labels/CSV scopes are wired", () => {
  const dash = read("src/components/admin/AdminDashboardClient.tsx");
  assert.match(dash, /href: "\/admin\/reports\?reportsStatus=open"/);
  assert.match(dash, /href: "\/admin\/disputes"/);
  assert.match(dash, /href: "\/admin\/refunds\?status=pending_execution"/);
  assert.match(dash, /label: "Community Reports"/);
  assert.match(dash, /label: "Active Disputes"/);
  assert.match(dash, /label: "Refunds Awaiting Execution"/);
  assert.doesNotMatch(dash, /Refund exceptions/i);
  assert.doesNotMatch(dash, /Withdrawal exceptions/i);
  assert.match(dash, /label="Sellers with Published Listings"/);
  assert.match(dash, /title="All Posts by Type"/);
  assert.match(dash, /Saved Favourites \(Current Total\)/);
  assert.match(dash, /Period rate \(/);

  const routeData = read("src/lib/admin/route-data.ts");
  assert.match(routeData, /if \(rq\.status === "open"\)/);
  assert.match(routeData, /st !== "submitted" && st !== "under_review"/);
  assert.match(routeData, /\.eq\("status", "pending_execution"\)/);

  const finClient = read("src/components/admin/AdminFinancialsClient.tsx");
  assert.doesNotMatch(finClient, /value="exceptions"/);
  assert.match(finClient, /value="pending_execution"/);
  assert.match(finClient, /value="failed"/);
  assert.match(finClient, /value="reconciliation_required"/);

  const finPage = read("src/app/admin/financials/page.tsx");
  assert.match(finPage, /All-Time Ledger/);

  const csvRoute = read("src/app/api/admin/analytics/export/route.ts");
  assert.match(csvRoute, /period: "Current", section: "Trust & Safety", metric: "Open Reports/);
  assert.match(csvRoute, /period: "Current", section: "Trust & Safety", metric: "Active Disputes"/);
  assert.match(csvRoute, /period: "All time", section: "Overview", metric: "Total Registered Members"/);
});

test("6. Phase A-D (D-1): All 9 admin Server Actions invalidate /admin layout and affected buyer/seller paths", () => {
  const mkt = read("src/app/marketplace-actions.ts");
  const disp = read("src/app/disputes/actions.ts");
  const fin = read("src/app/financials/actions.ts");

  // Count layout-scoped /admin revalidations across the 9 targeted actions
  const mktAdminLayoutMatches = mkt.match(/revalidatePath\("\/admin", "layout"\)/g) ?? [];
  assert.ok(mktAdminLayoutMatches.length >= 5, "All 5 admin moderation actions in marketplace-actions.ts must revalidate /admin layout");
  assert.match(mkt, /revalidatePath\("\/seller\/listings"\)/);
  assert.match(mkt, /revalidatePath\(`\/listing\/\$\{input\.listingId\}`\)/);
  assert.match(mkt, /revalidatePath\("\/seller\/reviews"\)/);
  assert.match(mkt, /revalidatePath\("\/listing\/\[id\]", "page"\)/);

  const dispAdminLayoutMatches = disp.match(/revalidatePath\("\/admin", "layout"\)/g) ?? [];
  assert.ok(dispAdminLayoutMatches.length >= 2, "Both admin dispute actions must revalidate /admin layout");

  const finAdminLayoutMatches = fin.match(/revalidatePath\("\/admin", "layout"\)/g) ?? [];
  assert.ok(finAdminLayoutMatches.length >= 2, "Both admin financial actions must revalidate /admin layout");
});
