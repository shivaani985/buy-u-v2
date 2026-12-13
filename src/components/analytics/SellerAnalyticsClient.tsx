"use client";

import Image from "next/image";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Heart,
  Info,
  Package,
  Receipt,
  Search,
  ShoppingBag,
  TrendingUp,
  X,
} from "lucide-react";
import {
  resolveSellerReportingWindow,
  type AnalyticsRangeKey,
  type bucketSellerSalesTrend,
  type computeSellerAnalytics,
} from "@/lib/analytics/metrics";
import {
  classifyAnalyticsListingType,
  filterAndSortAnalyticsListings,
  paginateAnalyticsListings,
  type AnalyticsListingRow,
  type AnalyticsListingSortKey,
  type AnalyticsListingTypeFilter,
} from "@/lib/analytics/seller-listing-table";
import { formatCurrencySen } from "@/lib/format";

export interface SellerAnalyticsViewProps {
  range: AnalyticsRangeKey;
  customStart?: string | null;
  customEnd?: string | null;
  analytics: ReturnType<typeof computeSellerAnalytics>;
  trend: ReturnType<typeof bucketSellerSalesTrend>;
  period: string;
  windowStartMs: number | null;
  windowEndMs: number;
  asOf: number | null;
  listingMetaById: Record<string, { imageUrl: string | null; isFood: boolean }>;
}

const RANGES: Array<{ key: Exclude<AnalyticsRangeKey, "custom">; label: string }> = [
  { key: "7d", label: "Last 7 Days" },
  { key: "30d", label: "Last 30 Days" },
  { key: "90d", label: "Last 90 Days" },
  { key: "this_month", label: "This Month" },
  { key: "all", label: "All Time" },
];

const TYPE_OPTIONS: Array<{ value: AnalyticsListingTypeFilter; label: string }> = [
  { value: "all", label: "All Types" },
  { value: "business", label: "Student Business" },
  { value: "preloved", label: "Pre-loved" },
  { value: "food", label: "Food" },
  { value: "service", label: "Services" },
];

const SORT_OPTIONS: Array<{ value: AnalyticsListingSortKey; label: string }> = [
  { value: "revenue_desc", label: "Net Revenue: High to Low" },
  { value: "revenue_asc", label: "Net Revenue: Low to High" },
  { value: "units_desc", label: "Most Physical Units Purchased" },
  { value: "orders_desc", label: "Most Paid Orders" },
  { value: "views_desc", label: "Most Recorded Views" },
  { value: "favourites_desc", label: "Most Current Favourites" },
  { value: "conversion_desc", label: "Highest Attributed Conversion" },
  { value: "name_asc", label: "Listing Name" },
];

const mytShortDate = new Intl.DateTimeFormat("en-MY", {
  day: "numeric",
  month: "short",
  timeZone: "Asia/Kuala_Lumpur",
});

const mytFullDate = new Intl.DateTimeFormat("en-MY", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kuala_Lumpur",
});

function formatDayKeyShort(dayKey: string): string {
  const ms = Date.parse(`${dayKey}T00:00:00+08:00`);
  return Number.isNaN(ms) ? dayKey : mytShortDate.format(ms);
}

function formatDayKeyFull(dayKey: string): string {
  const ms = Date.parse(`${dayKey}T00:00:00+08:00`);
  return Number.isNaN(ms) ? dayKey : mytFullDate.format(ms);
}

function formatBucketLabel(label: string, short = false): string {
  if (!label.includes("–")) {
    return short ? formatDayKeyShort(label) : formatDayKeyFull(label);
  }
  const [a, b] = label.split("–").map((s) => s.trim());
  if (!a || !b) return label;
  return `${formatDayKeyShort(a)} – ${short ? formatDayKeyShort(b) : formatDayKeyFull(b)}`;
}

function formatShortPeriodRange(startMs: number | null, endMs: number): string {
  // endMs is exclusive; display the inclusive MYT calendar end date
  const endInclusive = Math.max(0, endMs - 1);
  if (startMs === null) {
    return `All time up to ${mytFullDate.format(endInclusive)}`;
  }
  return `${mytShortDate.format(startMs)} – ${mytFullDate.format(endInclusive)}`;
}

function getTypePillClass(
  key: ReturnType<typeof classifyAnalyticsListingType>["key"]
): string {
  switch (key) {
    case "food":
      return "bg-[#DDF5F2] text-[#008386]";
    case "service":
      return "bg-[#E4F0FC] text-[#14538A]";
    case "preloved":
      return "bg-[#F0EEF3] text-[#4A4656]";
    case "business":
      return "bg-[#EDE5F6] text-[#4E2A84]";
    default:
      return "bg-[#F0EEF3] text-[#4A4656]";
  }
}

