import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  computeAdminPlatformAnalytics,
  resolveAnalyticsWindow,
} from "../src/lib/analytics/metrics.ts";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

const NOW_MS = Date.parse("2026-12-05T12:00:00+08:00");
const DAY = 24 * 60 * 60 * 1000;

function baseDataset(overrides = {}) {
  return {
    adminUserIds: ["admin-1"],
    profiles: [
      { id: "admin-1", university_role: "staff", status: "active", created_at: "2026-01-01T00:00:00Z" },
      { id: "buyer-1", university_role: "student", status: "active", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-new", university_role: "student", status: "active", faculty: "FKI", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-ret", university_role: "student", status: "active", faculty: "FKAL", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-none", university_role: "student", status: "active", faculty: "FKI", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-prev-only", university_role: "student", status: "active", faculty: "FKI", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-preloved", university_role: "student", status: "active", faculty: "FKI", created_at: "2026-01-01T00:00:00Z" },
      { id: "s-service", university_role: "student", status: "active", faculty: "FKI", created_at: "2026-01-01T00:00:00Z" },
    ],
    listings: [
      { id: "l-new-food", seller_id: "s-new", title: "Nasi Lemak", kind: "business", category_id: "food", is_food: true, quantity: 10, reserved_quantity: 0, status: "published", created_at: "2026-10-01T00:00:00Z" },
      { id: "l-ret-arch", seller_id: "s-ret", title: "Archived Donut", kind: "business", category_id: "food", is_food: true, quantity: 0, reserved_quantity: 0, status: "archived", created_at: "2026-09-01T00:00:00Z" },
      { id: "l-none", seller_id: "s-none", title: "Notebook Pack", kind: "business", category_id: "stationery", is_food: false, quantity: 5, reserved_quantity: 0, status: "published", created_at: "2026-10-15T00:00:00Z" },
      { id: "l-prev-only", seller_id: "s-prev-only", title: "Sticker Set", kind: "business", category_id: "stationery", is_food: false, quantity: 5, reserved_quantity: 0, status: "published", created_at: "2026-09-01T00:00:00Z" },
      { id: "l-preloved", seller_id: "s-preloved", title: "Used Calc", kind: "pre_loved", category_id: "tech", is_food: false, quantity: 1, reserved_quantity: 0, status: "published", created_at: "2026-10-01T00:00:00Z" },
      { id: "l-service", seller_id: "s-service", title: "Tutoring", kind: "service", category_id: "services", is_food: false, quantity: 1, reserved_quantity: 0, status: "published", created_at: "2026-10-01T00:00:00Z" },
    ],
    orders: [
      // s-new: first-ever qualifying business sale in 30d period (food business)
      { id: "o-new-1", buyer_id: "buyer-1", seller_id: "s-new", checkout_session_id: "cs-1", subtotal_sen: 1200, commission_sen: 24, seller_net_sen: 1176, status: "completed", paid_at: new Date(NOW_MS - 3 * DAY).toISOString(), completed_at: new Date(NOW_MS - 2 * DAY).toISOString(), created_at: new Date(NOW_MS - 3 * DAY).toISOString() },
      // s-new: second order in same period (must still count s-new once)
      { id: "o-new-2", buyer_id: "buyer-1", seller_id: "s-new", checkout_session_id: "cs-2", subtotal_sen: 800, commission_sen: 16, seller_net_sen: 784, status: "completed", paid_at: new Date(NOW_MS - 1 * DAY).toISOString(), completed_at: new Date(NOW_MS - 1 * DAY).toISOString(), created_at: new Date(NOW_MS - 1 * DAY).toISOString() },
      // s-ret: one qualifying sale before 30d window AND one in 30d window (even though listing is now archived)
      { id: "o-ret-old", buyer_id: "buyer-1", seller_id: "s-ret", checkout_session_id: "cs-3", subtotal_sen: 1500, commission_sen: 30, seller_net_sen: 1470, status: "completed", paid_at: new Date(NOW_MS - 45 * DAY).toISOString(), completed_at: new Date(NOW_MS - 44 * DAY).toISOString(), created_at: new Date(NOW_MS - 45 * DAY).toISOString() },
      { id: "o-ret-cur", buyer_id: "buyer-1", seller_id: "s-ret", checkout_session_id: "cs-4", subtotal_sen: 1500, commission_sen: 30, seller_net_sen: 1470, status: "completed", paid_at: new Date(NOW_MS - 5 * DAY).toISOString(), completed_at: new Date(NOW_MS - 4 * DAY).toISOString(), created_at: new Date(NOW_MS - 5 * DAY).toISOString() },
      // s-prev-only: qualifying sale before 30d window, NONE in 30d window -> belongs in No completed sales
      { id: "o-prev-only", buyer_id: "buyer-1", seller_id: "s-prev-only", checkout_session_id: "cs-5", subtotal_sen: 1000, commission_sen: 20, seller_net_sen: 980, status: "completed", paid_at: new Date(NOW_MS - 40 * DAY).toISOString(), completed_at: new Date(NOW_MS - 39 * DAY).toISOString(), created_at: new Date(NOW_MS - 40 * DAY).toISOString() },
      // s-none: cancelled order & fully refunded order in period -> still No completed sales
      { id: "o-none-cancel", buyer_id: "buyer-1", seller_id: "s-none", checkout_session_id: null, subtotal_sen: 500, commission_sen: 10, seller_net_sen: 490, status: "cancelled", paid_at: null, completed_at: null, created_at: new Date(NOW_MS - 2 * DAY).toISOString() },
      { id: "o-none-refund", buyer_id: "buyer-1", seller_id: "s-none", checkout_session_id: "cs-6", subtotal_sen: 1000, commission_sen: 20, seller_net_sen: 980, status: "completed", paid_at: new Date(NOW_MS - 2 * DAY).toISOString(), completed_at: new Date(NOW_MS - 2 * DAY).toISOString(), created_at: new Date(NOW_MS - 2 * DAY).toISOString() },
      // Pre-loved & service completed orders must be excluded
      { id: "o-preloved", buyer_id: "buyer-1", seller_id: "s-preloved", checkout_session_id: "cs-7", subtotal_sen: 2500, commission_sen: 50, seller_net_sen: 2450, status: "completed", paid_at: new Date(NOW_MS - 2 * DAY).toISOString(), completed_at: new Date(NOW_MS - 2 * DAY).toISOString(), created_at: new Date(NOW_MS - 2 * DAY).toISOString() },
      { id: "o-service", buyer_id: "buyer-1", seller_id: "s-service", checkout_session_id: "cs-8", subtotal_sen: 3000, commission_sen: 60, seller_net_sen: 2940, status: "completed", paid_at: new Date(NOW_MS - 2 * DAY).toISOString(), completed_at: new Date(NOW_MS - 2 * DAY).toISOString(), created_at: new Date(NOW_MS - 2 * DAY).toISOString() },
    ],
    orderItems: [
      { order_id: "o-new-1", listing_id: "l-new-food", title_snapshot: "Nasi Lemak", unit_sen: 1200, quantity: 1, is_service: false },
      { order_id: "o-new-2", listing_id: "l-new-food", title_snapshot: "Nasi Lemak", unit_sen: 800, quantity: 1, is_service: false },
      { order_id: "o-ret-old", listing_id: "l-ret-arch", title_snapshot: "Archived Donut", unit_sen: 1500, quantity: 1, is_service: false },
      { order_id: "o-ret-cur", listing_id: "l-ret-arch", title_snapshot: "Archived Donut", unit_sen: 1500, quantity: 1, is_service: false },
      { order_id: "o-prev-only", listing_id: "l-prev-only", title_snapshot: "Sticker Set", unit_sen: 1000, quantity: 1, is_service: false },
      { order_id: "o-none-cancel", listing_id: "l-none", title_snapshot: "Notebook Pack", unit_sen: 500, quantity: 1, is_service: false },
      { order_id: "o-none-refund", listing_id: "l-none", title_snapshot: "Notebook Pack", unit_sen: 1000, quantity: 1, is_service: false },
      { order_id: "o-preloved", listing_id: "l-preloved", title_snapshot: "Used Calc", unit_sen: 2500, quantity: 1, is_service: false },
      { order_id: "o-service", listing_id: "l-service", title_snapshot: "Tutoring", unit_sen: 3000, quantity: 1, is_service: true },
    ],
    checkoutSessions: [
      { id: "cs-1", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 3 * DAY).toISOString() },
      { id: "cs-2", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 1 * DAY).toISOString() },
      { id: "cs-3", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 45 * DAY).toISOString() },
      { id: "cs-4", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 5 * DAY).toISOString() },
      { id: "cs-5", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 40 * DAY).toISOString() },
      { id: "cs-6", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 2 * DAY).toISOString() },
      { id: "cs-7", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 2 * DAY).toISOString() },
      { id: "cs-8", status: "paid", payment_status: "paid", paid_at: new Date(NOW_MS - 2 * DAY).toISOString() },
    ],
    legacyPayments: [],
    refunds: [
      { order_id: "o-none-refund", refund_type: "full", refund_amount_sen: 1000, commission_reversal_sen: 20, seller_deduction_sen: 980, status: "succeeded" },
    ],
    views: [],
    favourites: [],
    serviceRequests: [],
    freeNotices: [{ id: "fn-1", contributor_id: "s-none", status: "active", spot_id: null, created_at: new Date(NOW_MS - DAY).toISOString(), pickup_location: "Blok Alpha" }],
    freeClaims: [],
    reviews: [],
    reports: [],
    disputes: [],
    ...overrides,
  };
}

