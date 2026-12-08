"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AdminAnalyticsExport, AdminAnalyticsUnavailable } from "@/components/admin/AdminAnalyticsControls";
import {
  Briefcase,
  BriefcaseBusiness,
  Calendar,
  ChevronDown,
  Gift,
  HeartHandshake,
  RefreshCw,
  Store,
  TrendingUp,
} from "lucide-react";
import {
  AdminCard,
  AdminEmptyState,
  AdminMetricCard,
  AdminPageHeader,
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
  const [hoveredSegment, setHoveredSegment] = useState<string | null>(null);

  const { stats, facultyBreakdown } = data;
  const e = stats.entrepreneurship;
  const bp = e.businessParticipation;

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

  // Student Business Sales Progress donut segments (mutually exclusive over cohort)
  const participationSegments = [
    {
      label: "First-time successful sellers",
      count: bp.newSuccessfulSellers,
      pct: bp.newSuccessfulPct,
      color: "#4E2A84",
    },
    {
      label: "Returning successful sellers",
      count: bp.returningSuccessfulSellers,
      pct: bp.returningSuccessfulPct,
      color: "#589FA5",
    },
    {
      label: "No completed sales",
      count: bp.noCompletedSalesSellers,
      pct: bp.noCompletedSalesPct,
      color: "#D8D3E1",
    },
  ];
  const donutRadius = 54;
  const donutCirc = 2 * Math.PI * donutRadius;
  const donutArcs = participationSegments.reduce<
    Array<{ label: string; count: number; pct: number; color: string; dash: number; offset: number }>
  >((acc, seg) => {
    const used = acc.reduce((sum, item) => sum + item.dash, 0);
    const dash = bp.totalBusinessSellers > 0 ? (seg.count / bp.totalBusinessSellers) * donutCirc : 0;
    acc.push({ ...seg, dash, offset: -used });
    return acc;
  }, []);
  const activeSegment = hoveredSegment
    ? participationSegments.find((s) => s.label === hoveredSegment) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Header + Compact MYT Date Selector + Export */}
      <AdminPageHeader
        title="Student Entrepreneurship"
        subtitle="Monitor student business participation, sales performance, and campus marketplace activity."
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

            <AdminAnalyticsExport key={exportHref} href={exportHref} unavailable={Boolean(data.analyticsError)} />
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
        <AdminAnalyticsUnavailable />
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
              wrapMeta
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

          {/* Row 2 — 50 / 50 Visual Insight Row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <AdminCard
              title="Campus Marketplace Activity"
              subtitle="Student participation across marketplace activities."
              className="flex flex-col lg:col-span-6"
            >
              <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col justify-between rounded-2xl border border-[#E7DDF7] bg-[#F3EEFB] p-4">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#14121A]">
                    <Store className="h-[18px] w-[18px] shrink-0 text-[#4E2A84]" aria-hidden="true" />
                    <span>Student Business</span>
                  </div>
                  <div className="mt-3">
                    <p className="tabular-nums text-2xl font-extrabold leading-tight text-[#4E2A84]">
                      {e.publishedStudentBusinessSellers.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[12.5px] text-[#4A4656]">
                      Business seller{e.publishedStudentBusinessSellers === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-[#DCEEEB] bg-[#F0F8F7] p-4">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#14121A]">
                    <RefreshCw className="h-[18px] w-[18px] shrink-0 text-[#008386]" aria-hidden="true" />
                    <span>Pre-loved Resale</span>
                  </div>
                  <div className="mt-3">
                    <p className="tabular-nums text-2xl font-extrabold leading-tight text-[#008386]">
                      {e.preLovedSellersCount.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[12.5px] text-[#4A4656] tabular-nums">
                      Seller{e.preLovedSellersCount === 1 ? "" : "s"} · {e.preLovedCompletedTransactions.toLocaleString()} completed
                    </p>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-[#D9EAF6] bg-[#EEF6FB] p-4">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#14121A]">
                    <BriefcaseBusiness className="h-[18px] w-[18px] shrink-0 text-[#1D70B8]" aria-hidden="true" />
                    <span>Student Services</span>
                  </div>
                  <div className="mt-3">
                    <p className="tabular-nums text-2xl font-extrabold leading-tight text-[#1D70B8]">
                      {e.activeServiceProviders.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[12.5px] text-[#4A4656] tabular-nums">
                      Provider{e.activeServiceProviders === 1 ? "" : "s"} · {stats.services.completedServices.toLocaleString()} completed
                    </p>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-[#EAE5DA] bg-[#F7F5F0] p-4">
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-[#14121A]">
                    <Gift className="h-[18px] w-[18px] shrink-0 text-[#6E5A3E]" aria-hidden="true" />
                    <span>Free Items</span>
                    <span className="text-[11px] font-medium text-[#6B6779]">(Non-commercial)</span>
                  </div>
                  <div className="mt-3">
                    <p className="tabular-nums text-2xl font-extrabold leading-tight text-[#6E5A3E]">
                      {stats.noticeboard.contributors.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[12.5px] text-[#4A4656] tabular-nums">
                      Contributor{stats.noticeboard.contributors === 1 ? "" : "s"} · {stats.noticeboard.active.toLocaleString()} active post{stats.noticeboard.active === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
              </div>

              <p className="mt-3 text-[12px] text-[#6B6779]">
                Participation categories may include the same student.
              </p>
            </AdminCard>

            <AdminCard
              title="Student Business Sales Progress"
              subtitle="Sales achievement of student business sellers within the selected period."
              className="flex flex-col lg:col-span-6"
            >
              {bp.totalBusinessSellers === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-4 py-3 text-center">
                  <svg
                    viewBox="0 0 148 148"
                    className="h-[160px] w-[160px] shrink-0"
                    role="img"
                    aria-label="0 business sellers in selected period"
                  >
                    <circle
                      cx="74"
                      cy="74"
                      r={donutRadius}
                      fill="none"
                      stroke="#EFEBF5"
                      strokeWidth="19"
                    />
                    <text
                      x="74"
                      y="71"
                      textAnchor="middle"
                      className="fill-[#14121A] text-[24px] font-extrabold"
                    >
                      0
                    </text>
                    <text
                      x="74"
                      y="88"
                      textAnchor="middle"
                      className="fill-[#6B6779] text-[10.5px] font-medium"
                    >
                      Business sellers
                    </text>
                  </svg>
                  <p className="text-[13px] text-[#6B6779]">
                    No student business participation data for this period.
                  </p>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-between gap-5 py-1">
                  <div className="relative shrink-0">
                    <svg
                      viewBox="0 0 148 148"
                      className="h-[160px] w-[160px] shrink-0"
                      role="img"
                      aria-label={`Student business sales progress totaling ${bp.totalBusinessSellers} business sellers`}
                    >
                      <circle
                        cx="74"
                        cy="74"
                        r={donutRadius}
                        fill="none"
                        stroke="#EFEBF5"
                        strokeWidth="19"
                      />
                      {donutArcs.map((a) =>
                        a.count > 0 ? (
                          <circle
                            key={a.label}
                            cx="74"
                            cy="74"
                            r={donutRadius}
                            fill="none"
                            stroke={a.color}
                            strokeWidth={hoveredSegment === a.label ? "21" : "19"}
                            strokeDasharray={`${a.dash} ${donutCirc}`}
                            strokeDashoffset={a.offset}
                            transform="rotate(-90 74 74)"
                            tabIndex={0}
                            aria-label={`${a.label}: ${a.count} (${a.pct}% of business sellers)`}
                            onMouseEnter={() => setHoveredSegment(a.label)}
                            onMouseLeave={() => setHoveredSegment(null)}
                            onFocus={() => setHoveredSegment(a.label)}
                            onBlur={() => setHoveredSegment(null)}
                            className="cursor-pointer transition-[stroke-width] duration-150 focus:outline-none"
                          >
                            <title>{`${a.label}: ${a.count} (${a.pct}%)`}</title>
                          </circle>
                        ) : null
                      )}
                      <text
                        x="74"
                        y="71"
                        textAnchor="middle"
                        className="fill-[#14121A] text-[24px] font-extrabold"
                      >
                        {bp.totalBusinessSellers}
                      </text>
                      <text
                        x="74"
                        y="88"
                        textAnchor="middle"
                        className="fill-[#6B6779] text-[10.5px] font-medium"
                      >
                        Business sellers
                      </text>
                    </svg>
                    {activeSegment ? (
                      <div
                        role="status"
                        className="pointer-events-none absolute -bottom-2 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-[#E2E0EB] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#14121A] shadow-sm"
                      >
                        {activeSegment.label}: {activeSegment.count} ({activeSegment.pct}%)
                      </div>
                    ) : null}
                  </div>

                  <ul className="w-full space-y-2.5 text-[13px]">
                    {participationSegments.map((seg) => (
                      <li
                        key={seg.label}
                        className="flex items-center justify-between gap-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: seg.color }}
                            aria-hidden="true"
                          />
                          <span className="font-medium text-[#14121A]">{seg.label}</span>
                        </div>
                        <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
                          <span className="text-[12px] text-[#6B6779]">{seg.pct}%</span>
                          <span className="min-w-[1.5rem] text-right font-bold text-[#14121A]">
                            {seg.count}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </AdminCard>
          </div>

          {/* Row 3 — 50 / 50 Detail Row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <AdminCard
              title="Student Business Earnings"
              subtitle="Distribution of verified student business net sales."
              className="flex flex-col lg:col-span-6"
            >
              {/* A. Total Net Sales summary panel */}
              <div className="rounded-2xl border border-[#E7DDF7] bg-[#F3EEFB] px-4 py-3.5">
                <p className="text-[12.5px] font-medium text-[#4A4656]">Total Net Sales</p>
                <p className="mt-1 tabular-nums text-2xl font-extrabold tracking-tight text-[#4E2A84]">
                  {formatCurrencySen(e.studentBusinessSalesSen)}
                </p>
                <p className="mt-0.5 text-[12px] text-[#6B6779]">Before platform commission</p>
              </div>

              {/* B. Seller Earnings & Platform Commission tiles */}
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#E9E2F5] bg-[#F7F4FB] p-3.5">
                  <p className="text-[12.5px] font-medium text-[#4A4656]">Seller Earnings</p>
                  <p className="mt-1 tabular-nums text-xl font-extrabold text-[#4E2A84]">
                    {formatCurrencySen(e.studentBusinessEarningsSen)}
                  </p>
                  <p className="mt-1 text-[12px] text-[#6B6779]">Before withdrawals</p>
                </div>

                <div className="rounded-2xl border border-[#DCEEEB] bg-[#F0F8F7] p-3.5">
                  <p className="text-[12.5px] font-medium text-[#4A4656]">Platform Commission</p>
                  <p className="mt-1 tabular-nums text-xl font-extrabold text-[#008386]">
                    {formatCurrencySen(businessCommissionSen)}
                  </p>
                  <p className="mt-1 text-[12px] text-[#6B6779]">2% applicable rate</p>
                </div>
              </div>

              {/* C. Dynamic proportional distribution bar */}
              <div className="mt-3.5">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                  {e.studentBusinessSalesSen > 0 ? (
                    <>
                      {e.studentBusinessEarningsSen > 0 ? (
                        <div
                          className="h-full bg-[#4E2A84]"
                          style={{ width: `${sellerSharePct}%` }}
                          title={`Seller Earnings (${sellerSharePct}%)`}
                        />
                      ) : null}
                      {businessCommissionSen > 0 ? (
                        <div
                          className="h-full bg-[#00A3A6]"
                          style={{ width: `${commissionSharePct}%` }}
                          title={`Platform Commission (${commissionSharePct}%)`}
                        />
                      ) : null}
                    </>
                  ) : null}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#6B6779] tabular-nums">
                  {e.studentBusinessSalesSen > 0 ? (
                    <>
                      <span>{sellerSharePct}% seller earnings</span>
                      <span>{commissionSharePct}% commission</span>
                    </>
                  ) : (
                    <span>No verified student business sales in this period.</span>
                  )}
                </div>
              </div>

              {/* D. Average Earnings per Active Seller */}
              <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-[#F0EEF3] pt-3.5">
                <div>
                  <p className="text-[13px] font-semibold text-[#14121A]">
                    Average Earnings per Active Seller
                  </p>
                  <p className="text-[11.5px] text-[#6B6779]">Before withdrawals</p>
                </div>
                <p className="tabular-nums text-lg font-extrabold text-[#14121A]">
                  {formatCurrencySen(e.avgEarningsPerBusinessSellerSen)}
                </p>
              </div>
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