// UI: SELLER ANALYTICS CHARTS & KPIS — Seller revenue, orders, top listings, and earnings breakdown (/seller/analytics)
export function SellerAnalyticsClient({
  range,
  customStart = null,
  customEnd = null,
  analytics,
  trend,
  period,
  windowStartMs,
  windowEndMs,
  asOf,
  listingMetaById,
}: SellerAnalyticsViewProps) {
  const router = useRouter();
  const gradientId = useId();
  const customPopoverRef = useRef<HTMLDivElement>(null);

  const [customOpen, setCustomOpen] = useState(false);
  const [startDate, setStartDate] = useState(customStart ?? "");
  const [endDate, setEndDate] = useState(customEnd ?? "");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Listing Performance table controls
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<AnalyticsListingTypeFilter>("all");
  const [sortBy, setSortBy] = useState<AnalyticsListingSortKey>("revenue_desc");
  const [page, setPage] = useState(1);

  const { kpis } = analytics;
  const validDates =
    resolveSellerReportingWindow("custom", asOf ?? 0, startDate, endDate) !== null;
  const hasInvalidDateInput = Boolean(startDate && endDate && !validDates);

  const exportQuery =
    range === "custom" && customStart && customEnd
      ? `range=custom&start=${encodeURIComponent(customStart)}&end=${encodeURIComponent(customEnd)}`
      : `range=${range}`;
  const exportHref = `/api/seller/analytics/export?${exportQuery}${asOf === null ? "" : `&asOf=${asOf}`}`;

  // Close custom date popover on Escape or outside click
  useEffect(() => {
    if (!customOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setCustomOpen(false);
    }
    function onClickOutside(e: MouseEvent) {
      if (
        customPopoverRef.current &&
        !customPopoverRef.current.contains(e.target as Node)
      ) {
        setCustomOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [customOpen]);

  // Chart calculations (preserving exact SH05-A buckets & peak rules)
  const hasTrendActivity = kpis.verifiedOrders > 0 && trend.length > 0;
  const firstActivityDay = analytics.salesTrend[0]?.day ?? null;
  const lastActivityDay =
    analytics.salesTrend.length > 0
      ? analytics.salesTrend[analytics.salesTrend.length - 1]!.day
      : null;

  const peakBucket = useMemo(() => {
    if (!hasTrendActivity) return null;
    let best = trend[0]!;
    for (const pt of trend) {
      if (pt.salesSen > best.salesSen) best = pt;
    }
    return best;
  }, [hasTrendActivity, trend]);

  const maxRm = Math.max(...trend.map((p) => p.salesSen / 100), 10);
  const yStep =
    maxRm <= 40
      ? 10
      : maxRm <= 100
        ? 25
        : maxRm <= 200
          ? 50
          : Math.ceil(maxRm / 4 / 50) * 50;
  const yMax = Math.max(yStep * 4, Math.ceil(maxRm / yStep) * yStep);
  const yTicks = [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax];

  const chartW = 720;
  const chartH = 228;
  const padLeft = 48;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;

  const coords = trend.map((pt, idx) => {
    const x =
      trend.length > 1
        ? padLeft + (idx / (trend.length - 1)) * plotW
        : padLeft + plotW / 2;
    const rm = pt.salesSen / 100;
    const y = padTop + plotH - (rm / yMax) * plotH;
    return { x, y, pt, rm };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : "";

  const labelStep =
    trend.length <= 8
      ? 1
      : trend.length <= 16
        ? 2
        : Math.max(1, Math.ceil(trend.length / 7));

  const activePoint =
    hoveredIdx !== null && coords[hoveredIdx] ? coords[hoveredIdx] : null;

  // Top-performing listings bar scale (strictly 0% width when revenue === 0)
  const topRevenueRows = analytics.topByRevenue.slice(0, 5);
  const topRevenueMax = Math.max(...topRevenueRows.map((r) => r.revenueSen), 0);

  // Enrich listing performance rows for table (presentation metadata only)
  const enrichedRows: AnalyticsListingRow[] = useMemo(
    () =>
      analytics.listingPerformance.map((item) => {
        const meta = listingMetaById[item.id];
        return {
          id: item.id,
          title: item.title,
          kind: item.kind,
          status: item.status,
          views: item.views,
          uniqueViewers: item.uniqueViewers,
          uniquePurchasers: item.uniquePurchasers,
          attributablePurchasers: item.attributablePurchasers,
          favourites: item.favourites,
          physicalUnitsPurchased: item.physicalUnitsPurchased,
          verifiedPaidOrders: item.verifiedPaidOrders,
          revenueSen: item.revenueSen,
          conversionPct: item.conversionPct,
          isFood: meta?.isFood ?? false,
          imageUrl: meta?.imageUrl ?? null,
        };
      }),
    [analytics.listingPerformance, listingMetaById]
  );

  const filteredRows = useMemo(
    () =>
      filterAndSortAnalyticsListings(enrichedRows, {
        query: searchQuery,
        type: typeFilter,
        sort: sortBy,
      }),
    [enrichedRows, searchQuery, typeFilter, sortBy]
  );

  const paginated = useMemo(
    () => paginateAnalyticsListings(filteredRows, page, 10),
    [filteredRows, page]
  );

  // Retain only non-redundant zero-order high-interest observation if present
  const highInterestNote = useMemo(
    () =>
      analytics.insights.find((ins) =>
        ins.includes("0 verified paid orders in this period")
      ) ?? null,
    [analytics.insights]
  );

  const shortRangeSummary = formatShortPeriodRange(windowStartMs, windowEndMs);

  function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validDates) return;
    setCustomOpen(false);
    router.push(
      `/seller/analytics?range=custom&start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}`
    );
  }

  return (
    <div className="space-y-4">
      {/* Row 1: Reporting Period Controls + Export CSV */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex min-w-0 flex-1 items-center gap-2">
            <nav
              aria-label="Reporting period"
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
            >
              {RANGES.map((r) => {
                const isActive = range === r.key;
                return (
                  <Link
                    key={r.key}
                    href={`/seller/analytics?range=${r.key}`}
                    aria-current={isActive ? "page" : undefined}
                    className={`bu-press inline-flex h-9 shrink-0 items-center rounded-xl px-3.5 text-[13px] font-medium transition-colors duration-150 ${
                      isActive
                        ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                        : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
                    }`}
                  >
                    {r.label}
                  </Link>
                );
              })}

              {/* Custom Date Range Popover Trigger */}
              <div className="relative shrink-0" ref={customPopoverRef}>
                <button
                  type="button"
                  onClick={() => setCustomOpen((prev) => !prev)}
                  aria-expanded={customOpen}
                  aria-haspopup="dialog"
                  className={`bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-medium transition-colors duration-150 ${
                    range === "custom"
                      ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                      : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {range === "custom" && customStart && customEnd
                      ? `${formatDayKeyShort(customStart)} – ${formatDayKeyShort(customEnd)}`
                      : "Custom"}
                  </span>
                </button>

                {customOpen ? (
                  <div
                    role="dialog"
                    aria-label="Select custom reporting period"
                    className="anim-popover-in fixed right-4 left-4 top-28 z-50 rounded-[18px] border border-[#E2E0EB] bg-white p-4 shadow-[0_12px_32px_rgba(20,18,26,0.14)] sm:absolute sm:top-full sm:right-auto sm:left-0 sm:mt-2 sm:w-80 sm:origin-top-left"
                  >
                    <form onSubmit={handleCustomSubmit} className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-[13.5px] font-semibold text-[#14121A]">
                          Custom reporting period (MYT)
                        </p>
                        <button
                          type="button"
                          onClick={() => setCustomOpen(false)}
                          aria-label="Close custom date picker"
                          className="rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3] hover:text-[#14121A]"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="analytics-custom-start"
                            className="block text-[12px] font-medium text-[#4A4656]"
                          >
                            Start Date
                          </label>
                          <input
                            id="analytics-custom-start"
                            type="date"
                            aria-label="Custom start date"
                            value={startDate}
                            onChange={(e) => setStartDate(e.target.value)}
                            className="mt-1 h-9 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-2.5 text-[12.5px] text-[#14121A] focus:border-[#4E2A84] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="analytics-custom-end"
                            className="block text-[12px] font-medium text-[#4A4656]"
                          >
                            End Date
                          </label>
                          <input
                            id="analytics-custom-end"
                            type="date"
                            aria-label="Custom end date"
                            value={endDate}
                            onChange={(e) => setEndDate(e.target.value)}
                            className="mt-1 h-9 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-2.5 text-[12.5px] text-[#14121A] focus:border-[#4E2A84] focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>

                      {hasInvalidDateInput ? (
                        <p
                          role="alert"
                          className="text-[12px] font-medium text-[#B42318]"
                        >
                          End date must be on or after start date.
                        </p>
                      ) : (
                        <p className="text-[11.5px] text-[#6B6779]">
                          Includes both selected calendar dates in MYT.
                        </p>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setCustomOpen(false)}
                          className="bu-press h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[12.5px] font-medium text-[#4A4656] hover:bg-[#F7F7F9]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!validDates}
                          className="bu-press h-9 cursor-pointer rounded-xl bg-[#4E2A84] px-4 text-[12.5px] font-semibold text-white hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Apply
                        </button>
                      </div>
                    </form>
                  </div>
                ) : null}
              </div>
            </nav>
          </div>

          <a
            href={exportHref}
            className="bu-press inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[13px] font-semibold text-[#14121A] shadow-[0_1px_4px_rgba(20,18,26,0.03)] transition-colors duration-150 hover:border-[#4E2A84]/45 hover:text-[#4E2A84]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </a>
        </div>

        <p className="text-[12px] text-[#6B6779]">
          Applied reporting window: <span className="font-medium text-[#4A4656]">{period}</span>
        </p>
      </div>

      {/* Row 2: Four Primary KPI Cards */}
      <section
        aria-label="Primary analytics metrics"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        {/* Card 1: Net Sales (Solid Brand Purple) */}
        <div className="flex h-full items-start gap-3.5 rounded-[18px] bg-[#4E2A84] p-5 text-white shadow-[0_8px_24px_rgba(78,42,132,0.2)]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
            <BarChart3 className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-white/85">Net Sales</p>
            <p className="tabular-price mt-1 truncate text-[26px] font-bold leading-[1.12] tracking-[-0.025em] 2xl:text-[29px]">
              {formatCurrencySen(kpis.netSalesSen)}
            </p>
            <p className="mt-1.5 text-[12px] font-medium text-white/80">
              After successful refunds
            </p>
            {kpis.salesGrowthPct !== null ? (
              <p className="tabular-price mt-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white">
                {kpis.salesGrowthPct >= 0 ? "+" : ""}
                {kpis.salesGrowthPct}% vs prior period
              </p>
            ) : null}
          </div>
        </div>

        {/* Card 2: Verified Paid Orders (+ Completed Orders supporting text) */}
        <div className="flex h-full items-start gap-3.5 rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
            <ShoppingBag className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-[#5B5668]">
              Verified Paid Orders
            </p>
            <p className="tabular-price mt-1 text-[26px] font-bold leading-[1.12] tracking-[-0.025em] text-[#14121A] 2xl:text-[29px]">
              {kpis.verifiedOrders}
            </p>
            <p className="mt-1.5 text-[12px] text-[#6B6779]">
              Includes refunded purchases
            </p>
            <p className="tabular-price mt-0.5 text-[12px] font-medium text-[#4A4656]">
              {kpis.completedOrders} completed in cohort
            </p>
          </div>
        </div>

        {/* Card 3: Physical Units Purchased */}
        <div className="flex h-full items-start gap-3.5 rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
            <Package className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[13px] font-medium text-[#5B5668]">
                Physical Units Purchased
              </p>
              <span
                title="Original purchased physical quantities in this paid cohort, including orders that were later refunded. Excludes service orders."
                className="inline-flex text-[#8A8599]"
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only">
                  Original purchased physical quantities include refunded orders and exclude services.
                </span>
              </span>
            </div>
            <p className="tabular-price mt-1 text-[26px] font-bold leading-[1.12] tracking-[-0.025em] text-[#14121A] 2xl:text-[29px]">
              {kpis.physicalUnitsPurchased}
            </p>
            <p className="mt-1.5 text-[12px] text-[#6B6779]">
              Excludes services · includes refunded orders
            </p>
          </div>
        </div>

        {/* Card 4: Average Order Value */}
        <div className="flex h-full items-start gap-3.5 rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
            <Receipt className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[13px] font-medium text-[#5B5668]">
                Average Order Value
              </p>
              <span
                title="Net sales divided by verified paid orders. Fully refunded orders contribute RM 0.00 net sales and remain in the order count."
                className="inline-flex text-[#8A8599]"
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only">
                  Calculated as net sales divided by verified paid orders. Fully refunded orders contribute RM 0.00 and remain in the denominator.
                </span>
              </span>
            </div>
            <p className="tabular-price mt-1 truncate text-[26px] font-bold leading-[1.12] tracking-[-0.025em] text-[#14121A] 2xl:text-[29px]">
              {kpis.averageOrderValueSen === null
                ? "—"
                : formatCurrencySen(kpis.averageOrderValueSen)}
            </p>
            <p className="mt-1.5 text-[12px] text-[#6B6779]">
              Net sales per verified paid order
            </p>
          </div>
        </div>
      </section>

      {/* Row 3: Net Sales Trend (MYT) + Revenue Breakdown */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left (~65%): Net Sales Trend (MYT) */}
        <section
          aria-labelledby="net-sales-trend-heading"
          className="flex flex-col justify-between rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] xl:col-span-8"
        >
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  id="net-sales-trend-heading"
                  className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
                >
                  Net Sales Trend (MYT)
                </h2>
                <p className="tabular-price mt-0.5 text-[13px] text-[#6B6779]">
                  <span className="font-semibold text-[#14121A]">
                    {formatCurrencySen(kpis.netSalesSen)}
                  </span>{" "}
                  net sales · {shortRangeSummary}
                </p>
              </div>
              <span className="text-[11.5px] font-medium text-[#7A7589]">
                RM · MYT calendar buckets
              </span>
            </div>

            <div className="relative mt-4">
              {!hasTrendActivity ? (
                <div className="flex h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 text-center">
                  <p className="text-[14px] font-semibold text-[#14121A]">
                    No verified sales in this period
                  </p>
                  <p className="mt-1 max-w-sm text-[12.5px] text-[#6B6779]">
                    Verified paid orders (net of successful refunds, MYT) will plot here once recorded.
                  </p>
                </div>
              ) : (
                <div className="relative w-full">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    role="img"
                    aria-label={`Net sales trend in RM from ${shortRangeSummary} (MYT)`}
                    className="h-auto w-full overflow-visible"
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#4E2A84" stopOpacity="0.15" />
                        <stop offset="100%" stopColor="#4E2A84" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Gridlines + Y-axis RM ticks */}
                    {yTicks.map((tick) => {
                      const y = padTop + plotH - (tick / yMax) * plotH;
                      return (
                        <g key={tick}>
                          <line
                            x1={padLeft}
                            y1={y}
                            x2={chartW - padRight}
                            y2={y}
                            stroke="#F0EEF3"
                            strokeWidth="1"
                          />
                          <text
                            x={padLeft - 10}
                            y={y + 4}
                            textAnchor="end"
                            fontSize="11.5"
                            fill="#7A7589"
                          >
                            {Math.round(tick)}
                          </text>
                        </g>
                      );
                    })}

                    {/* Subtle Lavender Area Fill */}
                    {areaPath ? (
                      <path d={areaPath} fill={`url(#${gradientId})`} />
                    ) : null}

                    {/* Straight-segment Purple Line (no artificial smoothing) */}
                    {linePath ? (
                      <path
                        d={linePath}
                        fill="none"
                        stroke="#4E2A84"
                        strokeWidth="2.2"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ) : null}

                    {/* Data Points + Chronological X-axis Labels */}
                    {coords.map((c, idx) => {
                      const isHovered = hoveredIdx === idx;
                      const showLabel =
                        idx === 0 ||
                        idx === coords.length - 1 ||
                        idx % labelStep === 0;
                      const bucketText = formatBucketLabel(c.pt.label, true);
                      return (
                        <g key={c.pt.label}>
                          {isHovered ? (
                            <line
                              x1={c.x}
                              y1={padTop}
                              x2={c.x}
                              y2={padTop + plotH}
                              stroke="#4E2A84"
                              strokeOpacity="0.24"
                              strokeDasharray="3 3"
                            />
                          ) : null}

                          <circle
                            cx={c.x}
                            cy={c.y}
                            r={isHovered ? 5.5 : trend.length > 20 ? 2.6 : 4}
                            fill="#FFFFFF"
                            stroke="#4E2A84"
                            strokeWidth={isHovered ? 2.6 : 2}
                          />

                          <circle
                            cx={c.x}
                            cy={c.y}
                            r={13}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredIdx(idx)}
                            onFocus={() => setHoveredIdx(idx)}
                            onBlur={() => setHoveredIdx(null)}
                            tabIndex={0}
                            aria-label={`${formatBucketLabel(c.pt.label)}: ${formatCurrencySen(c.pt.salesSen)} (${c.pt.orders} verified paid ${c.pt.orders === 1 ? "order" : "orders"})`}
                          />

                          {showLabel ? (
                            <text
                              x={c.x}
                              y={chartH - 8}
                              textAnchor="middle"
                              fontSize="11.5"
                              fill={isHovered ? "#4E2A84" : "#7A7589"}
                              fontWeight={isHovered ? "600" : "400"}
                            >
                              {bucketText}
                            </text>
                          ) : null}
                        </g>
                      );
                    })}
                  </svg>

                  {/* Interactive Hover/Focus Tooltip */}
                  {activePoint ? (
                    <div
                      role="status"
                      className="pointer-events-none absolute top-1 right-2 rounded-xl border border-[#E2E0EB] bg-white/95 px-3 py-2 text-[12px] shadow-[0_6px_18px_rgba(20,18,26,0.1)] backdrop-blur-sm transition-opacity duration-150"
                    >
                      <p className="font-medium text-[#6B6779]">
                        {formatBucketLabel(activePoint.pt.label)} (MYT)
                      </p>
                      <p className="tabular-price mt-0.5 text-[14px] font-bold text-[#14121A]">
                        {formatCurrencySen(activePoint.pt.salesSen)}
                      </p>
                      <p className="tabular-price text-[11.5px] text-[#6B6779]">
                        {activePoint.pt.orders}{" "}
                        {activePoint.pt.orders === 1
                          ? "verified paid order"
                          : "verified paid orders"}
                      </p>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Chart Footer: Actual First Activity, Last Activity, Peak */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7F5FB] px-3.5 py-2.5 text-[12px] text-[#4A4656]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#7A7589]" aria-hidden="true" />
                <span>
                  First activity:{" "}
                  <strong className="font-semibold text-[#14121A]">
                    {firstActivityDay ? formatDayKeyFull(firstActivityDay) : "—"}
                  </strong>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#7A7589]" aria-hidden="true" />
                <span>
                  Last activity:{" "}
                  <strong className="font-semibold text-[#14121A]">
                    {lastActivityDay ? formatDayKeyFull(lastActivityDay) : "—"}
                  </strong>
                </span>
              </span>
            </div>

            <span className="tabular-price inline-flex items-center gap-1.5 font-semibold text-[#4E2A84]">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              {peakBucket ? (
                <span>
                  Peak: {formatCurrencySen(peakBucket.salesSen)} (
                  {formatBucketLabel(peakBucket.label, true)})
                </span>
              ) : (
                <span>Peak: —</span>
              )}
            </span>
          </div>
        </section>

        {/* Right (~35%): Revenue Breakdown */}
        <section
          aria-labelledby="revenue-breakdown-heading"
          className="flex flex-col justify-between rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] xl:col-span-4"
        >
          <div>
            <h2
              id="revenue-breakdown-heading"
              className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
            >
              Revenue Breakdown
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#6B6779]">
              Verified paid cohort reconciliation
            </p>

            <dl className="mt-4 divide-y divide-[#F0EEF3] text-[13.5px]">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#4A4656]">Gross verified sales</dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
                  {formatCurrencySen(kpis.grossSalesSen)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#4A4656]">
                  Successful refunds on these orders
                </dt>
                <dd
                  className={`tabular-price shrink-0 whitespace-nowrap font-medium ${
                    kpis.executedRefundsSen > 0
                      ? "text-[#B42318]"
                      : "text-[#4A4656]"
                  }`}
                >
                  {kpis.executedRefundsSen > 0
                    ? `− ${formatCurrencySen(kpis.executedRefundsSen)}`
                    : formatCurrencySen(0)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="font-semibold text-[#14121A]">Net sales</dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-bold text-[#14121A]">
                  {formatCurrencySen(kpis.netSalesSen)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-[#4A4656]">
                  <span>Adjusted platform commission</span>
                  <span className="block text-[11.5px] text-[#7A7589]">
                    Stored commission after reversals
                  </span>
                </dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#4A4656]">
                  {kpis.netCommissionSen > 0
                    ? `− ${formatCurrencySen(kpis.netCommissionSen)}`
                    : formatCurrencySen(0)}
                </dd>
              </div>
            </dl>

            {/* Highlighted Net Seller Earnings Row */}
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-[#EDE5F6] px-3.5 py-3">
              <div>
                <p className="text-[13.5px] font-semibold text-[#381C63]">
                  Net seller earnings
                </p>
                <p className="text-[11.5px] text-[#4E2A84]/80">
                  Before expenses
                </p>
              </div>
              <p className="tabular-price shrink-0 whitespace-nowrap text-[18px] font-bold text-[#4E2A84]">
                {formatCurrencySen(kpis.netSellerEarningsSen)}
              </p>
            </div>
          </div>

          <p className="mt-4 text-[11.5px] leading-relaxed text-[#6B6779]">
            Reporting total before business expenses — distinct from available
            withdrawal balance, pending settlement, protection reserve, and
            frozen earnings on{" "}
            <Link
              href="/seller"
              className="font-medium text-[#4E2A84] underline-offset-2 hover:underline"
            >
              Overview
            </Link>{" "}
            and{" "}
            <Link
              href="/seller/withdrawals"
              className="font-medium text-[#4E2A84] underline-offset-2 hover:underline"
            >
              Withdrawals
            </Link>
            .
          </p>
        </section>
      </div>

      {/* Row 4: Supporting Cards — Listing Engagement, Service Performance, Top-performing Listings */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
        {/* Card A: Listing Engagement */}
        <section
          aria-labelledby="listing-engagement-heading"
          className="flex flex-col justify-between rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] xl:col-span-3"
        >
          <div>
            <h2
              id="listing-engagement-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Listing Engagement
            </h2>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#FAF9FC] p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#5B5668]">
                  <Eye className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                  <span>Recorded Views</span>
                </div>
                <p className="tabular-price mt-1.5 text-[24px] font-bold leading-none text-[#14121A]">
                  {kpis.totalViews}
                </p>
                <p className="mt-1.5 text-[11px] text-[#7A7589]">
                  Signed-in in period
                </p>
              </div>

              <div className="rounded-xl bg-[#FAF9FC] p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#5B5668]">
                  <Heart className="h-3.5 w-3.5 text-[#B42318]" aria-hidden="true" />
                  <span>Current Favourites</span>
                </div>
                <p className="tabular-price mt-1.5 text-[24px] font-bold leading-none text-[#14121A]">
                  {kpis.totalFavourites}
                </p>
                <p className="mt-1.5 text-[11px] text-[#7A7589]">
                  Current snapshot
                </p>
              </div>
            </div>
          </div>

          <p className="mt-3 text-[11.5px] leading-relaxed text-[#6B6779]">
            Views reflect recorded signed-in activity in the selected period.
            Favourites are a current snapshot independent of dates.
          </p>
        </section>

        {/* Card B: Service Performance */}
        <section
          aria-labelledby="service-performance-heading"
          className="flex flex-col justify-between rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] xl:col-span-4"
        >
          <div>
            <h2
              id="service-performance-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Service Performance
            </h2>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#FAF9FC] p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#5B5668]">
                  <Briefcase
                    className="h-3.5 w-3.5 text-[#1D70B8]"
                    aria-hidden="true"
                  />
                  <span>Verified Paid Service Orders</span>
                </div>
                <p className="tabular-price mt-1.5 text-[24px] font-bold leading-none text-[#14121A]">
                  {kpis.paidServiceOrders}
                </p>
              </div>

              <div className="rounded-xl bg-[#FAF9FC] p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#5B5668]">
                  <CheckCircle2
                    className="h-3.5 w-3.5 text-[#027A48]"
                    aria-hidden="true"
                  />
                  <span>Completed Paid Service Orders</span>
                </div>
                <p className="tabular-price mt-1.5 text-[24px] font-bold leading-none text-[#14121A]">
                  {kpis.completedServices}
                </p>
              </div>
            </div>
          </div>

          <p className="mt-3 text-[11.5px] leading-relaxed text-[#6B6779]">
            {kpis.paidServiceOrders === 0
              ? "No verified paid service orders in this reporting period. Excludes legacy service requests."
              : "Completed service orders are a subset of the same verified paid cohort. Excludes legacy service requests."}
          </p>
        </section>

        {/* Card C: Top-performing Listings */}
        <section
          aria-labelledby="top-listings-heading"
          className="flex flex-col justify-between rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] md:col-span-2 xl:col-span-5"
        >
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="top-listings-heading"
                className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
              >
                Top-performing Listings
              </h2>
              <span className="text-[11.5px] text-[#7A7589]">
                By estimated net revenue
              </span>
            </div>

            {topRevenueRows.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 py-6 text-center text-[13px] text-[#6B6779]">
                No listing revenue recorded in this period.
              </div>
            ) : (
              <ol className="mt-3.5 space-y-2.5">
                {topRevenueRows.map((item, idx) => {
                  const pct =
                    item.revenueSen <= 0 || topRevenueMax <= 0
                      ? 0
                      : Math.min(100, (item.revenueSen / topRevenueMax) * 100);
                  return (
                    <li
                      key={item.listingId}
                      className="grid grid-cols-[22px_minmax(0,1fr)_88px_76px] items-center gap-2.5 text-[13px] sm:grid-cols-[22px_minmax(0,1fr)_110px_82px]"
                    >
                      <span className="tabular-price text-[12px] font-semibold text-[#8A8599]">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span
                        className="truncate font-medium text-[#14121A]"
                        title={item.title}
                      >
                        {item.title}
                      </span>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#EDE5F6]">
                        <div
                          className="h-full rounded-full bg-[#4E2A84] transition-[width] duration-200"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="tabular-price text-right font-semibold text-[#14121A]">
                        {formatCurrencySen(item.revenueSen)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          <div className="mt-3 space-y-1 text-[11.5px] text-[#6B6779]">
            <p>
              Order-level refunds are allocated proportionally in integer sen
              (includes services).
            </p>
            {analytics.unattributedRevenueSen > 0 ? (
              <p className="tabular-price font-medium text-[#B54708]">
                Unattributed listing revenue:{" "}
                {formatCurrencySen(analytics.unattributedRevenueSen)}
              </p>
            ) : null}
          </div>
        </section>
      </div>

      {/* Row 5: Full-Width Listing Performance Table */}
      <section
        aria-labelledby="listing-performance-heading"
        className="rounded-[18px] border border-[#ECEAF2] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      >
        {/* Table Header & Toolbar */}
        <div className="flex flex-col gap-3 border-b border-[#F0EEF3] p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <h2
              id="listing-performance-heading"
              className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
            >
              Listing Performance
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#6B6779]">
              Estimated net revenue uses proportional sen allocation. Attributed
              conversion requires a recorded signed-in view before purchase;
              small samples can vary widely.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {/* Search input */}
            <div className="relative min-w-[180px] flex-1 sm:w-52 sm:flex-initial">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A7589]"
                aria-hidden="true"
              />
              <input
                type="text"
                role="searchbox"
                aria-label="Search listings"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search listings..."
                className="h-9 w-full rounded-xl border border-transparent bg-[#F0EEF3] pr-8 pl-9 text-[13px] text-[#14121A] placeholder:text-[#7A7589] transition-colors focus:border-[#4E2A84] focus:bg-white focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-0.5 text-[#7A7589] hover:text-[#14121A]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {/* Type filter */}
            <select
              aria-label="Filter by listing type"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as AnalyticsListingTypeFilter);
                setPage(1);
              }}
              className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
            >
              {TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            {/* Sort dropdown */}
            <select
              aria-label="Sort listings"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as AnalyticsListingSortKey);
                setPage(1);
              }}
              className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Sort: {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Optional non-redundant zero-order high-interest observation */}
        {highInterestNote ? (
          <div className="border-b border-[#F0EEF3] bg-[#F7F5FB] px-5 py-2.5 text-[12.5px] text-[#381C63]">
            <strong className="font-semibold">Observation:</strong>{" "}
            {highInterestNote}
          </div>
        ) : null}

        {/* Table Body */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-[#ECEAF2] bg-[#FAF9FC] text-[11.5px] font-semibold uppercase tracking-[0.03em] text-[#6B6779]">
                <th scope="col" className="py-3 pr-3 pl-5">
                  Listing
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Views
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Unique Viewers
                </th>
                <th
                  scope="col"
                  className="px-3 py-3 text-right"
                  title="Current snapshot, independent of selected reporting period"
                >
                  Current Favourites
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Paid Orders
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Physical Units
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Net Revenue (RM)
                </th>
                <th scope="col" className="py-3 pr-5 pl-3 text-right">
                  Attributed Conversion
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEF3]">
              {paginated.pageItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-[13.5px] text-[#6B6779]"
                  >
                    {enrichedRows.length === 0 ? (
                      "No listings to report yet."
                    ) : (
                      <div className="space-y-2">
                        <p>No listings match your current search or type filter.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setTypeFilter("all");
                            setPage(1);
                          }}
                          className="font-semibold text-[#4E2A84] hover:underline"
                        >
                          Clear filters
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                paginated.pageItems.map((row) => {
                  const typeInfo = classifyAnalyticsListingType(
                    row.kind,
                    row.isFood
                  );
                  const isDeleted = row.status.toLowerCase() === "deleted";
                  const canLinkToListing = !isDeleted && Boolean(row.id);

                  return (
                    <tr
                      key={row.id}
                      className="transition-colors duration-100 hover:bg-[#FAF9FC]"
                    >
                      <td className="py-3 pr-3 pl-5">
                        <div className="flex items-center gap-3">
                          {row.imageUrl ? (
                            <Image
                              src={row.imageUrl}
                              width={36}
                              height={36}
                              unoptimized
                              alt=""
                              loading="lazy"
                              className="h-9 w-9 shrink-0 rounded-lg border border-[#ECEAF2] object-cover"
                            />
                          ) : (
                            <div
                              aria-hidden="true"
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#ECEAF2] bg-[#F7F7F9] text-[#8A8599]"
                            >
                              <Package className="h-4 w-4" />
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {canLinkToListing ? (
                                <Link
                                  href={`/listings/${row.id}`}
                                  className="max-w-[240px] truncate font-semibold text-[#14121A] transition-colors hover:text-[#4E2A84] hover:underline"
                                  title={row.title}
                                >
                                  {row.title}
                                </Link>
                              ) : (
                                <span
                                  className="max-w-[240px] truncate font-semibold text-[#5B5668]"
                                  title={row.title}
                                >
                                  {row.title}
                                </span>
                              )}

                              <span
                                className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getTypePillClass(typeInfo.key)}`}
                              >
                                {typeInfo.label}
                              </span>

                              {isDeleted ? (
                                <span className="inline-flex shrink-0 items-center rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-medium text-[#B42318]">
                                  Deleted
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="tabular-price px-3 py-3 text-right text-[#14121A]">
                        {row.views}
                      </td>
                      <td className="tabular-price px-3 py-3 text-right text-[#14121A]">
                        {row.uniqueViewers}
                      </td>
                      <td className="tabular-price px-3 py-3 text-right text-[#14121A]">
                        {row.favourites}
                      </td>
                      <td className="tabular-price px-3 py-3 text-right font-medium text-[#14121A]">
                        {row.verifiedPaidOrders}
                      </td>
                      <td className="tabular-price px-3 py-3 text-right text-[#4A4656]">
                        {row.physicalUnitsPurchased === null
                          ? "—"
                          : row.physicalUnitsPurchased}
                      </td>
                      <td className="tabular-price px-3 py-3 text-right font-semibold text-[#14121A]">
                        {(row.revenueSen / 100).toFixed(2)}
                      </td>
                      <td className="tabular-price py-3 pr-5 pl-3 text-right">
                        {row.conversionPct !== null ? (
                          <span className="inline-flex items-baseline gap-1">
                            <span className="font-semibold text-[#14121A]">
                              {row.conversionPct}%
                            </span>
                            <span className="text-[12px] text-[#6B6779]">
                              ({row.attributablePurchasers} of{" "}
                              {row.uniqueViewers})
                            </span>
                          </span>
                        ) : (
                          <span
                            className="text-[12.5px] font-medium text-[#7A7589]"
                            title={
                              row.uniqueViewers === 0
                                ? "No recorded unique viewers in this period"
                                : "Observed purchases had no qualifying pre-purchase recorded view"
                            }
                          >
                            N/A
                            {row.uniqueViewers > 0 ? (
                              <span className="ml-1 font-normal text-[#8A8599]">
                                ({row.attributablePurchasers} of{" "}
                                {row.uniqueViewers})
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EEF3] px-5 py-3.5 text-[12.5px] text-[#5B5668]">
          <p className="tabular-price">
            {paginated.totalItems === 0
              ? "Showing 0 listings"
              : `Showing ${paginated.startItem}–${paginated.endItem} of ${paginated.totalItems} ${paginated.totalItems === 1 ? "listing" : "listings"}`}
          </p>

          {paginated.totalPages > 1 ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={paginated.currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>

              {Array.from({ length: paginated.totalPages }, (_, i) => i + 1).map(
                (num) => {
                  const isCurrent = num === paginated.currentPage;
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setPage(num)}
                      aria-current={isCurrent ? "page" : undefined}
                      className={`bu-press tabular-price flex h-8 min-w-[32px] cursor-pointer items-center justify-center rounded-lg px-2 text-[12.5px] font-semibold transition-colors ${
                        isCurrent
                          ? "bg-[#4E2A84] text-white"
                          : "text-[#4A4656] hover:bg-[#F0EEF3]"
                      }`}
                    >
                      {num}
                    </button>
                  );
                }
              )}

              <button
                type="button"
                disabled={paginated.currentPage >= paginated.totalPages}
                onClick={() =>
                  setPage((p) => Math.min(paginated.totalPages, p + 1))
                }
                aria-label="Next page"
                className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