test("SE-P01 & SE-P12: UI renders refined 4-card entrepreneurship layout and export matches", () => {
  const ui = read("src/components/admin/AdminEntrepreneurshipClient.tsx");
  assert.doesNotMatch(ui, /Seller Adoption Funnel/);
  assert.doesNotMatch(ui, /Campus Seller & Revenue Mix/);
  assert.doesNotMatch(ui, /maxSegmentSellers/);
  assert.match(ui, /Campus Marketplace Activity/);
  assert.match(ui, /Student participation across marketplace activities\./);
  assert.match(ui, /Participation categories may include the same student\./);
  assert.match(ui, /Student Business Sales Progress/);
  assert.match(ui, /Sales achievement of student business sellers within the selected period\./);
  assert.match(ui, /First-time successful sellers/);
  assert.match(ui, /No student business participation data for this period\./);
  assert.match(ui, /Student Business Earnings/);
  assert.match(ui, /Total Net Sales/);
  assert.match(ui, /Before platform commission/);
  assert.match(ui, /Seller Earnings/);
  assert.match(ui, /Before withdrawals/);
  assert.match(ui, /Platform Commission/);
  assert.match(ui, /Average Earnings per Active Seller/);
  assert.match(ui, /Entrepreneurship by Faculty/);
  assert.match(ui, /#4E2A84/);
  assert.match(ui, /#589FA5/);
  assert.match(ui, /#D8D3E1/);

  const skel = read("src/components/loading/workspace.tsx");
  assert.match(skel, /EntrepreneurshipLoading[\s\S]*grid-cols-1 gap-3 pt-1 sm:grid-cols-2/);

  const exp = read("src/app/api/admin/analytics/export/route.ts");
  assert.match(exp, /businessParticipation\.totalBusinessSellers/);
  assert.match(exp, /Student Business Participation — New Successful Sellers/);
  assert.match(exp, /Student Business Participation — Returning Successful Sellers/);
  assert.match(exp, /Student Business Participation — No Completed Sales/);
  assert.match(exp, /studentsCount === 1 \? "student" : "students".*staff/);
});

test("SE-P02 to SE-P08 & SE-P11: Mutually exclusive cohorts, food inclusion, preloved/service/refund exclusion, 100% reconciliation", () => {
  const stats = computeAdminPlatformAnalytics(
    baseDataset(),
    resolveAnalyticsWindow("30d", NOW_MS),
    NOW_MS
  );
  const bp = stats.entrepreneurship.businessParticipation;
  assert.equal(bp.totalBusinessSellers, 4);
  assert.equal(bp.newSuccessfulSellers, 1); // s-new (multiple orders counted once; food business included)
  assert.equal(bp.returningSuccessfulSellers, 1); // s-ret (archived listing still included via qualifying period sale)
  assert.equal(bp.noCompletedSalesSellers, 2); // s-none (cancelled + full refund) + s-prev-only (no sales in period)
  assert.equal(
    bp.newSuccessfulSellers + bp.returningSuccessfulSellers + bp.noCompletedSalesSellers,
    bp.totalBusinessSellers
  );
  assert.equal(bp.newSuccessfulPct, 25);
  assert.equal(bp.returningSuccessfulPct, 25);
  assert.equal(bp.noCompletedSalesPct, 50);
  assert.equal(bp.newSuccessfulPct + bp.returningSuccessfulPct + bp.noCompletedSalesPct, 100);
});

test("SE-P09: Reporting period changes (all time vs 7d vs 30d) update participation classifications", () => {
  const allTime = computeAdminPlatformAnalytics(
    baseDataset(),
    resolveAnalyticsWindow("all", NOW_MS),
    NOW_MS
  ).entrepreneurship.businessParticipation;
  // All-time has no "before period", so all 3 sellers with qualifying sales are New successful sellers
  assert.equal(allTime.totalBusinessSellers, 4);
  assert.equal(allTime.newSuccessfulSellers, 3);
  assert.equal(allTime.returningSuccessfulSellers, 0);
  assert.equal(allTime.noCompletedSalesSellers, 1);
  assert.equal(allTime.newSuccessfulPct + allTime.returningSuccessfulPct + allTime.noCompletedSalesPct, 100);

  // 7d window excludes s-ret (45d & 5d -> still returning in 7d) and excludes orders >7d ago
  const sevenDay = computeAdminPlatformAnalytics(
    baseDataset(),
    resolveAnalyticsWindow("7d", NOW_MS),
    NOW_MS
  ).entrepreneurship.businessParticipation;
  assert.equal(sevenDay.totalBusinessSellers, 4);
  assert.equal(sevenDay.newSuccessfulSellers, 1);
  assert.equal(sevenDay.returningSuccessfulSellers, 1);
  assert.equal(sevenDay.noCompletedSalesSellers, 2);
});

test("SE-P10 & SE-P13: Empty cohort & zero-sale cohorts avoid NaN/div-by-zero and preserve unrelated KPIs", () => {
  const emptyStats = computeAdminPlatformAnalytics(
    baseDataset({ profiles: [], listings: [], orders: [], orderItems: [], checkoutSessions: [], refunds: [], freeNotices: [] }),
    resolveAnalyticsWindow("30d", NOW_MS),
    NOW_MS
  );
  const bp = emptyStats.entrepreneurship.businessParticipation;
  assert.deepEqual(bp, {
    totalBusinessSellers: 0,
    newSuccessfulSellers: 0,
    returningSuccessfulSellers: 0,
    noCompletedSalesSellers: 0,
    newSuccessfulPct: 0,
    returningSuccessfulPct: 0,
    noCompletedSalesPct: 0,
  });
  assert.equal(emptyStats.entrepreneurship.studentBusinessSalesSen, 0);
  assert.equal(emptyStats.entrepreneurship.repeatBuyers, 0);
});
