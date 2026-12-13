"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminAnalyticsExport, AdminAnalyticsUnavailable } from "@/components/admin/AdminAnalyticsControls";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  EyeOff,
  FileCheck2,
  Flag,
  Package,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShoppingCart,
  Store,
  UserCheck,
  Users,
} from "lucide-react";
import { HorizontalBarList } from "@/components/analytics/SimpleCharts";
import {
  AdminCard,
  AdminEmptyState,
  AdminMetricCard,
  AdminPageHeader,
  AdminStatusBadge,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import type { AdminDashboardData } from "@/lib/admin/route-data";
import type { AnalyticsRangeKey } from "@/lib/analytics/metrics";
import { formatMytDateTime } from "@/lib/financials/policy";
import { formatCurrencySen } from "@/lib/format";

const RANGE_OPTIONS: Array<{ key: AnalyticsRangeKey; label: string }> = [
  { key: "7d", label: "Last 7 Days" },
  { key: "30d", label: "Last 30 Days" },
  { key: "90d", label: "Last 90 Days" },
  { key: "this_month", label: "This Month" },
  { key: "all", label: "All Time" },
];

function rangeDisplayLabel(range: AnalyticsRangeKey, start?: string | null, end?: string | null): string {
  if (range === "custom" && start && end) return `${start} to ${end}`;
  return RANGE_OPTIONS.find((r) => r.key === range)?.label ?? "Last 30 Days";
}

function NetSalesAreaChart({
  points,
}: {
  points: Array<{ day: string; amountSen: number }>;
}) {
  if (points.length === 0) {
    return (
      <AdminEmptyState
        title="No verified net sales in this period"
        description="Verified paid orders after executed refunds will appear here across the selected MYT date range."
      />
    );
  }

  const maxVal = Math.max(100, ...points.map((p) => p.amountSen));
  const niceMax = Math.ceil(maxVal / 10000) * 10000 || 10000;
  const w = 560;
  const h = 210;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const coords = points.map((p, i) => {
    const x =
      points.length === 1
        ? padL + plotW / 2
        : padL + (i / (points.length - 1)) * plotW;
    const y = padT + plotH - (p.amountSen / niceMax) * plotH;
    return { x, y, ...p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const firstCoord = coords[0];
  const lastCoord = coords[coords.length - 1];
  const areaPath =
    firstCoord && lastCoord
      ? `${linePath} L ${lastCoord.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${firstCoord.x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: padT + plotH - t * plotH,
    label: `RM ${Math.round((t * niceMax) / 100)}`,
  }));

  const xLabelIndices =
    points.length <= 5
      ? points.map((_, i) => i)
      : [0, Math.floor((points.length - 1) / 3), Math.floor(((points.length - 1) * 2) / 3), points.length - 1];

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-[220px] w-full overflow-visible"
        role="img"
        aria-label="Verified net sales trend chart"
      >
        <defs>
          <linearGradient id="adminSalesArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4E2A84" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#4E2A84" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => (
          <g key={tick.label}>
            <line
              x1={padL}
              y1={tick.y}
              x2={w - padR}
              y2={tick.y}
              stroke="#ECEAF3"
              strokeWidth="1"
            />
            <text
              x={padL - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="fill-[#6B6779] text-[10px] font-medium"
            >
              {tick.label}
            </text>
          </g>
        ))}

        <path d={areaPath} fill="url(#adminSalesArea)" />
        <path
          d={linePath}
          fill="none"
          stroke="#4E2A84"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {coords.map((c) => (
          <circle
            key={c.day}
            cx={c.x}
            cy={c.y}
            r="4"
            fill="#FFFFFF"
            stroke="#4E2A84"
            strokeWidth="2.2"
            tabIndex={0}
            aria-label={`${c.day}: ${formatCurrencySen(c.amountSen)}`}
          >
            <title>{`${c.day}: ${formatCurrencySen(c.amountSen)}`}</title>
          </circle>
        ))}

        {xLabelIndices.map((idx) => {
          const c = coords[idx];
          if (!c) return null;
          return (
            <text
              key={`x-${c.day}`}
              x={c.x}
              y={h - 6}
              textAnchor={idx === 0 ? "start" : idx === points.length - 1 ? "end" : "middle"}
              className="fill-[#6B6779] text-[10px] font-medium"
            >
              {c.day}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

function ListingsTypeDonut({
  segments,
}: {
  segments: Array<{ label: string; value: number; color: string; sublabel?: string }>;
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const radius = 42;
  const circ = 2 * Math.PI * radius;
  const arcs = segments.reduce<
    Array<{ label: string; value: number; color: string; dash: number; offset: number }>
  >((acc, seg) => {
    const used = acc.reduce((sum, item) => sum + item.dash, 0);
    const dash = total > 0 ? (Math.max(0, seg.value) / total) * circ : 0;
    acc.push({ ...seg, dash, offset: -used });
    return acc;
  }, []);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <svg
        viewBox="0 0 120 120"
        className="h-36 w-36 shrink-0"
        role="img"
        aria-label={`Listings and Free Items distribution totaling ${total}`}
      >
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#F0EEF3" strokeWidth="16" />
        {total > 0
          ? arcs.map((a) => (
              <circle
                key={a.label}
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={a.color}
                strokeWidth="16"
                strokeDasharray={`${a.dash} ${circ}`}
                strokeDashoffset={a.offset}
                transform="rotate(-90 60 60)"
              />
            ))
          : null}
        <text
          x="60"
          y="57"
          textAnchor="middle"
          className="fill-[#14121A] text-[18px] font-bold"
        >
          {total}
        </text>
        <text
          x="60"
          y="72"
          textAnchor="middle"
          className="fill-[#6B6779] text-[9.5px] font-medium"
        >
          Total Posts
        </text>
      </svg>

      <ul className="w-full flex-1 space-y-2.5 text-[13px]">
        {segments.map((s) => {
          const pct = total > 0 ? ((s.value / total) * 100).toFixed(1) : "0.0";
          return (
            <li key={s.label} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                  aria-hidden="true"
                />
                <span className="truncate font-medium text-[#14121A]">{s.label}</span>
              </span>
              <span className="tabular-nums shrink-0 font-semibold text-[#4A4656]">
                {s.value}{" "}
                <span className="text-[11.5px] font-medium text-[#6B6779]">({pct}%)</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ActivityIcon({ action }: { action: string }) {
  if (action.startsWith("user_")) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#DDF5F2] text-[#008285]">
        <UserCheck className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  if (action.includes("hidden") || action.includes("restored")) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
        <EyeOff className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  if (action.startsWith("dispute_") || action.startsWith("report_")) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E4F0FC] text-[#1D70B8]">
        <FileCheck2 className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FEF3E6] text-[#B54708]">
      <RefreshCw className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

// UI: ADMIN OVERVIEW DASHBOARD — Top-level platform KPIs, queues, and quick navigation (/admin)
export function AdminDashboardClient({ data }: { data: AdminDashboardData }) {
  const router = useRouter();
  const [showCustom, setShowCustom] = useState(data.range === "custom");
  const [startDate, setStartDate] = useState(data.customStart ?? "");
  const [endDate, setEndDate] = useState(data.customEnd ?? "");

  const { stats, requiresAttention, recentActivity, recentListings, categoryNames } = data;
  const periodLabel = rangeDisplayLabel(data.range, data.customStart, data.customEnd);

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
    router.push(`/admin?range=${encodeURIComponent(next)}`);
  }

  return (
    <div className="space-y-6">
      {/* Section A — Page Heading & Controls */}
      <AdminPageHeader
        title="Dashboard"
        subtitle="Monitor your campus marketplace at a glance."
        actions={
          <>
            <div className="relative inline-flex items-center">
              <Calendar
                className="pointer-events-none absolute left-3 h-4 w-4 text-[#6B6779]"
                aria-hidden="true"
              />
              <select
                aria-label="Analytics date range (MYT)"
                value={showCustom ? "custom" : data.range}
                onChange={(e) => handleRangeSelect(e.target.value)}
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
          onSubmit={(e) => {
            e.preventDefault();
            if (!startDate || !endDate) return;
            router.push(
              `/admin?range=custom&start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}`
            );
          }}
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#E2E0EB] bg-white px-4 py-3 text-[12.5px]"
        >
          <span className="font-semibold text-[#4A4656]">Custom MYT Range:</span>
          <input
            type="date"
            aria-label="Custom start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-lg border border-[#E2E0EB] px-2.5 py-1.5 text-xs text-[#14121A]"
          />
          <span className="text-[#6B6779]">to</span>
          <input
            type="date"
            aria-label="Custom end date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-lg border border-[#E2E0EB] px-2.5 py-1.5 text-xs text-[#14121A]"
          />
          <button
            type="submit"
            disabled={!startDate || !endDate}
            className="rounded-lg bg-[#4E2A84] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#381C63] disabled:opacity-45"
          >
            Apply Range
          </button>
        </form>
      ) : null}

      {data.analyticsError ? (
        <AdminAnalyticsUnavailable />
      ) : (
        <>
          {/* Section B — 4 Primary KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <AdminMetricCard
              label="Registered Members"
              value={String(stats.overview.totalMembers)}
              meta={`${stats.overview.studentsCount} students · ${stats.overview.staffCount} staff · Historical (excl. admins)`}
              icon={<Users className="h-5 w-5" />}
              tone="purple"
            />
            <AdminMetricCard
              label="Sellers with Published Listings"
              value={String(stats.overview.activeSellers)}
              meta={`${stats.overview.activeListings} published listings · Current state`}
              icon={<Store className="h-5 w-5" />}
              tone="teal"
            />
            <AdminMetricCard
              label="Paid Orders"
              value={String(stats.overview.verifiedTransactions)}
              meta={`${stats.overview.completedOrders} completed · ${periodLabel}`}
              icon={<ShoppingCart className="h-5 w-5" />}
              tone="blue"
            />
            <AdminMetricCard
              label="Net Sales"
              value={formatCurrencySen(stats.overview.netProductSalesSen)}
              meta={`After refunds · ${periodLabel}`}
              icon={<Coins className="h-5 w-5" />}
              tone="amber"
            />
          </div>

          {/* Section C — Marketplace Analytics Charts (60% / 40%) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <AdminCard
              title="Net Sales Trend"
              subtitle={`Verified marketplace net sales after refunds (${periodLabel}, MYT)`}
              className="lg:col-span-7"
            >
              <NetSalesAreaChart points={stats.salesTrend} />
            </AdminCard>

            <AdminCard
              title="All Posts by Type"
              subtitle="All commercial listing statuses & non-commercial Free Items posts"
              className="lg:col-span-5"
            >
              <ListingsTypeDonut
                segments={[
                  {
                    label: "Student Business",
                    value: stats.listingsByType.studentBusiness,
                    color: "#4E2A84",
                  },
                  {
                    label: "Pre-loved",
                    value: stats.listingsByType.preLoved,
                    color: "#00A3A6",
                  },
                  {
                    label: "Services",
                    value: stats.listingsByType.services,
                    color: "#1D70B8",
                  },
                  {
                    label: "Free Items (non-commercial)",
                    value: stats.listingsByType.freeItems,
                    color: "#C4B5FD",
                  },
                ]}
              />
            </AdminCard>
          </div>
        </>
      )}

      {/* Section D & E — Requires Attention & Recent Administrative Activity */}
      <div className="grid gap-4 lg:grid-cols-12">
        <AdminCard
          title="Requires Attention"
          headerIcon={
            <AlertTriangle className="h-4.5 w-4.5 text-[#B54708]" aria-hidden="true" />
          }
          className="lg:col-span-5"
        >
          <div className="space-y-2.5">
            {[
              {
                href: "/admin/reports?reportsStatus=open",
                icon: <Flag className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />,
                iconBg: "bg-[#EDE5F6]",
                label: "Community Reports",
                desc: "Submitted and under-review reports awaiting moderation",
                count: requiresAttention.openReports,
              },
              {
                href: "/admin/disputes",
                icon: <ShieldAlert className="h-4 w-4 text-[#1D70B8]" aria-hidden="true" />,
                iconBg: "bg-[#E4F0FC]",
                label: "Active Disputes",
                desc: "Open and under-review buyer protection cases",
                count: requiresAttention.activeDisputes,
              },
              {
                href: "/admin/refunds?status=pending_execution",
                icon: <RefreshCw className="h-4 w-4 text-[#B54708]" aria-hidden="true" />,
                iconBg: "bg-[#FEF3E6]",
                label: "Refunds Awaiting Execution",
                desc: "Approved buyer refunds ready for execution",
                count: requiresAttention.pendingRefunds,
              },
            ].map((row) => (
              <Link
                key={row.label}
                href={row.href}
                className="group flex items-center justify-between gap-3 rounded-2xl border border-[#ECEAF3] bg-[#FAF9FC] px-3.5 py-3 transition-colors duration-150 hover:border-[#4E2A84]/40 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${row.iconBg}`}
                  >
                    {row.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
                      {row.label}
                    </p>
                    <p className="truncate text-[11.5px] text-[#6B6779]">{row.desc}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`tabular-nums rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                      row.count === null
                        ? "bg-[#F0EEF3] text-[#6B6779]"
                        : row.count > 0
                          ? "bg-[#FEF3E6] text-[#B54708]"
                          : "bg-[#ECFDF3] text-[#027A48]"
                    }`}
                  >
                    {row.count === null ? "—" : row.count}
                  </span>
                  <ChevronRight
                    className="h-4 w-4 text-[#8B869B] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#4E2A84]"
                    aria-hidden="true"
                  />
                </div>
              </Link>
            ))}
          </div>
        </AdminCard>

        <AdminCard
          title="Recent Administrative Activity"
          headerIcon={<Clock className="h-4.5 w-4.5 text-[#4E2A84]" aria-hidden="true" />}
          headerAction={
            <Link
              href="/admin/audit-logs"
              className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
            >
              <span>View Audit Logs</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          }
          className="lg:col-span-7"
        >
          {data.recentActivityError ? (
            <AdminUnavailableState message={data.recentActivityError} />
          ) : recentActivity.length === 0 ? (
            <AdminEmptyState
              title="No administrative actions logged yet"
              description="Moderation, dispute, and financial recovery actions will appear here chronologically."
            />
          ) : (
            <ul className="divide-y divide-[#F0EEF3]">
              {recentActivity.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <ActivityIcon action={item.action} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-semibold text-[#14121A]">
                        {item.actionLabel}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-[#6B6779]">
                        <span className="capitalize">{item.targetKind.replace(/_/g, " ")}</span>{" "}
                        ({item.targetRef}) · {item.reason}
                      </p>
                    </div>
                  </div>
                  <span className="tabular-nums shrink-0 pl-11 text-[11.5px] font-medium text-[#6B6779] sm:pl-0">
                    {formatMytDateTime(item.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
      </div>

      {/* Section F — Recent Listings */}
      <AdminCard
        title="Recent Listings"
        subtitle="Latest commercial listings for quick inspection"
        headerAction={
          <Link
            href="/admin/listings"
            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
          >
            <span>View All Listings</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      >
        {data.recentListingsError ? (
          <AdminUnavailableState message={data.recentListingsError} />
        ) : recentListings.length === 0 ? (
          <AdminEmptyState
            title="No commercial listings found"
            description="Published, draft, or moderated listings will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead className="border-b border-[#E2E0EB] text-[11.5px] font-semibold text-[#6B6779]">
                <tr>
                  <th className="pb-2.5 pr-4">Listing</th>
                  <th className="pb-2.5 pr-4">Seller</th>
                  <th className="pb-2.5 pr-4">Type</th>
                  <th className="pb-2.5 pr-4">Price</th>
                  <th className="pb-2.5 pr-4">Status</th>
                  <th className="pb-2.5 pr-4">Updated</th>
                  <th className="pb-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEF3]">
                {recentListings.map((l) => (
                  <tr
                    key={l.id}
                    className="transition-colors duration-100 hover:bg-[#FAF9FC]"
                  >
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-3">
                        {l.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={l.thumbnailUrl}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-xl border border-[#E2E0EB] object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F0EEF3] text-[#6B6779]">
                            <Package className="h-4 w-4" aria-hidden="true" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <Link
                            href={`/listing/${l.id}`}
                            className="block max-w-[240px] truncate font-semibold text-[#14121A] hover:text-[#4E2A84] hover:underline"
                          >
                            {l.title}
                          </Link>
                          <p className="font-mono text-[11px] text-[#6B6779]">{l.shortRef}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-medium text-[#4A4656]">{l.sellerName}</td>
                    <td className="py-3 pr-4">
                      <AdminStatusBadge
                        status={l.kind}
                        tone={
                          l.kind === "business"
                            ? "purple"
                            : l.kind === "service"
                              ? "info"
                              : "neutral"
                        }
                        showDot={false}
                      />
                    </td>
                    <td className="tabular-nums py-3 pr-4 font-semibold text-[#14121A]">
                      {formatCurrencySen(l.priceSen)}
                    </td>
                    <td className="py-3 pr-4">
                      <AdminStatusBadge status={l.status} />
                    </td>
                    <td className="tabular-nums py-3 pr-4 text-[12px] text-[#6B6779]">
                      {formatMytDateTime(l.updatedAt)}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/admin/listings?listingsQ=${encodeURIComponent(l.title)}`}
                        className="inline-flex items-center rounded-lg border border-[#E2E0EB] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#EDE5F6]/50"
                      >
                        Manage
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {!data.analyticsError ? (
        <>
          {/* Section G — Secondary Platform Analytics (Preserved Verified Metrics) */}
          <div className="space-y-4 pt-1">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {[
                { label: "Measured Active Users", val: String(stats.overview.measuredActiveUsers) },
                { label: "Verified Checkouts", val: String(stats.overview.verifiedCheckouts) },
                {
                  label: "Gross Verified Sales",
                  val: formatCurrencySen(stats.overview.grossProductSalesSen),
                },
                {
                  label: "Net Commission (2%)",
                  val: formatCurrencySen(stats.overview.netPlatformCommissionSen),
                },
                {
                  label: "Average Order Value",
                  val: formatCurrencySen(stats.overview.averageOrderValueSen),
                },
                { label: "Completed Services", val: String(stats.overview.completedServices) },
                {
                  label: "Free Item Posts",
                  val: `${stats.noticeboard.total} (${stats.noticeboard.active} active)`,
                },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-2xl border border-[#E2E0EB] bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(20,18,26,0.02)]"
                >
                  <p className="truncate text-[11px] font-medium text-[#6B6779]">{m.label}</p>
                  <p className="tabular-nums mt-1 text-[15px] font-bold text-[#14121A]">{m.val}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <AdminCard
                title="Sales by Category (Proportional Est.)"
                subtitle="Order-level refunds allocated proportionally across items via exact integer-sen distribution."
              >
                <HorizontalBarList
                  items={stats.categorySales.map((c) => ({
                    id: c.categoryId,
                    label: categoryNames[c.categoryId] ?? c.categoryId,
                    value: c.amountSen,
                  }))}
                  valueFormatter={(v) => formatCurrencySen(v)}
                  emptyLabel="No paid category sales yet."
                />
              </AdminCard>

              <AdminCard
                title="Engagement & Trust Summary"
                headerIcon={<Shield className="h-4.5 w-4.5 text-[#008285]" aria-hidden="true" />}
              >
                <div className="grid gap-2.5 text-[13px] text-[#4A4656] sm:grid-cols-2">
                  <div className="rounded-xl bg-[#FAF9FC] px-3.5 py-2.5">
                    <p className="text-[11.5px] text-[#6B6779]">Legitimate Listing Views</p>
                    <p className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                      {stats.engagement.totalViews}{" "}
                      <span className="text-[11.5px] font-normal text-[#6B6779]">
                        ({stats.engagement.uniqueViewers} unique)
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF9FC] px-3.5 py-2.5">
                    <p className="text-[11.5px] text-[#6B6779]">Saved Favourites (Current Total)</p>
                    <p className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                      {stats.engagement.totalFavourites}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF9FC] px-3.5 py-2.5">
                    <p className="text-[11.5px] text-[#6B6779]">Community Reports (Current / Historical)</p>
                    <p className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                      {stats.trustAndSafety.openReports} open ·{" "}
                      <span className="font-normal text-[#6B6779]">
                        {stats.trustAndSafety.resolvedReports} resolved
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF9FC] px-3.5 py-2.5">
                    <p className="text-[11.5px] text-[#6B6779]">Disputes (Current Active / Historical Resolved)</p>
                    <p className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                      {stats.trustAndSafety.activeDisputes} active ·{" "}
                      <span className="font-normal text-[#6B6779]">
                        {stats.trustAndSafety.resolvedDisputes} resolved
                      </span>
                    </p>
                    <p className="tabular-nums mt-0.5 text-[11px] text-[#6B6779]">
                      Period rate ({periodLabel}):{" "}
                      <strong className="text-[#14121A]">
                        {stats.trustAndSafety.disputeRatePct === null
                          ? "N/A"
                          : `${stats.trustAndSafety.disputeRatePct}%`}
                      </strong>{" "}
                      ({stats.trustAndSafety.periodDisputes} disputes / {stats.overview.verifiedTransactions} paid orders)
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF9FC] px-3.5 py-2.5 sm:col-span-2">
                    <p className="text-[11.5px] text-[#6B6779]">Account &amp; Review Moderation</p>
                    <p className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                      {stats.overview.restrictedCount} suspended accounts ·{" "}
                      {stats.trustAndSafety.hiddenReviews} hidden reviews
                    </p>
                  </div>
                </div>
              </AdminCard>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
