"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Calendar,
  ChevronDown,
  Download,
  HeartHandshake,
  Store,
  TrendingUp,
} from "lucide-react";
import {
  AdminCard,
  AdminEmptyState,
  AdminMetricCard,
  AdminPageHeader,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import type { AdminEntrepreneurshipData } from "@/lib/admin/route-data";
import type { AnalyticsRangeKey } from "@/lib/analytics/metrics";
import { formatCurrencySen } from "@/lib/format";

const RANGE_OPTIONS: Array<{ key: Exclude<AnalyticsRangeKey, "custom">; label: string }> = [
  { key: "7d", label: "Last 7 Days" },
  { key: "30d", label: "Last 30 Days" },
  { key: "90d", label: "Last 90 Days" },
  { key: "this_month", label: "This Month" },
  { key: "all", label: "All Time" },
];

export function AdminEntrepreneurshipClient({ data }: { data: AdminEntrepreneurshipData }) {
  const router = useRouter();
  const [showCustom, setShowCustom] = useState(data.range === "custom");
  const [startDate, setStartDate] = useState(data.customStart ?? "");
  const [endDate, setEndDate] = useState(data.customEnd ?? "");

  const { stats, facultyBreakdown } = data;
  const e = stats.entrepreneurship;

  const exportHref =
    data.range === "custom" && data.customStart && data.customEnd
      ? `/api/admin/analytics/export?range=custom&start=${encodeURIComponent(data.customStart)}&end=${encodeURIComponent(data.customEnd)}`
      : `/api/admin/analytics/export?range=${encodeURIComponent(data.range)}`;

  function handleRangeSelect(next: string) {
    if (next === "custom") {
      setShowCustom(true);
      return;
    }
    setShowCustom(false);
    router.push(`/admin/entrepreneurship?range=${encodeURIComponent(next)}`);
  }

  // Exact platform commission share of student business net sales (after refunds)
  const businessCommissionSen = Math.max(0, e.studentBusinessSalesSen - e.studentBusinessEarningsSen);
  const sellerSharePct =
    e.studentBusinessSalesSen > 0
      ? Math.round((e.studentBusinessEarningsSen / e.studentBusinessSalesSen) * 1000) / 10
      : 0;
  const commissionSharePct =
    e.studentBusinessSalesSen > 0 ? Math.max(0, Number((100 - sellerSharePct).toFixed(1))) : 0;

  // Seller mix bars scaled cleanly against the largest commercial seller count
  const maxSegmentSellers = Math.max(
    1,
    e.publishedStudentBusinessSellers,
    e.preLovedSellersCount,
    e.activeServiceProviders
  );

  // Adoption funnel percentages relative to published student business sellers
  const funnelBase = Math.max(1, e.publishedStudentBusinessSellers);
  const funnelSteps = [
    {
      label: `Published Student Businesses (${e.publishedStudentBusinessSellers})`,
      pct: e.publishedStudentBusinessSellers > 0 ? 100 : 0,
      widthPct: e.publishedStudentBusinessSellers > 0 ? 100 : 8,
      bg: "bg-[#4E2A84]",
    },
    {
      label: `Active in Period (${e.activeStudentBusinessSellers})`,
      pct:
        e.publishedStudentBusinessSellers > 0
          ? Math.min(100, Math.round((e.activeStudentBusinessSellers / funnelBase) * 100))
          : 0,
      widthPct:
        e.publishedStudentBusinessSellers > 0
          ? Math.max(14, Math.min(100, Math.round((e.activeStudentBusinessSellers / funnelBase) * 100)))
          : 8,
      bg: "bg-[#5F3C9A]",
    },
    {
      label: `First-Time Qualifying Entrepreneurs (${e.firstTimeSuccessfulBusinessSellers})`,
      pct:
        e.publishedStudentBusinessSellers > 0
          ? Math.min(100, Math.round((e.firstTimeSuccessfulBusinessSellers / funnelBase) * 100))
          : 0,
      widthPct:
        e.publishedStudentBusinessSellers > 0
          ? Math.max(
              14,
              Math.min(100, Math.round((e.firstTimeSuccessfulBusinessSellers / funnelBase) * 100))
            )
          : 8,
      bg: "bg-[#8A6EC2]",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Compact MYT Date Selector + Export */}
      <AdminPageHeader
        title="Student Entrepreneurship"
        subtitle="Track student business adoption, verified earnings, and campus retention."
        actions={
          <>
            <div className="relative">
              <Calendar
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6779]"
                aria-hidden="true"
              />
              <select
                aria-label="Entrepreneurship date range (MYT)"
                value={showCustom ? "custom" : data.range}
                onChange={(ev) => handleRangeSelect(ev.target.value)}
                className="h-10 appearance-none cursor-pointer rounded-xl border border-[#E2E0EB] bg-white py-2 pl-9 pr-9 text-[13px] font-medium leading-normal text-[#14121A] shadow-[0_1px_2px_rgba(20,18,26,0.03)] transition-colors hover:border-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                {RANGE_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
                <option value="custom">Custom Range...</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6779]"
                aria-hidden="true"
              />
            </div>

            <a
              href={exportHref}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#4E2A84] bg-white px-4 text-[13px] font-semibold text-[#4E2A84] shadow-[0_1px_2px_rgba(20,18,26,0.03)] transition-colors duration-150 hover:bg-[#EDE5F6]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export Analytics</span>
            </a>
          </>
        }
      />

      {showCustom ? (
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!startDate || !endDate) return;
            router.push(
              `/admin/entrepreneurship?range=custom&start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}`
            );
          }}
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#E2E0EB] bg-white px-4 py-3 text-[12.5px]"
        >
          <span className="font-semibold text-[#4A4656]">Custom MYT Range:</span>
          <input
            type="date"
            aria-label="Custom start date"
            value={startDate}
            onChange={(ev) => setStartDate(ev.target.value)}
            className="rounded-lg border border-[#E2E0EB] px-2.5 py-1.5 text-xs text-[#14121A]"
          />
          <span className="text-[#6B6779]">to</span>
          <input
            type="date"
            aria-label="Custom end date"
            value={endDate}
            onChange={(ev) => setEndDate(ev.target.value)}
            className="rounded-lg border border-[#E2E0EB] px-2.5 py-1.5 text-xs text-[#14121A]"
          />
          <button
            type="submit"
            disabled={!startDate || !endDate}
            className="rounded-xl bg-[#4E2A84] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#3E206B] disabled:opacity-40"
          >
            Apply
          </button>
        </form>
      ) : null}

      {data.analyticsError ? (
        <AdminUnavailableState message={data.analyticsError} />
      ) : (
        <>
          {/* Row 1 — 4 Grouped Hero KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <AdminMetricCard
              label="Student Business Net Sales"
              value={formatCurrencySen(e.studentBusinessSalesSen)}
              meta={`${formatCurrencySen(e.studentBusinessEarningsSen)} seller earnings · ${formatCurrencySen(e.avgEarningsPerBusinessSellerSen)} avg/seller`}
              icon={<TrendingUp className="h-5 w-5" aria-hidden="true" />}
              tone="purple"
            />
            <AdminMetricCard
              label="Active Business Sellers"
              value={e.activeStudentBusinessSellers.toLocaleString()}
              meta={`${e.publishedStudentBusinessSellers} published · ${e.firstTimeSuccessfulBusinessSellers} first-time qualifying`}
              icon={<Store className="h-5 w-5" aria-hidden="true" />}
              tone="teal"
            />
            <AdminMetricCard
              label="Active Service Providers"
              value={e.activeServiceProviders.toLocaleString()}
              meta={`${stats.services.completedServices} completed student services`}
              icon={<Briefcase className="h-5 w-5" aria-hidden="true" />}
              tone="blue"
            />
            <AdminMetricCard
              label="Repeat Buyers"
              value={e.repeatBuyers.toLocaleString()}
              meta="Returning campus customers"
              icon={<HeartHandshake className="h-5 w-5" aria-hidden="true" />}
              tone="amber"
            />
          </div>

          {/* Row 2 — 60 / 40 Visual Insight Row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <AdminCard
              title="Campus Seller & Revenue Mix"
              subtitle="Distinguishes recurring Student Businesses from Pre-loved resellers, Services, and Free Items"
              className="lg:col-span-7"
            >
              <div className="space-y-4">
                {[
                  {
                    label: "Student Business",
                    meta: `${formatCurrencySen(e.studentBusinessSalesSen)} · ${e.publishedStudentBusinessSellers} seller${e.publishedStudentBusinessSellers === 1 ? "" : "s"}`,
                    pct: Math.round((e.publishedStudentBusinessSellers / maxSegmentSellers) * 100),
                    barClass: "bg-[#4E2A84]",
                  },
                  {
                    label: "Pre-loved Resale",
                    meta: `${e.preLovedSellersCount} seller${e.preLovedSellersCount === 1 ? "" : "s"} · ${e.preLovedCompletedTransactions} completed`,
                    pct: Math.round((e.preLovedSellersCount / maxSegmentSellers) * 100),
                    barClass: "bg-[#00A3A6]",
                  },
                  {
                    label: "Student Services",
                    meta: `${e.activeServiceProviders} provider${e.activeServiceProviders === 1 ? "" : "s"} · ${stats.services.completedServices} completed`,
                    pct: Math.round((e.activeServiceProviders / maxSegmentSellers) * 100),
                    barClass: "bg-[#1D70B8]",
                  },
                ].map((seg) => (
                  <div key={seg.label} className="space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                      <span className="font-semibold text-[#14121A]">{seg.label}</span>
                      <span className="tabular-nums text-[12.5px] font-medium text-[#4A4656]">
                        {seg.meta}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                      <div
                        className={`h-full rounded-full ${seg.barClass} transition-all duration-300`}
                        style={{ width: `${seg.pct > 0 ? Math.max(8, seg.pct) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}

                {/* Explicitly separated non-commercial Free Items row */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6DFF5] bg-[#F5F1FB] px-3.5 py-2.5 text-[12.5px]">
                  <span className="font-semibold text-[#381C63]">
                    Free Items{" "}
                    <span className="font-medium text-[#6B6779]">(Non-commercial)</span>
                  </span>
                  <span className="tabular-nums font-semibold text-[#4E2A84]">
                    {stats.noticeboard.active} active post{stats.noticeboard.active === 1 ? "" : "s"} ·{" "}
                    {stats.noticeboard.contributors} contributor{stats.noticeboard.contributors === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
            </AdminCard>

            <AdminCard
              title="Seller Adoption Funnel"
              subtitle="Progression from published storefront to qualifying entrepreneur"
              className="lg:col-span-5"
            >
              <div className="space-y-2.5">
                {funnelSteps.map((step) => (
                  <div
                    key={step.label}
                    className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF9FC] p-1.5"
                  >
                    <div
                      className={`min-w-0 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-white ${step.bg}`}
                      style={{ width: `${step.widthPct}%` }}
                    >
                      <span className="block truncate">{step.label}</span>
                    </div>
                    <span className="tabular-nums shrink-0 pr-2 text-[12.5px] font-bold text-[#4A4656]">
                      {step.pct}%
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#F0EEF3] pt-3 text-[12.5px]">
                <span className="font-medium text-[#6B6779]">
                  First-Time Marketplace Sellers (Any)
                </span>
                <span className="tabular-nums font-bold text-[#14121A]">
                  {e.firstTimeSuccessfulSellers}
                </span>
              </div>
            </AdminCard>
          </div>

          {/* Row 3 — 50 / 50 Detail Row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <AdminCard
              title="Verified Earnings Breakdown"
              subtitle="Student business net sales split between seller earnings and 2% platform commission"
              className="lg:col-span-6"
            >
              {/* Proportional stacked bar */}
              <div className="mb-4 flex h-3 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                {e.studentBusinessSalesSen > 0 ? (
                  <>
                    <div
                      className="h-full bg-[#4E2A84]"
                      style={{ width: `${sellerSharePct}%` }}
                      title={`Net Seller Earnings (${sellerSharePct}%)`}
                    />
                    <div
                      className="h-full bg-[#00A3A6]"
                      style={{ width: `${Math.max(2, commissionSharePct)}%` }}
                      title={`Platform Commission (${commissionSharePct}%)`}
                    />
                  </>
                ) : null}
              </div>

              <dl className="divide-y divide-[#F0EEF3] text-[13px]">
                <div className="flex items-center justify-between py-2.5 first:pt-0">
                  <dt className="flex items-center gap-2 font-medium text-[#4A4656]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#4E2A84]" aria-hidden="true" />
                    Net Seller Earnings (Pre-Withdrawal)
                  </dt>
                  <dd className="tabular-nums font-bold text-[#14121A]">
                    {formatCurrencySen(e.studentBusinessEarningsSen)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="flex items-center gap-2 font-medium text-[#4A4656]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#00A3A6]" aria-hidden="true" />
                    Platform Commission (2%)
                  </dt>
                  <dd className="tabular-nums font-semibold text-[#14121A]">
                    {formatCurrencySen(businessCommissionSen)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="font-semibold text-[#14121A]">Student Business Net Sales</dt>
                  <dd className="tabular-nums font-bold text-[#4E2A84]">
                    {formatCurrencySen(e.studentBusinessSalesSen)}
                  </dd>
                </div>
                <div className="flex items-center justify-between pt-2.5">
                  <dt className="font-medium text-[#6B6779]">Avg Earnings / Active Business Seller</dt>
                  <dd className="tabular-nums font-semibold text-[#14121A]">
                    {formatCurrencySen(e.avgEarningsPerBusinessSellerSen)}
                  </dd>
                </div>
              </dl>
            </AdminCard>

            <AdminCard
              title="Entrepreneurship by Faculty"
              subtitle="Student business participation and verified net sales by seller faculty"
              className="lg:col-span-6"
            >
              {facultyBreakdown.length === 0 ? (
                <AdminEmptyState
                  title="No student businesses recorded yet"
                  description="Faculty-level seller adoption and verified net sales will appear here automatically."
                />
              ) : (
                <div className="-mx-5 overflow-x-auto">
                  <table className="w-full min-w-[360px] text-left text-[13px]">
                    <thead className="border-y border-[#F0EEF3] bg-[#FAF9FC] text-[11.5px] font-semibold text-[#6B6779]">
                      <tr>
                        <th className="px-5 py-2.5">Faculty</th>
                        <th className="px-4 py-2.5 text-right">Active Sellers</th>
                        <th className="px-5 py-2.5 text-right">Net Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EEF3]">
                      {facultyBreakdown.map((row) => (
                        <tr key={row.faculty} className="hover:bg-[#FAF9FC]/70">
                          <td className="px-5 py-3 font-medium text-[#14121A]">
                            {row.faculty}
                            {row.publishedSellers > row.activeSellers ? (
                              <span className="ml-1.5 text-[11.5px] text-[#6B6779]">
                                ({row.publishedSellers} published)
                              </span>
                            ) : null}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-right font-semibold text-[#4A4656]">
                            {row.activeSellers}
                          </td>
                          <td className="tabular-nums px-5 py-3 text-right font-bold text-[#14121A]">
                            {formatCurrencySen(row.netSalesSen)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>
        </>
      )}
    </div>
  );
}
