import type { Metadata } from "next";
import { BarChart3, Box, ShoppingBag, Wallet } from "lucide-react";
import { SellerGate } from "@/components/seller/SellerGate";
import { CustomerReviewsSummary } from "@/components/seller/dashboard/CustomerReviewsSummary";
import { DashboardMetricCard } from "@/components/seller/dashboard/DashboardMetricCard";
import { EarningsBreakdown } from "@/components/seller/dashboard/EarningsBreakdown";
import { NeedsAttentionPanel } from "@/components/seller/dashboard/NeedsAttentionPanel";
import { RecentOrdersPanel } from "@/components/seller/dashboard/RecentOrdersPanel";
import { SalesPerformanceChart } from "@/components/seller/dashboard/SalesPerformanceChart";
import { TopListingsPanel } from "@/components/seller/dashboard/TopListingsPanel";
import { parseSalesRange } from "@/lib/seller/financials";
import { getSellerOverviewData } from "@/lib/seller/overview-data";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Seller Hub — Business Overview",
  description:
    "Manage your campus business at a glance. Track net sales, available earnings, orders in progress, and customer reviews on Buy-U.",
};

export const dynamic = "force-dynamic";

function formatRm(sen: number): string {
  return `RM ${(Math.max(0, sen) / 100).toFixed(2)}`;
}

function getRangeSubtitle(range: "7d" | "30d" | "all"): string {
  if (range === "30d") return "After refunds · Last 30 days";
  if (range === "all") return "After refunds · All time";
  return "After refunds · Last 7 days";
}

interface SellerHubPageProps {
  searchParams: Promise<{ range?: string }>;
}

export default async function SellerHubPage({
  searchParams,
}: SellerHubPageProps) {
  const [params, session] = await Promise.all([
    searchParams,
    getSessionSummary(),
  ]);
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/seller" />;
  }

  const range = parseSalesRange(params.range);
  const overview = await getSellerOverviewData(session, range);

  const publishedSubtitle =
    overview.outOfStockCount > 0
      ? `${overview.outOfStockCount} out of stock`
      : "All in stock";

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Main Left Dashboard Area (~70% -> 8 of 12 cols on xl) */}
      <div className="space-y-4 xl:col-span-8">
        {/* Four Primary KPI Cards */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 2xl:grid-cols-4">
          <DashboardMetricCard
            variant="primary"
            icon={BarChart3}
            label="Net sales"
            value={overview.netSalesSen === null ? "Unavailable" : formatRm(overview.netSalesSen)}
            subtitle={getRangeSubtitle(range)}
          />
          <DashboardMetricCard
            icon={Wallet}
            label="Available balance"
            value={
              overview.earningsBreakdown.financialsAvailable
                ? formatRm(overview.earningsBreakdown.availableBalanceSen)
                : "Unavailable"
            }
            subtitle={
              overview.earningsBreakdown.financialsAvailable
                ? "Ready for withdrawal"
                : "Financial summary unavailable"
            }
            href="/seller/withdrawals"
          />
          <DashboardMetricCard
            icon={ShoppingBag}
            label="Orders in progress"
            value={String(overview.inProgressOrderCount)}
            subtitle="Awaiting fulfilment"
            href="/seller/orders"
          />
          <DashboardMetricCard
            icon={Box}
            label="Published listings"
            value={String(overview.publishedListingsCount)}
            subtitle={publishedSubtitle}
            subtitleTone={overview.outOfStockCount > 0 ? "warning" : "default"}
            href="/seller/listings"
          />
        </div>

        {/* Full-Width Sales Performance Chart */}
        <SalesPerformanceChart
          points={overview.salesSeries}
          range={range}
          unavailable={overview.netSalesSen === null}
        />

        {/* Side-by-Side Recent Orders & Top Listings */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <RecentOrdersPanel orders={overview.recentOrders} />
          <TopListingsPanel listings={overview.topListings} range={range} unavailable={overview.netSalesSen === null} />
        </div>
      </div>

      {/* Right Supporting Column (~30% -> 4 of 12 cols on xl) */}
      <div className="space-y-4 xl:col-span-4">
        <EarningsBreakdown
          unavailable={!overview.earningsBreakdown.financialsAvailable}
          pendingSettlementSen={overview.earningsBreakdown.pendingSettlementSen}
          protectionReserveSen={overview.earningsBreakdown.protectionReserveSen}
          frozenEarningsSen={overview.earningsBreakdown.frozenEarningsSen}
          availableBalanceSen={overview.earningsBreakdown.availableBalanceSen}
          currentEarningsTotalSen={
            overview.earningsBreakdown.currentEarningsTotalSen
          }
          reservedWithdrawalsSen={
            overview.earningsBreakdown.reservedWithdrawalsSen
          }
          totalPaidOutSen={overview.earningsBreakdown.totalPaidOutSen}
        />

        <NeedsAttentionPanel
          inProgressOrderCount={overview.inProgressOrderCount}
          openDisputesCount={overview.openDisputesCount}
          unresolvedDisputesCount={overview.unresolvedDisputesCount}
          outOfStockCount={overview.outOfStockCount}
        />

        {overview.reviewsSummary ? <CustomerReviewsSummary
          averageRating={overview.reviewsSummary.averageRating}
          verifiedReviewCount={overview.reviewsSummary.verifiedReviewCount}
        /> : null}
      </div>
    </div>
  );
}
