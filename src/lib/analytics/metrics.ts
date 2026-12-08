/**
 * Authoritative Analytics Engine for:
 *   - Phase 8E: Seller Business Analytics
 *   - Phase 9A: Admin Platform Analytics
 *   - Section 11: Student Entrepreneurship Insights & Community Impact
 *
 * Uses exact integer sen, Malaysian timezone (UTC+8), authoritative payment verification,
 * zero double-counting, and spreadsheet formula-injection-safe CSV sanitization.
 */
import { isAuthoritativeOrderPaymentVerified } from "../financials/policy.ts";
import { computeCommunityImpact, computeRatingSummary } from "../marketplace/phase8.ts";

export type AnalyticsRangeKey = "7d" | "30d" | "90d" | "this_month" | "all" | "custom";

export interface StudentBusinessParticipation {
  totalBusinessSellers: number;
  newSuccessfulSellers: number;
  returningSuccessfulSellers: number;
  noCompletedSalesSellers: number;
  newSuccessfulPct: number;
  returningSuccessfulPct: number;
  noCompletedSalesPct: number;
}

export interface AnalyticsDateWindow {
  key: AnalyticsRangeKey;
  startMs: number | null;
  endMs: number;
  prevStartMs: number | null;
  prevEndMs: number | null;
}

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function resolveAnalyticsWindow(
  range: AnalyticsRangeKey,
  nowMs: number = Date.now(),
  customStartIso?: string | null,
  customEndIso?: string | null
): AnalyticsDateWindow {
  if (range === "all") {
    return { key: "all", startMs: null, endMs: nowMs, prevStartMs: null, prevEndMs: null };
  }
  if (range === "custom" && customStartIso && customEndIso) {
    // Date-only inputs (YYYY-MM-DD) span full MYT calendar days [00:00:00+08:00, 23:59:59.999+08:00]
    const normStart = /^\d{4}-\d{2}-\d{2}$/.test(customStartIso.trim())
      ? `${customStartIso.trim()}T00:00:00+08:00`
      : customStartIso;
    const normEnd = /^\d{4}-\d{2}-\d{2}$/.test(customEndIso.trim())
      ? `${customEndIso.trim()}T23:59:59.999+08:00`
      : customEndIso;
    const s = Date.parse(normStart);
    const e = Date.parse(normEnd);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e >= s) {
      const span = Math.max(DAY_MS, e - s);
      return { key: "custom", startMs: s, endMs: e, prevStartMs: s - span, prevEndMs: s };
    }
  }
  if (range === "this_month") {
    const myt = new Date(nowMs + MYT_OFFSET_MS);
    const monthStartUtc = Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth(), 1) - MYT_OFFSET_MS;
    const span = Math.max(DAY_MS, nowMs - monthStartUtc);
    return {
      key: "this_month",
      startMs: monthStartUtc,
      endMs: nowMs,
      prevStartMs: monthStartUtc - span,
      prevEndMs: monthStartUtc,
    };
  }
  const days = range === "90d" ? 90 : range === "30d" ? 30 : 7;
  const span = days * DAY_MS;
  return {
    key: range,
    startMs: nowMs - span,
    endMs: nowMs,
    prevStartMs: nowMs - span * 2,
    prevEndMs: nowMs - span,
  };
}

