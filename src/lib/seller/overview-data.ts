import { loadSellerAnalyticsDataset } from "@/lib/analytics/seller-data";
import { getServerServiceClient } from "@/lib/supabase/service";
import {
  computeSellerAnalytics,
  bucketSellerSalesTrend,
  resolveSellerReportingWindow,
} from "@/lib/analytics/metrics";
import { getSellerDisputesData } from "@/lib/disputes/data";
import { getOrderPresentation } from "@/lib/orders/lifecycle";
import {
  getSellerOrdersData,
  type SellerOrderView,
} from "@/lib/orders/seller-data";
import { getSellerHubData, type SellerHubData } from "@/lib/seller/data";
import type { SalesRange } from "@/lib/seller/financials";
import type { AuthSessionSummary } from "@/types/marketplace";

const ACTIVE_DISPUTE_STATUSES = new Set([
  "open",
  "under_review",
  "awaiting_seller",
  "escalated",
]);

export function countEffectiveInProgressOrders(
  orders: Array<{
    status: string;
    paymentStatus?: string | null;
    paymentDeadline?: string | null;
    hasActiveDispute?: boolean;
    refund?: { status?: string | null } | null;
    isServiceOrder?: boolean;
    completionMethod?: string | null;
  }>,
  nowMs: number = Date.now()
): number {
  let count = 0;
  for (const order of orders) {
    const { tab } = getOrderPresentation(
      {
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentDeadline: order.paymentDeadline,
        hasFinancialIssue: Boolean(order.hasActiveDispute),
        refundStatus: order.refund?.status ?? null,
        isService: Boolean(order.isServiceOrder),
        completionMethod: order.completionMethod ?? null,
      },
      nowMs
    );
    if (tab === "in-progress") {
      count += 1;
    }
  }
  return count;
}

export async function getSellerInProgressOrderCount(
  session: AuthSessionSummary
): Promise<number> {
  const { orders, serverNow } = await getSellerOrdersData(session);
  return countEffectiveInProgressOrders(orders, serverNow);
}

export interface SellerSidebarCounters {
  inProgressOrderCount: number;
  activeDisputesCount: number | null;
  visibleReviewsCount: number | null;
}

/**
 * Fetches authoritative Seller Hub sidebar counters without 100-row caps or N+1 queries.
 * - Orders: preserves existing In Progress order count definition.
 * - Disputes: active administrative cases (`open`, `under_review`), excluding `resolved`.
 * - Reviews: all visible eligible verified reviews (replied + unreplied).
 * Returns `null` for Disputes/Reviews if retrieval fails (never fakes zero).
 */
export async function getSellerSidebarCounters(
  session: AuthSessionSummary
): Promise<SellerSidebarCounters> {
  const sellerId = session.profile?.id;
  if (!sellerId) {
    return {
      inProgressOrderCount: 0,
      activeDisputesCount: null,
      visibleReviewsCount: null,
    };
  }

  const service = getServerServiceClient();
  const [inProgressOrderCount, disputesRes, reviewsRes] = await Promise.all([
    getSellerInProgressOrderCount(session),
    service
      ? service
          .from("order_disputes")
          .select("id,orders!inner(seller_id)", { count: "exact", head: true })
          .eq("orders.seller_id", sellerId)
          .in("status", ["open", "under_review"])
      : Promise.resolve({ count: null, error: { message: "no_service" } }),
    service
      ? service
          .from("reviews")
          .select("id", { count: "exact", head: true })
          .eq("seller_id", sellerId)
          .eq("hidden", false)
      : Promise.resolve({ count: null, error: { message: "no_service" } }),
  ]);

  return {
    inProgressOrderCount,
    activeDisputesCount:
      !disputesRes.error && typeof disputesRes.count === "number"
        ? disputesRes.count
        : null,
    visibleReviewsCount:
      !reviewsRes.error && typeof reviewsRes.count === "number"
        ? reviewsRes.count
        : null,
  };
}

export interface OverviewChartPoint {
  day: string;
  label: string;
  periodLabel: string;
  netSalesSen: number;
  grossSalesSen: number;
  orders: number;
}

export interface OverviewTopListing {
  listingId: string;
  title: string;
  netRevenueSen: number;

  imageUrl: string | null;
}

export interface OverviewRecentOrder {
  id: string;
  orderCode: string;
  title: string;
  extraItemCount: number;
  amountSen: number;
  statusLabel: string;
  statusTab: string;
  thumbnailUrl: string | null;
  createdAt: string;
}

export interface SellerOverviewData {
  hub: SellerHubData;
  range: SalesRange;
  netSalesSen: number | null;
  grossSalesSen: number | null;
  executedRefundsSen: number | null;
  verifiedOrderCount: number | null;
  salesSeries: OverviewChartPoint[];
  topListings: OverviewTopListing[];
  recentOrders: OverviewRecentOrder[];
  inProgressOrderCount: number;
  openDisputesCount: number | null;
  underReviewDisputesCount: number | null;
  unresolvedDisputesCount: number | null;
  outOfStockCount: number;
  publishedListingsCount: number;
  earningsBreakdown: {
    financialsAvailable: boolean;
    pendingSettlementSen: number;
    protectionReserveSen: number;
    frozenEarningsSen: number;
    availableBalanceSen: number;
    currentEarningsTotalSen: number;
    reservedWithdrawalsSen: number;
    totalPaidOutSen: number;
  };
  reviewsSummary: {
    averageRating: number;
    verifiedReviewCount: number;
  } | null;
}