export function computeGrowthPct(current: number, previous: number | null): number | null {
  if (previous === null || previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function toMytDayKey(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (Number.isNaN(ms)) return "";
  const d = new Date(ms + MYT_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseMytDate(value?: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00+08:00`);
  return toMytDayKey(time) === value ? time : null;
}

export function resolveSellerReportingWindow(
  range: string | null | undefined,
  nowMs: number = Date.now(),
  start?: string | null,
  end?: string | null,
  fallback: "7d" | "30d" = "30d"
): AnalyticsDateWindow | null {
  if (range === "custom") {
    const startMs = parseMytDate(start);
    const lastDayMs = parseMytDate(end);
    if (startMs === null || lastDayMs === null || lastDayMs < startMs) return null;
    const endMs = lastDayMs + DAY_MS;
    return { key: range, startMs, endMs, prevStartMs: startMs - (endMs - startMs), prevEndMs: startMs };
  }
  const key = range === "7d" || range === "30d" || range === "90d" || range === "this_month" || range === "all"
    ? range : fallback;
  const window = resolveAnalyticsWindow(key, nowMs);
  if (key === "this_month" && window.startMs !== null) {
    const elapsed = nowMs - window.startMs;
    window.prevStartMs = elapsed > 0 ? window.startMs - elapsed : null;
    window.prevEndMs = elapsed > 0 ? window.startMs : null;
  }
  return window;
}

export function bucketSellerSalesTrend(
  trend: Array<{ day: string; salesSen: number; orders: number }>,
  window: AnalyticsDateWindow
) {
  const start = window.startMs ?? parseMytDate(trend[0]?.day);
  if (start === null || start >= window.endMs) return [];
  const dayStart = Math.floor((start + MYT_OFFSET_MS) / DAY_MS) * DAY_MS - MYT_OFFSET_MS;
  const days = Math.ceil((window.endMs - dayStart) / DAY_MS);
  const bucketDays = days <= 93 ? 1 : Math.max(7, Math.ceil(days / (93 * 7)) * 7);
  const buckets = Array.from({ length: Math.ceil(days / bucketDays) }, (_, index) => {
    const startMs = dayStart + index * bucketDays * DAY_MS;
    const lastMs = Math.min(window.endMs - 1, startMs + bucketDays * DAY_MS - 1);
    const first = toMytDayKey(startMs);
    const last = toMytDayKey(lastMs);
    return { day: first, label: first === last ? first : `${first} – ${last}`, salesSen: 0, orders: 0 };
  });
  for (const point of trend) {
    const time = parseMytDate(point.day);
    if (time === null) continue;
    const bucket = buckets[Math.floor((time - dayStart) / (bucketDays * DAY_MS))];
    if (!bucket) continue;
    bucket.salesSen += point.salesSen;
    bucket.orders += point.orders;
  }
  return buckets;
}

function inRange(iso: string | null | undefined, startMs: number | null, endMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  if (startMs !== null && ms < startMs) return false;
  return ms <= endMs;
}

export interface AnalyticsDatasetInput {
  adminUserIds?: string[];
  profiles: Array<{
    id: string;
    university_role: string;
    status: string;
    faculty?: string | null;
    created_at: string;
    last_active_at?: string | null;
  }>;
  listings: Array<{
    id: string;
    seller_id: string;
    title: string;
    kind: string;
    category_id: string;
    is_food: boolean;
    availability_mode?: string | null;
    has_variants?: boolean;
    image_paths?: string[] | null;
    quantity: number;
    reserved_quantity: number;
    status: string;
    created_at: string;
  }>;
  orders: Array<{
    id: string;
    buyer_id: string;
    seller_id: string;
    checkout_session_id: string | null;
    subtotal_sen: number;
    commission_sen: number;
    seller_net_sen: number;
    status: string;
    paid_at: string | null;
    completed_at: string | null;
    created_at: string;
  }>;
  orderItems: Array<{
    id?: string;
    order_id: string;
    listing_id: string | null;
    title_snapshot: string;
    unit_sen: number;
    quantity: number;
    is_service?: boolean | null;
    service_mode?: string | null;
  }>;
  checkoutSessions: Array<{
    id: string;
    buyer_id?: string | null;
    status: string;
    payment_status: string;
    paid_at: string | null;
  }>;
  legacyPayments: Array<{
    order_id: string;
    status: string;
    verified_at: string | null;
  }>;
  refunds: Array<{
    order_id: string;
    refund_type: string;
    refund_amount_sen: number;
    commission_reversal_sen: number;
    seller_deduction_sen: number;
    status: string;
  }>;
  views: Array<{ viewer_id: string; listing_id: string; viewed_at: string }>;
  favourites: Array<{ user_id: string; listing_id: string; created_at?: string | null }>;
  serviceRequests: Array<{
    id: string;
    listing_id: string;
    buyer_id: string;
    seller_id: string;
    status: string;
    created_at: string;
    completed_at?: string | null;
  }>;
  freeNotices: Array<{ id: string; contributor_id: string; status: string; spot_id: string | null; created_at: string; pickup_location?: string | null; expires_at?: string; renewed_at?: string | null }>;
  freeClaims: Array<{
    notice_id: string;
    donor_id: string;
    recipient_id: string;
    quantity: number;
    status: string;
    collected_at?: string | null;
    created_at: string;
  }>;
  reviews: Array<{
    id: string;
    listing_id: string | null;
    seller_id: string;
    rating: number;
    hidden: boolean;
    created_at: string;
  }>;
  reports: Array<{ id: string; reason: string; status: string; created_at: string; resolved_at?: string | null }>;
  disputes: Array<{ id: string; order_id: string; status: string; created_at: string; resolved_at?: string | null }>;
}

export type SellerAnalyticsDataset = Pick<AnalyticsDatasetInput,
  "listings" | "orders" | "orderItems" | "checkoutSessions" | "legacyPayments" | "refunds" | "views" | "favourites" | "reviews">;

/**
 * Exact integer-sen proportional allocation using largest-remainder distribution
 * (tie-broken deterministically by ascending index). Guarantees SUM(result) === totalNetSen
 * whenever totalWeight > 0, with zero floating-point rounding drift.
 * Note: Used for proportional order-level refund allocation estimates across multi-item orders.
 */
export function allocateProportionalSen(
  totalNetSen: number,
  lineGrossWeights: number[]
): number[] {
  const n = lineGrossWeights.length;
  if (n === 0) return [];
  const target = Math.max(0, Math.round(totalNetSen));
  const cleanWeights = lineGrossWeights.map((w) => Math.max(0, Math.round(w)));
  const totalWeight = cleanWeights.reduce((s, w) => s + w, 0);
  if (target === 0 || totalWeight === 0) {
    return new Array<number>(n).fill(0);
  }

  const allocations: number[] = new Array<number>(n).fill(0);
  const remainders: Array<{ index: number; rem: number }> = [];
  let allocatedSum = 0;

  for (let i = 0; i < n; i += 1) {
    const numerator = target * cleanWeights[i]!;
    const floorVal = Math.floor(numerator / totalWeight);
    const rem = numerator % totalWeight;
    allocations[i] = floorVal;
    allocatedSum += floorVal;
    remainders.push({ index: i, rem });
  }

  let residual = target - allocatedSum;
  remainders.sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.index - b.index));
  for (let i = 0; i < remainders.length && residual > 0; i += 1) {
    allocations[remainders[i]!.index]! += 1;
    residual -= 1;
  }

  return allocations;
}

const EXCLUDED_UNPAID = new Set(["pending_payment", "expired", "cancelled", "canceled", "failed"]);

export function computeSellerAnalytics(
  sellerId: string,
  data: SellerAnalyticsDataset,
  window: AnalyticsDateWindow
) {
  const inPeriod = (iso: string | null | undefined, start: number | null, end: number) => {
    const time = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(time) && (start === null || time >= start) && time < end;
  };
  const csById = new Map(data.checkoutSessions.map((c) => [c.id, c]));
  const payByOrder = new Map(data.legacyPayments.map((p) => [p.order_id, p]));
  const refundByOrder = new Map<string, { product: number; commRev: number; sellerDeduct: number }>();
  for (const r of data.refunds) {
    if (r.status === "succeeded") {
      const cur = refundByOrder.get(r.order_id) ?? { product: 0, commRev: 0, sellerDeduct: 0 };
      cur.product += r.refund_amount_sen;
      cur.commRev += r.commission_reversal_sen;
      cur.sellerDeduct += r.seller_deduction_sen;
      refundByOrder.set(r.order_id, cur);
    }
  }

  const sellerListings = data.listings.filter((l) => l.seller_id === sellerId);
  const listingsById = new Map(sellerListings.map((l) => [l.id, l]));
  const sellerOrders = Array.from(new Map(data.orders.filter((o) => {
    if (o.seller_id !== sellerId) return false;
    if (EXCLUDED_UNPAID.has(o.status.toLowerCase())) return false;
    return isAuthoritativeOrderPaymentVerified({
      order: o,
      checkoutSession: o.checkout_session_id ? csById.get(o.checkout_session_id) ?? null : null,
      legacyPayment: payByOrder.get(o.id) ?? null,
    });
  }).map((o) => [o.id, o])).values());

  const periodOrders = sellerOrders.filter((o) => inPeriod(o.paid_at, window.startMs, window.endMs));
  const prevOrders =
    window.prevStartMs !== null && window.prevEndMs !== null
      ? sellerOrders.filter((o) => inPeriod(o.paid_at, window.prevStartMs, window.prevEndMs!))
      : [];

  let grossSalesSen = 0;
  let executedRefundsSen = 0;
  let netSellerEarningsSen = 0;
  let netCommissionSen = 0;
  let completedOrders = 0;
  const trendMap = new Map<string, { day: string; salesSen: number; orders: number }>();

  for (const o of periodOrders) {
    const adj = refundByOrder.get(o.id);
    const refProd = adj?.product ?? 0;
    const commRev = adj?.commRev ?? 0;
    const selDeduct = adj?.sellerDeduct ?? 0;
    grossSalesSen += o.subtotal_sen;
    executedRefundsSen += refProd;
    netCommissionSen += Math.max(0, o.commission_sen - commRev);
    netSellerEarningsSen += Math.max(0, o.seller_net_sen - selDeduct);
    if (o.status === "completed") completedOrders += 1;

    const dk = toMytDayKey(o.paid_at ?? o.created_at);
    if (dk) {
      const cur = trendMap.get(dk) ?? { day: dk, salesSen: 0, orders: 0 };
      cur.salesSen += Math.max(0, o.subtotal_sen - refProd);
      cur.orders += 1;
      trendMap.set(dk, cur);
    }
  }

  let prevNetSalesSen = 0;
  for (const o of prevOrders) {
    const refProd = refundByOrder.get(o.id)?.product ?? 0;
    prevNetSalesSen += Math.max(0, o.subtotal_sen - refProd);
  }

  const netSalesSen = Math.max(0, grossSalesSen - executedRefundsSen);
  const periodOrderById = new Map(periodOrders.map((o) => [o.id, o]));
  const itemsByOrder = new Map<string, typeof data.orderItems>();
  for (const oi of data.orderItems) {
    if (!periodOrderById.has(oi.order_id)) continue;
    const arr = itemsByOrder.get(oi.order_id) ?? [];
    arr.push(oi);
    itemsByOrder.set(oi.order_id, arr);
  }

  const productPerf = new Map<
    string,
    {
      listingId: string;
      title: string;
      physicalUnitsPurchased: number;
      hasPhysicalPurchase: boolean;
      revenueSen: number;
      orders: Map<string, { buyerId: string; orderTs: number }>;
    }
  >();
  let physicalUnitsPurchased = 0;
  let unattributedRevenueSen = 0;
  const paidServiceOrders = new Set<string>();
  for (const ord of periodOrders) {
    const items = [...(itemsByOrder.get(ord.id) ?? [])].sort((a, b) => (a.id ?? "").localeCompare(b.id ?? ""));
    const refProd = refundByOrder.get(ord.id)?.product ?? 0;
    const netOrdSen = Math.max(0, ord.subtotal_sen - refProd);
    const lineAllocations = allocateProportionalSen(
      netOrdSen,
      items.map((it) => it.unit_sen * it.quantity)
    );
    unattributedRevenueSen += netOrdSen - lineAllocations.reduce((total, sen) => total + sen, 0);
    const orderTs = Date.parse(ord.paid_at ?? ord.created_at);

    for (let idx = 0; idx < items.length; idx += 1) {
      const oi = items[idx]!;
      const lid = oi.listing_id;
      // Historical data without a purchased classification can use a known seller listing.
      const service = oi.is_service === true || Boolean(oi.service_mode) ||
        (oi.is_service == null && lid !== null && listingsById.get(lid)?.kind === "service");
      if (service) paidServiceOrders.add(ord.id);
      else physicalUnitsPurchased += oi.quantity;
      const revenue = lineAllocations[idx] ?? 0;
      if (!lid) {
        unattributedRevenueSen += revenue;
        continue;
      }
      const cur = productPerf.get(lid) ?? {
        listingId: lid,
        title: oi.title_snapshot,
        physicalUnitsPurchased: 0,
        hasPhysicalPurchase: false,
        revenueSen: 0,
        orders: new Map<string, { buyerId: string; orderTs: number }>(),
      };
      if (!service) {
        cur.physicalUnitsPurchased += oi.quantity;
        cur.hasPhysicalPurchase = true;
      }
      cur.revenueSen += revenue;
      cur.orders.set(ord.id, { buyerId: ord.buyer_id, orderTs });
      productPerf.set(lid, cur);
    }
  }

  const periodViews = data.views.filter(
    (v) =>
      listingsById.has(v.listing_id) &&
      Boolean(v.viewer_id) &&
      v.viewer_id !== sellerId &&
      inPeriod(v.viewed_at, window.startMs, window.endMs)
  );
  // Earliest qualifying view timestamp per (listing, viewer) for true pre-purchase cohort attribution
  const firstViewByListingViewer = new Map<string, Map<string, number>>();
  for (const v of periodViews) {
    const ts = Date.parse(v.viewed_at);
    if (Number.isNaN(ts)) continue;
    const m = firstViewByListingViewer.get(v.listing_id) ?? new Map<string, number>();
    const prev = m.get(v.viewer_id);
    if (prev === undefined || ts < prev) m.set(v.viewer_id, ts);
    firstViewByListingViewer.set(v.listing_id, m);
  }
  const favCountByListing = new Map<string, number>();
  for (const f of data.favourites) {
    if (listingsById.has(f.listing_id)) {
      favCountByListing.set(f.listing_id, (favCountByListing.get(f.listing_id) ?? 0) + 1);
    }
  }

  const listingPerformance = sellerListings.map((l) => {
    const viewerMap = firstViewByListingViewer.get(l.id);
    const uniqueViewers = viewerMap?.size ?? 0;
    const perf = productPerf.get(l.id);
    const ordCount = perf?.orders.size ?? 0;
    const purchases = Array.from(perf?.orders.values() ?? []);
    const uniquePurchasers = new Set(purchases.map((e) => e.buyerId)).size;

    // P0.17: True attributable viewer-to-purchaser cohort (purchase timestamp >= qualifying view in window).
    // Strictly a subset of uniqueViewers — NEVER relies on clamping! Returns null (N/A) if unattributable.
    const attributablePurchasers = new Set<string>();
    if (viewerMap && perf) {
      for (const ev of purchases) {
        const firstViewTs = viewerMap.get(ev.buyerId);
        if (firstViewTs !== undefined && !Number.isNaN(ev.orderTs) && ev.orderTs >= firstViewTs) {
          attributablePurchasers.add(ev.buyerId);
        }
      }
    }

    const conversionPct =
      uniqueViewers > 0 && (ordCount === 0 || attributablePurchasers.size > 0)
        ? Number(((attributablePurchasers.size / uniqueViewers) * 100).toFixed(1))
        : null;
    const ordersPerViewer =
      uniqueViewers > 0 ? Number((ordCount / uniqueViewers).toFixed(2)) : null;

    return {
      id: l.id,
      title: l.title,
      kind: l.kind,
      status: l.status,
      availableStock: Math.max(0, l.quantity - l.reserved_quantity),
      views: periodViews.filter((v) => v.listing_id === l.id).length,
      uniqueViewers,
      uniquePurchasers,
      attributablePurchasers: attributablePurchasers.size,
      favourites: favCountByListing.get(l.id) ?? 0,
      physicalUnitsPurchased: perf?.hasPhysicalPurchase ? perf.physicalUnitsPurchased
        : perf || l.kind === "service" ? null : 0,
      verifiedPaidOrders: ordCount,
      revenueSen: perf?.revenueSen ?? 0,
      conversionPct,
      ordersPerViewer,
    };
  });

  const sellerServiceCompleted = periodOrders.filter((o) => o.status === "completed" && paidServiceOrders.has(o.id)).length;

  const sellerReviews = data.reviews.filter((r) => r.seller_id === sellerId);
  const ratingSummary = computeRatingSummary(sellerReviews);

  const ranked = Array.from(productPerf.values(), ({ listingId, title, physicalUnitsPurchased, revenueSen }) => ({
    listingId, title, physicalUnitsPurchased, revenueSen,
  }));
  const byUnits = ranked.filter((row) => row.physicalUnitsPurchased > 0)
    .sort((a, b) => b.physicalUnitsPurchased - a.physicalUnitsPurchased || a.listingId.localeCompare(b.listingId));
  const byRevenue = ranked.sort((a, b) => b.revenueSen - a.revenueSen || a.listingId.localeCompare(b.listingId));

  const insights: string[] = [];
  if (byRevenue[0] && byRevenue[0].revenueSen > 0) {
    insights.push(`Highest estimated net revenue in this period: ${byRevenue[0].title} (RM ${(byRevenue[0].revenueSen / 100).toFixed(2)}).`);
  }
  if (byUnits[0] && byUnits[0].listingId !== byRevenue[0]?.listingId) {
    insights.push(`Most physical units purchased in this period: ${byUnits[0].title} (${byUnits[0].physicalUnitsPurchased} units).`);
  }
  const highInterestLowConv = listingPerformance.find((l) => l.uniqueViewers >= 5 && l.verifiedPaidOrders === 0);
  if (highInterestLowConv) {
    insights.push(`"${highInterestLowConv.title}" had ${highInterestLowConv.uniqueViewers} recorded unique viewers and 0 verified paid orders in this period.`);
  }

  return {
    kpis: {
      grossSalesSen,
      executedRefundsSen,
      netSalesSen,
      salesGrowthPct: computeGrowthPct(netSalesSen, window.prevStartMs !== null ? prevNetSalesSen : null),
      verifiedOrders: periodOrders.length,
      completedOrders,
      physicalUnitsPurchased,
      averageOrderValueSen: periodOrders.length > 0 ? Math.round(netSalesSen / periodOrders.length) : null,
      netSellerEarningsSen,
      netCommissionSen,
      activeListings: sellerListings.filter((l) => l.status === "published").length,
      totalViews: periodViews.length,
      totalFavourites: Array.from(favCountByListing.values()).reduce((sum, count) => sum + count, 0),
      paidServiceOrders: paidServiceOrders.size,
      completedServices: sellerServiceCompleted,
      averageRating: ratingSummary.averageRating,
      reviewCount: ratingSummary.totalReviews,
    },
    salesTrend: Array.from(trendMap.values()).sort((a, b) => a.day.localeCompare(b.day)),
    topByUnits: byUnits.slice(0, 5),
    topByRevenue: byRevenue.slice(0, 5),
    listingPerformance,
    unattributedRevenueSen,
    ratingSummary,
    insights,
  };
}

export function computeAdminPlatformAnalytics(
  data: AnalyticsDatasetInput,
  window: AnalyticsDateWindow,
  nowMs = Date.now(),
) {
  const csById = new Map(data.checkoutSessions.map((c) => [c.id, c]));
  const payByOrder = new Map(data.legacyPayments.map((p) => [p.order_id, p]));
  const refundByOrder = new Map<string, { product: number; commRev: number; sellerDeduct: number }>();
  for (const r of data.refunds) {
    if (r.status === "succeeded") {
      const cur = refundByOrder.get(r.order_id) ?? { product: 0, commRev: 0, sellerDeduct: 0 };
      cur.product += r.refund_amount_sen;
      cur.commRev += r.commission_reversal_sen;
      cur.sellerDeduct += r.seller_deduction_sen;
      refundByOrder.set(r.order_id, cur);
    }
  }

  const verifiedOrdersAll = data.orders.filter((o) => {
    if (EXCLUDED_UNPAID.has(o.status)) return false;
    return isAuthoritativeOrderPaymentVerified({
      order: o,
      checkoutSession: o.checkout_session_id ? csById.get(o.checkout_session_id) ?? null : null,
      legacyPayment: payByOrder.get(o.id) ?? null,
    });
  });

  const periodOrders = verifiedOrdersAll.filter((o) => inRange(o.paid_at, window.startMs, window.endMs));
  const listingById = new Map(data.listings.map((l) => [l.id, l]));

  // Exclude dedicated administrator accounts from campus membership & participation statistics
  const adminIdSet = new Set(data.adminUserIds ?? []);
  const campusProfiles = data.profiles.filter((p) => !adminIdSet.has(p.id));

  // Genuine active users in period (dated platform events + last_active_at — NEVER merely status='active')
  const activeUserIds = new Set<string>();
  const activeUsersByDay = new Map<string, Set<string>>();
  function recordDatedActivity(iso: string | null | undefined, userId: string) {
    if (adminIdSet.has(userId) || !inRange(iso, window.startMs, window.endMs)) return;
    activeUserIds.add(userId);
    const dk = toMytDayKey(iso!);
    if (!dk) return;
    const s = activeUsersByDay.get(dk) ?? new Set<string>();
    s.add(userId);
    activeUsersByDay.set(dk, s);
  }

  for (const p of campusProfiles) {
    if (inRange(p.last_active_at, window.startMs, window.endMs)) activeUserIds.add(p.id);
  }
  for (const o of periodOrders) {
    recordDatedActivity(o.paid_at ?? o.created_at, o.buyer_id);
    recordDatedActivity(o.paid_at ?? o.created_at, o.seller_id);
  }
  for (const v of data.views) {
    recordDatedActivity(v.viewed_at, v.viewer_id);
  }
  for (const sr of data.serviceRequests) {
    recordDatedActivity(sr.created_at, sr.buyer_id);
    recordDatedActivity(sr.created_at, sr.seller_id);
  }
  for (const fc of data.freeClaims) {
    recordDatedActivity(fc.created_at, fc.donor_id);
    recordDatedActivity(fc.created_at, fc.recipient_id);
  }

  const orderItemsByOrder = new Map<string, typeof data.orderItems>();
  for (const oi of data.orderItems) {
    const arr = orderItemsByOrder.get(oi.order_id) ?? [];
    arr.push(oi);
    orderItemsByOrder.set(oi.order_id, arr);
  }

  // Student Entrepreneurship distinct cohorts (P0.9 & P0.17: strictly kind === 'business', never mixing via is_food)
  const studentBusinessListingIds = new Set(
    data.listings.filter((l) => l.kind === "business").map((l) => l.id)
  );
  const studentBusinessSellersPublished = new Set(
    data.listings
      .filter((l) => l.kind === "business" && l.status === "published")
      .map((l) => l.seller_id)
  );
  const preLovedSellers = new Set(
    data.listings.filter((l) => l.kind === "pre_loved").map((l) => l.seller_id)
  );
  const serviceProviders = new Set(
    data.listings.filter((l) => l.kind === "service" && l.status === "published").map((l) => l.seller_id)
  );

  // P0.17: Distinguish first-ever marketplace completed sale vs first-ever qualifying Student Business completed sale!
  // An earlier pre-loved sale NEVER disqualifies a seller's first Student Business sale.
  const earliestCompletedAnyBySeller = new Map<string, number>();
  const earliestCompletedBusinessBySeller = new Map<string, number>();
  const qualifyingBizSaleBeforePeriod = new Set<string>();
  const qualifyingBizSaleInPeriod = new Set<string>();
  for (const o of verifiedOrdersAll) {
    if (o.status !== "completed") continue;
    const ts = Date.parse(o.completed_at ?? o.paid_at ?? o.created_at);
    if (Number.isNaN(ts)) continue;
    const prevAny = earliestCompletedAnyBySeller.get(o.seller_id);
    if (prevAny === undefined || ts < prevAny) {
      earliestCompletedAnyBySeller.set(o.seller_id, ts);
    }
    const items = orderItemsByOrder.get(o.id) ?? [];
    const hasBizItem = items.some(
      (oi) => oi.listing_id !== null && studentBusinessListingIds.has(oi.listing_id)
    );
    if (hasBizItem) {
      const prevBiz = earliestCompletedBusinessBySeller.get(o.seller_id);
      if (prevBiz === undefined || ts < prevBiz) {
        earliestCompletedBusinessBySeller.set(o.seller_id, ts);
      }
      if (!adminIdSet.has(o.seller_id)) {
        const refProd = refundByOrder.get(o.id)?.product ?? 0;
        const netOrd = Math.max(0, o.subtotal_sen - refProd);
        const lineNetSales = allocateProportionalSen(
          netOrd,
          items.map((it) => it.unit_sen * it.quantity)
        );
        let bizNetSen = 0;
        for (let idx = 0; idx < items.length; idx += 1) {
          const oi = items[idx]!;
          if (oi.listing_id && studentBusinessListingIds.has(oi.listing_id) && !oi.is_service) {
            bizNetSen += lineNetSales[idx] ?? 0;
          }
        }
        if (bizNetSen > 0) {
          if (window.startMs !== null && ts < window.startMs) {
            qualifyingBizSaleBeforePeriod.add(o.seller_id);
          } else if ((window.startMs === null || ts >= window.startMs) && ts <= window.endMs) {
            qualifyingBizSaleInPeriod.add(o.seller_id);
          }
        }
      }
    }
  }
  let firstTimeSuccessfulSellers = 0;
  for (const firstTs of earliestCompletedAnyBySeller.values()) {
    if ((window.startMs === null || firstTs >= window.startMs) && firstTs <= window.endMs) {
      firstTimeSuccessfulSellers += 1;
    }
  }
  let firstTimeSuccessfulBusinessSellers = 0;
  for (const firstTs of earliestCompletedBusinessBySeller.values()) {
    if ((window.startMs === null || firstTs >= window.startMs) && firstTs <= window.endMs) {
      firstTimeSuccessfulBusinessSellers += 1;
    }
  }

  let grossSalesSen = 0;
  let executedRefundsSen = 0;
  let netCommissionSen = 0;
  let completedOrders = 0;
  const salesByDay = new Map<string, number>();
  const salesByCat = new Map<string, number>();
  const sellerSales = new Map<string, number>();
  const buyerOrderCounts = new Map<string, number>();
  const activeBusinessSellersInPeriod = new Set<string>();
  let studentBusinessSalesSen = 0;
  let studentBusinessEarningsSen = 0;
  let completedStudentBusinessOrders = 0;
  let preLovedCompletedTransactions = 0;

  for (const o of periodOrders) {
    const adj = refundByOrder.get(o.id);
    const refProd = adj?.product ?? 0;
    const netOrd = Math.max(0, o.subtotal_sen - refProd);
    const netEarns = Math.max(0, o.seller_net_sen - (adj?.sellerDeduct ?? 0));
    grossSalesSen += o.subtotal_sen;
    executedRefundsSen += refProd;
    netCommissionSen += Math.max(0, o.commission_sen - (adj?.commRev ?? 0));
    if (o.status === "completed") completedOrders += 1;

    const dk = toMytDayKey(o.paid_at ?? o.created_at);
    if (dk) salesByDay.set(dk, (salesByDay.get(dk) ?? 0) + netOrd);
    sellerSales.set(o.seller_id, (sellerSales.get(o.seller_id) ?? 0) + netOrd);
    buyerOrderCounts.set(o.buyer_id, (buyerOrderCounts.get(o.buyer_id) ?? 0) + 1);

    const items = orderItemsByOrder.get(o.id) ?? [];
    const lineWeights = items.map((it) => it.unit_sen * it.quantity);
    // Exact integer-sen largest-remainder allocation: sum(lineNetSales) === netOrd & sum(lineNetEarns) === netEarns!
    const lineNetSales = allocateProportionalSen(netOrd, lineWeights);
    const lineNetEarns = allocateProportionalSen(netEarns, lineWeights);
    let hasBusinessItem = false;
    let hasPreLovedItem = false;
    let bizSales = 0;
    let bizEarns = 0;

    for (let idx = 0; idx < items.length; idx += 1) {
      const oi = items[idx]!;
      const listing = oi.listing_id ? listingById.get(oi.listing_id) : null;
      const cat = listing?.category_id ?? "other-goods";
      const allocSales = lineNetSales[idx] ?? 0;
      const allocEarns = lineNetEarns[idx] ?? 0;
      salesByCat.set(cat, (salesByCat.get(cat) ?? 0) + allocSales);

      if (oi.listing_id && studentBusinessListingIds.has(oi.listing_id)) {
        hasBusinessItem = true;
        bizSales += allocSales;
        bizEarns += allocEarns;
      } else if (listing && listing.kind === "pre_loved") {
        hasPreLovedItem = true;
      }
    }

    if (hasBusinessItem) {
      activeBusinessSellersInPeriod.add(o.seller_id);
      studentBusinessSalesSen += bizSales;
      studentBusinessEarningsSen += bizEarns;
      if (o.status === "completed") completedStudentBusinessOrders += 1;
    }
    if (hasPreLovedItem && o.status === "completed") {
      preLovedCompletedTransactions += 1;
    }
  }

  const periodServiceOrders = periodOrders.filter((o) => {
    const items = orderItemsByOrder.get(o.id) ?? [];
    return items.some(
      (oi) =>
        Boolean(oi.is_service) ||
        (oi.listing_id !== null && listingById.get(oi.listing_id)?.kind === "service")
    );
  });
  const periodLegacyServices = data.serviceRequests.filter((s) =>
    inRange(s.created_at, window.startMs, window.endMs)
  );
  // Paid service orders (orders table) and historical legacy requests (service_requests table) are disjoint; no double-counting.
  const completedServices =
    periodServiceOrders.filter((o) => o.status === "completed").length +
    periodLegacyServices.filter((s) => s.status === "completed").length;
  const acceptedServices =
    periodServiceOrders.length +
    periodLegacyServices.filter((s) =>
      ["accepted", "in_progress", "delivered", "completed"].includes(s.status)
    ).length;
  const totalServiceTransactions =
    periodServiceOrders.length + periodLegacyServices.length;

  const noticeboardPosts = data.freeNotices.filter((post) => Boolean(post.pickup_location));
  const noticeboard = {
    asOf: nowMs,
    total: noticeboardPosts.length,
    active: noticeboardPosts.filter((post) => post.status === "active" && Date.parse(post.expires_at ?? "") > nowMs).length,
    expired: noticeboardPosts.filter((post) => post.status === "active" && Date.parse(post.expires_at ?? "") <= nowMs).length,
    contributors: new Set(noticeboardPosts.map((post) => post.contributor_id)).size,
    renewed: noticeboardPosts.filter((post) => post.renewed_at).length,
  };

  const community = computeCommunityImpact({
    notices: data.freeNotices,
    claims: data.freeClaims.filter((c) => inRange(c.collected_at ?? c.created_at, window.startMs, window.endMs)),
  });

  const periodReports = data.reports.filter((r) => inRange(r.created_at, window.startMs, window.endMs));
  const periodDisputes = data.disputes.filter((d) => inRange(d.created_at, window.startMs, window.endMs));
  const repeatBuyers = Array.from(buyerOrderCounts.values()).filter((c) => c >= 2).length;
  // Count unified multi-seller checkout_session_id ONCE; standalone legacy orders count once each
  const verifiedCheckoutKeys = new Set(
    periodOrders.map((o) => (o.checkout_session_id ? `cs:${o.checkout_session_id}` : `ord:${o.id}`))
  );

  // Student Business Participation cohort: non-admin sellers with published business listings
  // created by period end, unioned with sellers who completed a qualifying business sale in period
  // (ensuring archived/removed listings with qualifying period sales are never excluded).
  const businessSellerCohort = new Set<string>(qualifyingBizSaleInPeriod);
  for (const l of data.listings) {
    if (l.kind !== "business" || l.status !== "published" || adminIdSet.has(l.seller_id)) continue;
    const createdTs = Date.parse(l.created_at);
    if (!Number.isNaN(createdTs) && createdTs > window.endMs) continue;
    businessSellerCohort.add(l.seller_id);
  }
  let newSuccessfulSellers = 0;
  let returningSuccessfulSellers = 0;
  let noCompletedSalesSellers = 0;
  for (const sellerId of businessSellerCohort) {
    if (qualifyingBizSaleInPeriod.has(sellerId)) {
      if (qualifyingBizSaleBeforePeriod.has(sellerId)) {
        returningSuccessfulSellers += 1;
      } else {
        newSuccessfulSellers += 1;
      }
    } else {
      noCompletedSalesSellers += 1;
    }
  }
  const totalBusinessSellers =
    newSuccessfulSellers + returningSuccessfulSellers + noCompletedSalesSellers;
  const [newSuccessfulPct, returningSuccessfulPct, noCompletedSalesPct] =
    totalBusinessSellers > 0
      ? allocateProportionalSen(100, [
          newSuccessfulSellers,
          returningSuccessfulSellers,
          noCompletedSalesSellers,
        ])
      : [0, 0, 0];
  const businessParticipation: StudentBusinessParticipation = {
    totalBusinessSellers,
    newSuccessfulSellers,
    returningSuccessfulSellers,
    noCompletedSalesSellers,
    newSuccessfulPct: newSuccessfulPct ?? 0,
    returningSuccessfulPct: returningSuccessfulPct ?? 0,
    noCompletedSalesPct: noCompletedSalesPct ?? 0,
  };

  return {
    overview: {
      totalMembers: campusProfiles.length,
      studentsCount: campusProfiles.filter((p) => p.university_role === "student").length,
      staffCount: campusProfiles.filter((p) => p.university_role === "staff").length,
      activeStatusCount: campusProfiles.filter((p) => p.status === "active").length,
      restrictedCount: campusProfiles.filter((p) => p.status !== "active").length,
      measuredActiveUsers: activeUserIds.size,
      newRegistrations: campusProfiles.filter((p) => inRange(p.created_at, window.startMs, window.endMs)).length,
      activeSellers: new Set(data.listings.filter((l) => l.status === "published").map((l) => l.seller_id)).size,
      activeListings: data.listings.filter((l) => l.status === "published").length,
      verifiedCheckouts: verifiedCheckoutKeys.size,
      verifiedTransactions: periodOrders.length,
      completedOrders,
      grossProductSalesSen: grossSalesSen,
      executedRefundsSen,
      netProductSalesSen: Math.max(0, grossSalesSen - executedRefundsSen),
      netPlatformCommissionSen: netCommissionSen,
      averageOrderValueSen: periodOrders.length > 0 ? Math.round(Math.max(0, grossSalesSen - executedRefundsSen) / periodOrders.length) : 0,
      completedServices,
      completedDonations: community.completedDonations,
    },
    listingsByType: {
      preLoved: data.listings.filter((l) => l.kind === "pre_loved").length,
      studentBusiness: data.listings.filter((l) => l.kind === "business").length,
      services: data.listings.filter((l) => l.kind === "service").length,
      freeItems: noticeboard.total,
    },
    salesTrend: Array.from(salesByDay.entries())
      .map(([day, amountSen]) => ({ day, amountSen }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    activeUsersTrend: Array.from(activeUsersByDay.entries())
      .map(([day, set]) => ({ day, users: set.size }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    categorySales: Array.from(salesByCat.entries())
      .map(([categoryId, amountSen]) => ({ categoryId, amountSen }))
      .sort((a, b) => b.amountSen - a.amountSen),
    services: {
      activeServiceListings: data.listings.filter((l) => l.kind === "service" && l.status === "published").length,
      totalRequests: totalServiceTransactions,
      completedServices,
      acceptanceRatePct: totalServiceTransactions > 0 ? Number(((acceptedServices / totalServiceTransactions) * 100).toFixed(1)) : null,
      completionRatePct: acceptedServices > 0 ? Number(((completedServices / acceptedServices) * 100).toFixed(1)) : null,
    },
    noticeboard,
    // Historical confirmed claims are kept separate from noticeboard activity.
    community,
    engagement: {
      totalViews: data.views.filter((v) => inRange(v.viewed_at, window.startMs, window.endMs)).length,
      uniqueViewers: new Set(data.views.filter((v) => inRange(v.viewed_at, window.startMs, window.endMs)).map((v) => v.viewer_id)).size,
      totalFavourites: data.favourites.length,
    },
    trustAndSafety: {
      totalReports: periodReports.length,
      openReports: data.reports.filter(
        (r) => r.status === "submitted" || r.status === "under_review"
      ).length,
      resolvedReports: data.reports.filter(
        (r) => r.status === "resolved" || r.status === "dismissed"
      ).length,
      activeDisputes: data.disputes.filter((d) => d.status === "open" || d.status === "under_review").length,
      resolvedDisputes: data.disputes.filter((d) => d.status === "resolved").length,
      periodDisputes: periodDisputes.length,
      disputeRatePct:
        periodOrders.length > 0 ? Number(((periodDisputes.length / periodOrders.length) * 100).toFixed(1)) : null,
      hiddenReviews: data.reviews.filter((r) => r.hidden).length,
    },
    entrepreneurship: {
      publishedStudentBusinessSellers: studentBusinessSellersPublished.size,
      activeStudentBusinessSellers: activeBusinessSellersInPeriod.size,
      firstTimeSuccessfulSellers,
      firstTimeSuccessfulBusinessSellers,
      preLovedSellersCount: preLovedSellers.size,
      activeServiceProviders: serviceProviders.size,
      completedStudentBusinessOrders,
      studentBusinessSalesSen,
      studentBusinessEarningsSen,
      avgEarningsPerBusinessSellerSen:
        activeBusinessSellersInPeriod.size > 0
          ? Math.round(studentBusinessEarningsSen / activeBusinessSellersInPeriod.size)
          : 0,
      repeatBuyers,
      preLovedCompletedTransactions,
      donorsCount: community.activeDonors,
      donatedUnits: community.totalUnitsDonated,
      businessParticipation,
    },
  };
}

export interface PaginatedResult<T> {
  data: T[] | null;
  error: { message?: string } | null;
}

/**
 * Fetches all rows from a PostgREST query in chunks of `pageSize` using `.range()`,
 * avoiding Supabase's default 1,000-row truncation on analytics aggregates.
 */
export async function fetchAllPaginated<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PaginatedResult<T>>,
  pageSize: number = 1000,
  maxPages: number = 50
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await fetchPage(from, to);
    if (res.error || !Array.isArray(res.data)) {
      if (page === 0) return [];
      break;
    }
    rows.push(...res.data);
    if (res.data.length < pageSize) break;
  }
  return rows;
}

/**
 * Spreadsheet formula-injection-safe CSV cell escaping (Section 10.12).
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildAnalyticsCsv(
  rows: Array<{ period: string; section: string; metric: string; value: string; note?: string }>
): string {
  const header = "Period,Section,Metric,Value,Note";
  const lines = rows.map((r) =>
    [r.period, r.section, r.metric, r.value, r.note ?? ""].map(sanitizeCsvCell).join(",")
  );
  return [header, ...lines].join("\n");
}