function formatMytAxisLabel(isoDay: string, range: SalesRange): string {
  const ms = Date.parse(`${isoDay}T12:00:00+08:00`);
  if (Number.isNaN(ms)) return isoDay;
  const d = new Date(ms);
  if (range === "7d") {
    return d.toLocaleDateString("en-MY", {
      weekday: "short",
      timeZone: "Asia/Kuala_Lumpur",
    });
  }
  return d.toLocaleDateString("en-MY", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function mapRecentOrders(
  orders: SellerOrderView[],
  nowMs: number
): OverviewRecentOrder[] {
  return orders.slice(0, 5).map((order) => {
    const pres = getOrderPresentation(
      {
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentDeadline: order.paymentDeadline,
        hasFinancialIssue: order.hasActiveDispute,
        refundStatus: order.refund?.status ?? null,
        isService: order.isServiceOrder,
        completionMethod: order.completionMethod ?? null,
      },
      nowMs
    );
    const firstItem = order.items[0];
    return {
      id: order.id,
      orderCode: order.orderCode,
      title: firstItem?.title ?? "Campus Order",
      extraItemCount: Math.max(0, order.items.length - 1),
      amountSen: order.subtotalSen,
      statusLabel: pres.badge.label,
      statusTab: pres.tab,
      thumbnailUrl: firstItem?.imageUrl ?? null,
      createdAt: order.createdAt,
    };
  });
}

export async function getSellerOverviewData(
  session: AuthSessionSummary,
  range: SalesRange = "7d"
): Promise<SellerOverviewData> {
  const sellerId = session.profile?.id ?? "";
  const [hub, ordersData, disputesData, dataset] = await Promise.all([
    getSellerHubData(session, range),
    getSellerOrdersData(session),
    getSellerDisputesData(session),
    loadSellerAnalyticsDataset(getServerServiceClient(), sellerId),
  ]);

  const nowMs = ordersData.serverNow || Date.now();
  const win = resolveSellerReportingWindow(range, nowMs, undefined, undefined, "7d");
  const analytics = dataset && win ? computeSellerAnalytics(sellerId, dataset, win) : null;
  const series = analytics && win ? bucketSellerSalesTrend(analytics.salesTrend, win) : [];

  const listingImageById = new Map<string, string | null>(
    hub.listings.map((l) => [l.id, l.imageUrl])
  );

  const topListings: OverviewTopListing[] = (analytics?.topByRevenue ?? [])
    .filter((item) => item.revenueSen > 0)
    .slice(0, 3)
    .map((item) => ({
      listingId: item.listingId,
      title: item.title,
      netRevenueSen: item.revenueSen,
      imageUrl: listingImageById.get(item.listingId) ?? null,
    }));

  const inProgressOrderCount = countEffectiveInProgressOrders(
    ordersData.orders,
    nowMs
  );

  const disputes = disputesData.disputes ?? [];
  const openDisputesCount = disputes.filter(
    (d) => (d.status ?? "").toLowerCase() === "open"
  ).length;
  const underReviewDisputesCount = disputes.filter((d) =>
    ["under_review", "awaiting_seller", "escalated"].includes(
      (d.status ?? "").toLowerCase()
    )
  ).length;
  const unresolvedDisputesCount = disputes.filter((d) =>
    ACTIVE_DISPUTE_STATUSES.has((d.status ?? "").toLowerCase())
  ).length;

  const fin = hub.financials;
  const pendingSettlementSen = fin.available ? fin.pendingSettlementSen : 0;
  const protectionReserveSen = fin.available ? fin.protectionReserveSen : 0;
  const frozenEarningsSen = fin.available ? fin.frozenDisputeSen : 0;
  const availableBalanceSen = fin.available ? fin.availableForPayoutSen : 0;

  return {
    hub,
    range,
    netSalesSen: analytics?.kpis.netSalesSen ?? null,
    grossSalesSen: analytics?.kpis.grossSalesSen ?? null,
    executedRefundsSen: analytics?.kpis.executedRefundsSen ?? null,
    verifiedOrderCount: analytics?.kpis.verifiedOrders ?? null,
    salesSeries: series.map((point) => ({
      day: point.day,
      label: formatMytAxisLabel(point.day, range),
      periodLabel: point.label,
      netSalesSen: point.salesSen,
      grossSalesSen: point.salesSen,
      orders: point.orders,
    })),
    topListings,
    recentOrders: mapRecentOrders(ordersData.orders, nowMs),
    inProgressOrderCount,
    openDisputesCount: disputesData.error ? null : openDisputesCount,
    underReviewDisputesCount: disputesData.error ? null : underReviewDisputesCount,
    unresolvedDisputesCount: disputesData.error ? null : unresolvedDisputesCount,
    outOfStockCount: hub.counts.soldOut,
    publishedListingsCount: hub.counts.published,
    earningsBreakdown: {
      financialsAvailable: fin.available,
      pendingSettlementSen,
      protectionReserveSen,
      frozenEarningsSen,
      availableBalanceSen,
      currentEarningsTotalSen:
        pendingSettlementSen +
        protectionReserveSen +
        frozenEarningsSen +
        availableBalanceSen,
      reservedWithdrawalsSen: fin.available ? fin.reservedWithdrawalsSen : 0,
      totalPaidOutSen: fin.available ? fin.totalPaidOutSen : 0,
    },
    reviewsSummary: analytics ? {
      averageRating: analytics.ratingSummary.averageRating ?? 0,
      verifiedReviewCount: analytics.ratingSummary.totalReviews,
    } : null,
  };
}
