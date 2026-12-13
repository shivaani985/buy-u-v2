"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Gift,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  Shield,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
  User,
  X,
} from "lucide-react";
import {
  adminCreateCatalogItemAction,
  adminDeleteCatalogItemAction,
  adminModerateFreeNoticeAction,
  adminModerateListingAction,
  adminModerateReviewAction,
  adminModerateUserAction,
  adminResolveReportAction,
  adminToggleSpotOrCategoryAction,
  adminUpdateCatalogItemAction,
} from "@/app/marketplace-actions";
import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { AdminPaginationBar } from "@/components/admin/AdminPaginationBar";
import {
  HorizontalBarList,
  SimpleDonutBreakdown,
  TrendLineChart,
} from "@/components/analytics/SimpleCharts";
import { ReviewGallery } from "@/components/reviews/ReviewGallery";
import { ListingImage } from "@/components/shared/ListingImage";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import type { AdminPaginatedSlice } from "@/lib/admin/pagination";
import type {
  AnalyticsRangeKey,
  computeAdminPlatformAnalytics,
} from "@/lib/analytics/metrics";
import { formatMytDateTime } from "@/lib/financials/policy";
import { formatCurrencySen, formatShortDate } from "@/lib/format";
import { getNoticeboardStatus } from "@/lib/marketplace/free-noticeboard";
import type { ReviewMediaAttachment } from "@/lib/reviews/presentation";

type AdminStats = ReturnType<typeof computeAdminPlatformAnalytics>;

export type AdminPortalTab =
  | "analytics"
  | "entrepreneurship"
  | "users"
  | "listings"
  | "reports"
  | "reviews"
  | "catalog"
  | "audit";

export interface AdminUserItem {
  id: string;
  displayName: string;
  email: string;
  role: string;
  status: string;
  faculty: string | null;
  isAdmin: boolean;
  createdAt: string;
}

export interface AdminListingItem {
  id: string;
  slug?: string | null;
  title: string;
  kind: string;
  status: string;
  sellerId: string;
  sellerName: string;
  priceSen: number;
}

export interface AdminFreeNoticeItem {
  id: string;
  title: string;
  donorName: string;
  pickupLocation: string | null;
  expiresAt: string;
  status: string;
  createdAt: string;
}

export interface AdminReportTargetPreview {
  kind: "listing" | "user" | "free_notice" | "review" | "message" | "unavailable";
  title: string;
  shortRef?: string | null;
  listingType?: string | null;
  storefrontName?: string | null;
  subtitle?: string | null;
  category?: string | null;
  priceSen?: number | null;
  stock?: number | null;
  status: string;
  imageUrl?: string | null;
  imageUrls?: string[];
  rating?: number | null;
  meta?: string | null;
  description?: string | null;
  updatedAt?: string | null;
}

export interface AdminReportItem {
  id: string;
  reportCode: string;
  targetKind: string;
  targetId: string;
  targetSummary: string;
  targetHref: string | null;
  targetPreview?: AdminReportTargetPreview | null;
  reporterName?: string | null;
  reporterEmail?: string | null;
  reason: string;
  explanation: string;
  status: string;
  priority: string;
  outcome: string | null;
  decisionReason?: string | null;
  adminNotes: string | null;
  resolvedAt?: string | null;
  resolvedByName?: string | null;
  createdAt: string;
}

export interface AdminReviewItem {
  id: string;
  rating: number;
  comment: string;
  hidden: boolean;
  isAnonymous?: boolean;
  reviewerLabel: string;
  listingTitle: string;
  listingHref: string | null;
  sellerName: string;
  sellerResponse: string | null;
  moderationReason: string | null;
  editedAt?: string | null;
  media?: ReviewMediaAttachment[];
  createdAt: string;
}

export interface AdminAuditLogItem {
  id: string;
  action: string;
  targetKind: string;
  targetId: string | null;
  targetRef: string;
  reason: string;
  createdAt: string;
}

export type AdminPortalSingleSection = Exclude<AdminPortalTab, "analytics"> | "free-items";

export interface AdminPortalProps {
  initialTab?: AdminPortalTab;
  singleSection?: AdminPortalSingleSection;
  basePath?: string;
  highlightedReportId?: string;
  range: AnalyticsRangeKey;
  customStart?: string | null;
  customEnd?: string | null;
  stats: AdminStats;
  analyticsError?: string;
  users: AdminPaginatedSlice<AdminUserItem>;
  listings: AdminPaginatedSlice<AdminListingItem>;
  freeNotices: AdminPaginatedSlice<AdminFreeNoticeItem>;
  reports: AdminPaginatedSlice<AdminReportItem>;
  reviews: AdminPaginatedSlice<AdminReviewItem>;
  catalog: {
    categories: Array<{ id: string; name: string; kind: string; active: boolean }>;
    collectionAreas: Array<{ id: string; name: string; active: boolean }>;
    error?: string;
  };
  auditLogs: AdminPaginatedSlice<AdminAuditLogItem>;
}

interface PendingConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: "danger" | "primary";
  requireReason: boolean;
  reasonPlaceholder?: string;
  initialReason?: string;
  onConfirm: (reason: string) => Promise<{ ok: boolean; message: string }>;
}

// UI: ADMIN MANAGEMENT PORTAL — Unified module renderer for users, listings, payments, refunds, withdrawals, reports, reviews & audit logs
export function AdminPlatformPortalClient({
  initialTab,
  singleSection,
  basePath,
  highlightedReportId,
  range,
  customStart,
  customEnd,
  stats,
  analyticsError,
  users,
  listings,
  freeNotices,
  reports,
  reviews,
  catalog,
  auditLogs,
}: AdminPortalProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const resolvedInitialTab: AdminPortalTab =
    singleSection === "free-items"
      ? "listings"
      : singleSection ?? initialTab ?? "analytics";
  const [tab, setTab] = useState<AdminPortalTab>(resolvedInitialTab);
  const effectiveBasePath = basePath ?? "/admin";
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirmState | null>(null);
  const [inspectedReport, setInspectedReport] = useState<AdminReportItem | null>(null);
  const [activeInspectPhotoIdx, setActiveInspectPhotoIdx] = useState(0);

  useEffect(() => {
    if (!inspectedReport) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !confirmState) {
        setInspectedReport(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectedReport, confirmState]);

  const [startDate, setStartDate] = useState(customStart ?? "");
  const [endDate, setEndDate] = useState(customEnd ?? "");

  // Local draft inputs synced to server URL search params on submit
  const [userSearch, setUserSearch] = useState(users.q);
  const [listingSearch, setListingSearch] = useState(listings.q);
  const [freeSearch, setFreeSearch] = useState(freeNotices.q);
  const [reportSearch, setReportSearch] = useState(reports.q);
  const [reviewSearch, setReviewSearch] = useState(reviews.q);
  const [auditSearch, setAuditSearch] = useState(auditLogs.q);

  // Catalog CRUD state
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryKind, setNewCategoryKind] = useState<"product" | "service">("product");
  const [newAreaName, setNewAreaName] = useState("");
  const [editingCatalog, setEditingCatalog] = useState<{
    table: "categories" | "collection_areas";
    id: string;
    name: string;
    kind?: "product" | "service";
  } | null>(null);

  const categoryNameMap = new Map(catalog.categories.map((c) => [c.id, c.name]));

  useEffect(() => {
    if (!highlightedReportId || tab !== "reports") return;
    document
      .querySelector<HTMLElement>('[data-report-target="true"]')
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [highlightedReportId, tab]);

  function pushParams(updates: Record<string, string | null>, targetTab?: AdminPortalTab) {
    const next = new URLSearchParams(searchParams.toString());
    if (targetTab && !singleSection) next.set("tab", targetTab);
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "all" || (k.endsWith("Page") && v === "1")) {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    const qs = next.toString();
    router.push(qs ? `${effectiveBasePath}?${qs}` : effectiveBasePath, { scroll: false });
  }

  function handleTabChange(nextTab: AdminPortalTab) {
    setTab(nextTab);
    pushParams({}, nextTab);
  }

  async function runConfirmed(reason: string) {
    if (!confirmState || busy) return;
    setBusy(confirmState.title);
    setFeedback(null);
    try {
      const res = await confirmState.onConfirm(reason);
      setFeedback({ type: res.ok ? "ok" : "err", text: res.message });
      if (res.ok) {
        setConfirmState(null);
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  const exportHref =
    range === "custom" && customStart && customEnd
      ? `/api/admin/analytics/export?range=custom&start=${encodeURIComponent(customStart)}&end=${encodeURIComponent(customEnd)}`
      : `/api/admin/analytics/export?range=${encodeURIComponent(range)}`;

  return (
    <div className="space-y-5">
      {/* Tabs (only shown when mounted in legacy multi-tab mode) */}
      {!singleSection ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E6E3EE] bg-white p-3">
          <div role="tablist" aria-label="Admin portal sections" className="flex flex-wrap gap-1.5">
            {[
              { id: "analytics" as const, label: "Platform Analytics" },
              { id: "entrepreneurship" as const, label: "Student Entrepreneurship" },
              { id: "users" as const, label: `Users & Sellers (${users.totalCount})` },
              { id: "listings" as const, label: `Listings (${listings.totalCount})` },
              { id: "reports" as const, label: `Reports (${reports.totalCount})` },
              { id: "reviews" as const, label: `Reviews (${reviews.totalCount})` },
              { id: "catalog" as const, label: "Categories & Spots" },
              { id: "audit" as const, label: `Audit Logs (${auditLogs.totalCount})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => handleTabChange(item.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  tab === item.id
                    ? "bg-[#4E2A84] text-white"
                    : "border border-[#E6E3EE] bg-[#FAF9FC] text-[#4A4656] hover:border-[#4E2A84]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <a
            href={exportHref}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#4E2A84] bg-white px-3 py-1.5 text-xs font-bold text-[#4E2A84] hover:bg-[#F3EEFA]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export Analytics CSV
          </a>
        </div>
      ) : null}

      {feedback ? (
        <div
          role={feedback.type === "err" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            feedback.type === "ok"
              ? "border-[#A7E0D5] bg-[#EDFAF7] text-[#006B6E]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Date filter for analytics tabs */}
      {tab === "analytics" || tab === "entrepreneurship" ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-[#6B6779]">Date Scope (MYT):</span>
          {(
            [
              ["7d", "Last 7d"],
              ["30d", "Last 30d"],
              ["90d", "Last 90d"],
              ["this_month", "This Month"],
              ["all", "All Time"],
            ] as Array<[AnalyticsRangeKey, string]>
          ).map(([k, label]) => (
            <Link
              key={k}
              href={singleSection ? `${effectiveBasePath}?range=${k}` : `/admin?range=${k}&tab=${tab}`}
              className={`rounded-lg px-2.5 py-1 font-bold ${
                range === k
                  ? "bg-[#008285] text-white"
                  : "border border-[#E6E3EE] bg-white text-[#4A4656] hover:border-[#4E2A84]"
              }`}
            >
              {label}
            </Link>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!startDate || !endDate) return;
              pushParams({ range: "custom", start: startDate, end: endDate }, tab);
            }}
            className="flex flex-wrap items-center gap-1.5"
          >
            <input
              type="date"
              aria-label="Custom range start date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-lg border border-[#E2DFEC] bg-white px-2 py-1 text-xs"
            />
            <span className="text-[#8B869B]">to</span>
            <input
              type="date"
              aria-label="Custom range end date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-lg border border-[#E2DFEC] bg-white px-2 py-1 text-xs"
            />
            <button
              type="submit"
              disabled={!startDate || !endDate}
              className="rounded-lg bg-[#4E2A84] px-2.5 py-1 font-bold text-white disabled:opacity-40"
            >
              Apply
            </button>
          </form>
        </div>
      ) : null}

      {/* TAB 1: PLATFORM ANALYTICS */}
      {tab === "analytics" ? (
        <div className="space-y-4">
          {analyticsError ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {analyticsError}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              {
                label: "Registered Members",
                val: `${stats.overview.totalMembers} (${stats.overview.studentsCount} stu / ${stats.overview.staffCount} staff)`,
              },
              { label: "Measured Active Users", val: String(stats.overview.measuredActiveUsers) },
              {
                label: "Active Sellers / Listings",
                val: `${stats.overview.activeSellers} / ${stats.overview.activeListings}`,
              },
              {
                label: "Unified Checkouts / Orders",
                val: `${stats.overview.verifiedCheckouts} / ${stats.overview.verifiedTransactions} (${stats.overview.completedOrders} done)`,
              },
              { label: "Gross Verified Sales", val: formatCurrencySen(stats.overview.grossProductSalesSen) },
              { label: "Net Product Sales", val: formatCurrencySen(stats.overview.netProductSalesSen) },
              { label: "Net Commission (2%)", val: formatCurrencySen(stats.overview.netPlatformCommissionSen) },
              { label: "Average Order Value", val: formatCurrencySen(stats.overview.averageOrderValueSen) },
              { label: "Completed Services", val: String(stats.overview.completedServices) },
              {
                label: "Free Item Posts",
                val: `${stats.noticeboard.total} (${stats.noticeboard.active} active)`,
              },
            ].map((m) => (
              <div key={m.label} className="rounded-2xl border border-[#E6E3EE] bg-white p-3.5">
                <p className="text-[10.5px] font-bold text-[#6B6779]">{m.label}</p>
                <p className="mt-1 text-base font-extrabold text-[#14121A]">{m.val}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-[#E6E3EE] bg-white p-5 lg:col-span-2">
              <div className="mb-3 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
                <h3 className="text-sm font-extrabold text-[#14121A]">
                  Verified Net Product Sales Trend
                </h3>
              </div>
              <TrendLineChart
                points={stats.salesTrend.map((p) => ({ label: p.day, value: p.amountSen }))}
                valueFormatter={(v) => formatCurrencySen(v)}
                emptyLabel="No verified paid product sales in this period."
              />
            </div>

            <div className="rounded-2xl border border-[#E6E3EE] bg-white p-5">
              <h3 className="mb-3 text-sm font-extrabold text-[#14121A]">Listings by Type</h3>
              <SimpleDonutBreakdown
                segments={[
                  { label: "Pre-Loved", value: stats.listingsByType.preLoved, color: "#4E2A84" },
                  { label: "Student Business", value: stats.listingsByType.studentBusiness, color: "#008285" },
                  { label: "Services", value: stats.listingsByType.services, color: "#D97706" },
                  { label: "Free Items", value: stats.listingsByType.freeItems, color: "#15803D" },
                ]}
              />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#E6E3EE] bg-white p-5">
              <h3 className="text-sm font-extrabold text-[#14121A]">
                Sales by Category (Proportional Est.)
              </h3>
              <p className="mb-3 text-[10.5px] text-[#6B6779]">
                Order-level refunds allocated proportionally across items via exact integer-sen distribution.
              </p>
              <HorizontalBarList
                items={stats.categorySales.map((c) => ({
                  id: c.categoryId,
                  label: categoryNameMap.get(c.categoryId) ?? c.categoryId,
                  value: c.amountSen,
                }))}
                valueFormatter={(v) => formatCurrencySen(v)}
                emptyLabel="No paid category sales yet."
              />
            </div>

            <div className="rounded-2xl border border-[#E6E3EE] bg-white p-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-[#14121A]">
                <Shield className="h-4 w-4 text-[#008285]" aria-hidden="true" />
                Engagement &amp; Trust Metrics
              </h3>
              <div className="space-y-2 text-xs text-[#4A4656]">
                <p>
                  Legitimate Listing Views:{" "}
                  <strong className="text-[#14121A]">{stats.engagement.totalViews}</strong> (
                  {stats.engagement.uniqueViewers} unique viewers)
                </p>
                <p>
                  Saved Favourites:{" "}
                  <strong className="text-[#14121A]">{stats.engagement.totalFavourites}</strong>
                </p>
                <p>
                  Reports: <strong className="text-[#14121A]">{stats.trustAndSafety.openReports} open</strong> ·{" "}
                  {stats.trustAndSafety.resolvedReports} resolved
                </p>
                <p>
                  Disputes: <strong className="text-[#14121A]">{stats.trustAndSafety.activeDisputes} active</strong> ·{" "}
                  {stats.trustAndSafety.resolvedDisputes} resolved (rate:{" "}
                  {stats.trustAndSafety.disputeRatePct === null
                    ? "N/A"
                    : `${stats.trustAndSafety.disputeRatePct}%`}
                  )
                </p>
                <p>
                  Restricted / Suspended Accounts:{" "}
                  <strong className="text-[#14121A]">{stats.overview.restrictedCount}</strong> · Hidden
                  Reviews: <strong className="text-[#14121A]">{stats.trustAndSafety.hiddenReviews}</strong>
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 2: STUDENT ENTREPRENEURSHIP */}
      {tab === "entrepreneurship" ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#DDD4EE] bg-[#F7F4FC] p-4 text-xs text-[#4A4656]">
            <p className="flex items-center gap-1.5 font-extrabold text-[#4E2A84]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Student Entrepreneurship &amp; Community Impact (FYP Evaluation Metrics)
            </p>
            <p className="mt-1">
              Distinguishes Student Business entrepreneurs from one-off Pre-Loved sellers, Service Providers, and Community Donors using verified database transactions only.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Published Student Business Sellers", val: String(stats.entrepreneurship.publishedStudentBusinessSellers) },
              { label: "Active Business Sellers (Period)", val: String(stats.entrepreneurship.activeStudentBusinessSellers) },
              {
                label: "First-Time Business Sellers (Qualifying)",
                val: String(stats.entrepreneurship.firstTimeSuccessfulBusinessSellers),
              },
              {
                label: "First-Time Marketplace Sellers (Any)",
                val: String(stats.entrepreneurship.firstTimeSuccessfulSellers),
              },
              { label: "Student Business Net Sales", val: formatCurrencySen(stats.entrepreneurship.studentBusinessSalesSen) },
              {
                label: "Business Seller Earnings (Pre-Exp)",
                val: formatCurrencySen(stats.entrepreneurship.studentBusinessEarningsSen),
              },
              {
                label: "Avg Earnings / Active Business Seller",
                val: formatCurrencySen(stats.entrepreneurship.avgEarningsPerBusinessSellerSen),
              },
              { label: "Active Student Service Providers", val: String(stats.entrepreneurship.activeServiceProviders) },
              {
                label: "Pre-Loved Sellers / Completed Resales",
                val: `${stats.entrepreneurship.preLovedSellersCount} / ${stats.entrepreneurship.preLovedCompletedTransactions}`,
              },
              { label: "Repeat Buyers", val: String(stats.entrepreneurship.repeatBuyers) },
            ].map((m) => (
              <div key={m.label} className="rounded-2xl border border-[#E6E3EE] bg-white p-4">
                <p className="text-[11px] font-bold text-[#6B6779]">{m.label}</p>
                <p className="mt-1 text-lg font-extrabold text-[#4E2A84]">{m.val}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 3: USERS & SELLERS */}
      {tab === "users" ? (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pushParams({ usersQ: userSearch.trim() || null, usersPage: "1" }, "users");
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="search"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search members by name or email..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
            />
            <select
              aria-label="Filter members by status"
              value={users.status}
              onChange={(e) => pushParams({ usersStatus: e.target.value, usersPage: "1" }, "users")}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="closed">Closed</option>
            </select>
            <button
              type="submit"
              className="rounded-xl bg-[#4E2A84] px-3.5 py-2 text-xs font-bold text-white"
            >
              Search
            </button>
          </form>

          {users.error ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {users.error}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                  <tr>
                    <th className="px-4 py-2.5">Member</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Moderation Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFF6]">
                  {users.items.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-[#6B6779]">
                        No members match the current filter.
                      </td>
                    </tr>
                  ) : (
                    users.items.map((u) => {
                      const statusLower = u.status.toLowerCase();
                      const isClosed = statusLower === "closed";
                      return (
                        <tr key={u.id}>
                          <td className="px-4 py-3">
                            <p className="font-bold text-[#14121A]">{u.displayName}</p>
                            <p className="text-[11px] text-[#6B6779]">{u.email}</p>
                          </td>
                          <td className="px-4 py-3 capitalize">
                            {u.role}
                            {u.isAdmin ? (
                              <span className="ml-1.5 rounded-full bg-[#EDE5F6] px-2 py-0.5 text-[10px] font-bold text-[#4E2A84]">
                                Admin
                              </span>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 font-bold capitalize">{u.status}</td>
                          <td className="px-4 py-3">
                            {u.isAdmin ? (
                              <span className="text-[11px] font-semibold text-[#6B6779]">
                                Protected administrator account
                              </span>
                            ) : isClosed ? (
                              <span className="text-[11px] font-semibold text-[#6B6779]">
                                Permanently closed
                              </span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    setConfirmState({
                                      title: `Warn ${u.displayName}`,
                                      description:
                                        "Sends an official moderation warning notification to this member and records an audit entry. Account status remains unchanged.",
                                      confirmLabel: "Send Warning",
                                      tone: "primary",
                                      requireReason: true,
                                      reasonPlaceholder: "Describe the policy reminder or warning...",
                                      onConfirm: (reason) =>
                                        adminModerateUserAction({
                                          userId: u.id,
                                          action: "warn",
                                          reason,
                                        }),
                                    })
                                  }
                                  className="rounded-lg border border-[#E2DFEC] px-2.5 py-1 text-[11px] font-bold hover:border-[#4E2A84]"
                                >
                                  Warn
                                </button>
                                {statusLower !== "suspended" ? (
                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      setConfirmState({
                                        title: `Suspend ${u.displayName}`,
                                        description:
                                          "Suspends this member account, blocks marketplace activity, sends a notification, and logs an administrative audit entry.",
                                        confirmLabel: "Suspend Account",
                                        tone: "danger",
                                        requireReason: true,
                                        reasonPlaceholder: "State the reason for suspending this account...",
                                        onConfirm: (reason) =>
                                          adminModerateUserAction({
                                            userId: u.id,
                                            action: "suspend",
                                            reason,
                                          }),
                                      })
                                    }
                                    className="rounded-lg border border-[#F9C6C2] px-2.5 py-1 text-[11px] font-bold text-[#B42318] hover:bg-[#FEF2F2]"
                                  >
                                    Suspend Account
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      setConfirmState({
                                        title: `Restore ${u.displayName}`,
                                        description:
                                          "Restores this suspended member account back to active status and notifies the member.",
                                        confirmLabel: "Restore Account",
                                        tone: "primary",
                                        requireReason: true,
                                        reasonPlaceholder: "Explain why this account is being restored...",
                                        onConfirm: (reason) =>
                                          adminModerateUserAction({
                                            userId: u.id,
                                            action: "restore",
                                            reason,
                                          }),
                                      })
                                    }
                                    className="rounded-lg border border-[#008285] px-2.5 py-1 text-[11px] font-bold text-[#008285] hover:bg-[#EDFAF7]"
                                  >
                                    Restore Account
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              <AdminPaginationBar
                page={users.page}
                totalPages={users.totalPages}
                totalCount={users.totalCount}
                pageSize={users.pageSize}
                onPageChange={(p) => pushParams({ usersPage: String(p) }, "users")}
              />
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 4: LISTINGS & FREE ITEMS */}
      {tab === "listings" ? (
        <div className="space-y-4">
          {singleSection !== "free-items" ? (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  pushParams({ listingsQ: listingSearch.trim() || null, listingsPage: "1" }, "listings");
                }}
                className="flex flex-wrap items-center gap-2"
              >
            <input
              type="search"
              value={listingSearch}
              onChange={(e) => setListingSearch(e.target.value)}
              placeholder="Search listings by title, seller, or type..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
            />
            <select
              aria-label="Filter listings by status"
              value={listings.status}
              onChange={(e) => pushParams({ listingsStatus: e.target.value, listingsPage: "1" }, "listings")}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </select>
            <button type="submit" className="rounded-xl bg-[#4E2A84] px-3.5 py-2 text-xs font-bold text-white">
              Search
            </button>
          </form>

          {listings.error ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {listings.error}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                  <tr>
                    <th className="px-4 py-2.5">Listing</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">Seller</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFF6]">
                  {listings.items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#6B6779]">
                        No listings match the current filter.
                      </td>
                    </tr>
                  ) : (
                    listings.items.map((l) => {
                      const isHidden = l.status === "hidden";
                      return (
                        <tr key={l.id}>
                          <td className="px-4 py-3 font-bold text-[#14121A]">
                            <Link href={`/listing/${l.id}`} className="hover:text-[#4E2A84] hover:underline">
                              {l.title}
                            </Link>
                          </td>
                          <td className="px-4 py-3 capitalize">{l.kind.replace("_", " ")}</td>
                          <td className="px-4 py-3">{l.sellerName}</td>
                          <td className="px-4 py-3 font-bold capitalize">{l.status}</td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                setConfirmState({
                                  title: `${isHidden ? "Restore" : "Hide"} Listing`,
                                  description: isHidden
                                    ? `Restore "${l.title}" to its previous visibility status and notify the seller.`
                                    : `Hide "${l.title}" from the marketplace and notify the seller. Sellers cannot un-hide admin-moderated listings.`,
                                  confirmLabel: isHidden ? "Restore Listing" : "Hide Listing",
                                  tone: isHidden ? "primary" : "danger",
                                  requireReason: true,
                                  reasonPlaceholder: isHidden
                                    ? "Reason for restoring this listing..."
                                    : "Policy violation or moderation reason...",
                                  onConfirm: (reason) =>
                                    adminModerateListingAction({
                                      listingId: l.id,
                                      hide: !isHidden,
                                      reason,
                                    }),
                                })
                              }
                              className="rounded-lg border border-[#4E2A84] px-2.5 py-1 text-[11px] font-bold text-[#4E2A84] hover:bg-[#F3EEFA]"
                            >
                              {isHidden ? "Restore Listing" : "Hide Listing"}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              <AdminPaginationBar
                page={listings.page}
                totalPages={listings.totalPages}
                totalCount={listings.totalCount}
                pageSize={listings.pageSize}
                onPageChange={(p) => pushParams({ listingsPage: String(p) }, "listings")}
              />
            </div>
          )}
            </>
          ) : null}

          {/* Free Items Moderation */}
          {singleSection !== "listings" ? (
          <div className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                pushParams({ freeQ: freeSearch.trim() || null, freePage: "1" }, "listings");
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="search"
                value={freeSearch}
                onChange={(e) => setFreeSearch(e.target.value)}
                placeholder="Search free items by title, donor, or pickup spot..."
                className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
              />
              <select
                aria-label="Filter free items by status"
                value={freeNotices.status}
                onChange={(e) => pushParams({ freeStatus: e.target.value, freePage: "1" }, "listings")}
                className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="hidden">Hidden</option>
                <option value="closed">Closed</option>
              </select>
              <button type="submit" className="rounded-xl bg-[#008285] px-3.5 py-2 text-xs font-bold text-white">
                Search
              </button>
            </form>

            {freeNotices.error ? (
              <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
                {freeNotices.error}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
                <div className="border-b border-[#ECEAF3] px-4 py-2.5 text-xs font-extrabold text-[#14121A]">
                  Free Items Moderation ({freeNotices.totalCount})
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                    <tr>
                      <th className="px-4 py-2.5">Free Item</th>
                      <th className="px-4 py-2.5">Donor</th>
                      <th className="px-4 py-2.5">Pickup Location</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1EFF6]">
                    {freeNotices.items.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-[#6B6779]">
                          No free items match the current filter.
                        </td>
                      </tr>
                    ) : (
                      freeNotices.items.map((fn) => {
                        const isHidden = fn.status === "hidden";
                        const label = fn.pickupLocation
                          ? getNoticeboardStatus(fn, stats.noticeboard.asOf)
                          : `Legacy · ${fn.status}`;
                        return (
                          <tr key={fn.id}>
                            <td className="px-4 py-3 font-bold text-[#14121A]">{fn.title}</td>
                            <td className="px-4 py-3">{fn.donorName}</td>
                            <td className="px-4 py-3">{fn.pickupLocation || "Legacy campus spot"}</td>
                            <td className="px-4 py-3 font-bold capitalize">{label}</td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() =>
                                  setConfirmState({
                                    title: `${isHidden ? "Restore" : "Hide"} Free Item`,
                                    description: isHidden
                                      ? `Restore "${fn.title}" to its previous status and notify the donor.`
                                      : `Hide "${fn.title}" from the Free Items noticeboard and notify the donor.`,
                                    confirmLabel: isHidden ? "Restore Free Item" : "Hide Free Item",
                                    tone: isHidden ? "primary" : "danger",
                                    requireReason: true,
                                    reasonPlaceholder: "Enter moderation reason...",
                                    onConfirm: (reason) =>
                                      adminModerateFreeNoticeAction({
                                        noticeId: fn.id,
                                        hide: !isHidden,
                                        reason,
                                      }),
                                  })
                                }
                                className="rounded-lg border border-[#008285] px-2.5 py-1 text-[11px] font-bold text-[#008285] hover:bg-[#EDFAF7]"
                              >
                                {isHidden ? "Restore Free Item" : "Hide Free Item"}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                <AdminPaginationBar
                  page={freeNotices.page}
                  totalPages={freeNotices.totalPages}
                  totalCount={freeNotices.totalCount}
                  pageSize={freeNotices.pageSize}
                  onPageChange={(p) => pushParams({ freePage: String(p) }, "listings")}
                />
              </div>
            )}
          </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 5: REPORTS */}
      {tab === "reports" ? (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pushParams({ reportsQ: reportSearch.trim() || null, reportsPage: "1" }, "reports");
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="search"
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
              placeholder="Search report code, reason, or target..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
            />
            <select
              aria-label="Filter reports by status"
              value={reports.status === "submitted" || reports.status === "under_review" ? "open" : reports.status}
              onChange={(e) => pushParams({ reportsStatus: e.target.value, reportsPage: "1" }, "reports")}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses</option>
              <option value="open">Pending Review</option>
              <option value="resolved">Action Taken / Resolved</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <button type="submit" className="rounded-xl bg-[#4E2A84] px-3.5 py-2 text-xs font-bold text-white">
              Search
            </button>
          </form>

          {reports.error ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {reports.error}
            </div>
          ) : reports.items.length === 0 ? (
            <p className="rounded-2xl border border-[#E6E3EE] bg-white p-8 text-center text-xs text-[#6B6779]">
              {reports.totalCount === 0
                ? "No member reports submitted yet."
                : "No reports match the current filter."}
            </p>
          ) : (
            <div className="space-y-4">
              {reports.items.map((r) => {
                const isFinalized = r.status === "resolved" || r.status === "dismissed";
                const isTargeted = Boolean(
                  highlightedReportId &&
                    (r.id.toLowerCase() === highlightedReportId.toLowerCase() ||
                      r.reportCode.toLowerCase() === highlightedReportId.toLowerCase())
                );
                const preview = r.targetPreview ?? {
                  kind: "unavailable" as const,
                  title: r.targetSummary,
                  status: "unavailable",
                  imageUrls: [],
                };

                const targetTypeMeta =
                  r.targetKind === "listing"
                    ? { label: "Listing", Icon: Package, cls: "bg-[#EDE5F6] text-[#4E2A84]" }
                    : r.targetKind === "user"
                      ? { label: "Seller", Icon: User, cls: "bg-[#E4F0FC] text-[#14538A]" }
                      : r.targetKind === "free_notice"
                        ? { label: "Free Item", Icon: Gift, cls: "bg-[#DDF5F2] text-[#008386]" }
                        : r.targetKind === "review"
                          ? { label: "Review", Icon: Star, cls: "bg-[#FEF3E6] text-[#B54708]" }
                          : { label: "Message", Icon: MessageSquare, cls: "bg-[#F0EEF3] text-[#4A4656]" };
                const TargetIcon = targetTypeMeta.Icon;

                const priorityLower = (r.priority || "normal").toLowerCase();
                const severityCls =
                  priorityLower === "urgent" || priorityLower === "critical" || priorityLower === "high"
                    ? "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
                    : priorityLower === "medium"
                      ? "border-[#F6D5B0] bg-[#FEF3E6] text-[#B54708]"
                      : "border-[#E2E0EB] bg-[#F7F7F9] text-[#4A4656]";

                const outcomeLower = (r.outcome ?? "").toLowerCase();
                const statusLower = r.status.toLowerCase();
                const statusMeta =
                  statusLower === "dismissed"
                    ? { label: "Dismissed", cls: "border-[#E2E0EB] bg-[#F0EEF3] text-[#4A4656]" }
                    : statusLower === "resolved"
                      ? outcomeLower === "listing_taken_down"
                        ? { label: "Listing Taken Down", cls: "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]" }
                        : outcomeLower === "free_item_taken_down"
                          ? { label: "Post Taken Down", cls: "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]" }
                          : outcomeLower === "seller_warned"
                            ? { label: "Seller Warned", cls: "border-[#F6D5B0] bg-[#FEF3E6] text-[#B54708]" }
                            : outcomeLower === "seller_suspended"
                              ? { label: "Seller Suspended", cls: "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]" }
                              : outcomeLower === "review_hidden"
                                ? { label: "Review Hidden", cls: "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]" }
                                : { label: "Resolved", cls: "border-[#B8E3E4] bg-[#ECFDF3] text-[#027A48]" }
                      : { label: "Pending Review", cls: "border-[#F6D5B0] bg-[#FEF3E6] text-[#B54708]" };

                const targetStatusLower = preview.status.toLowerCase();
                const targetStatusCls =
                  targetStatusLower === "published" || targetStatusLower === "active" || targetStatusLower === "visible"
                    ? "bg-[#ECFDF3] text-[#027A48]"
                    : targetStatusLower === "hidden" || targetStatusLower === "removed" || targetStatusLower === "banned" || targetStatusLower === "suspended"
                      ? "bg-[#FEF2F2] text-[#B42318]"
                      : "bg-[#F0EEF3] text-[#4A4656]";

                const openDecisionConfirm = (
                  action:
                    | "dismiss"
                    | "take_down_listing"
                    | "take_down_free_item"
                    | "warn_seller"
                    | "suspend_seller"
                    | "hide_review"
                ) => {
                  if (action === "dismiss") {
                    setConfirmState({
                      title: `Dismiss ${r.reportCode}`,
                      description:
                        "Finalizes this report as Dismissed without modifying the reported target. Both the reporter and target owner will be notified.",
                      confirmLabel: "Dismiss Report",
                      tone: "primary",
                      requireReason: true,
                      reasonPlaceholder: "State why no guideline violation was found (min 5 chars)...",
                      onConfirm: async (reason) => {
                        const res = await adminResolveReportAction({
                          reportId: r.id,
                          action: "dismiss",
                          reason,
                          targetId: r.targetId,
                        });
                        if (res.ok) setInspectedReport(null);
                        return res;
                      },
                    });
                    return;
                  }
                  if (action === "take_down_listing") {
                    setConfirmState({
                      title: `Take Down Listing — ${r.reportCode}`,
                      description:
                        "Hides this listing from public discovery, prevents new purchases, finalizes the report, and notifies both the seller (with your decision reason) and reporter.",
                      confirmLabel: "Take Down Listing",
                      tone: "danger",
                      requireReason: true,
                      reasonPlaceholder: "State the policy violation reason shown to the seller (min 5 chars)...",
                      onConfirm: async (reason) => {
                        const res = await adminResolveReportAction({
                          reportId: r.id,
                          action: "take_down_listing",
                          reason,
                          targetId: r.targetId,
                        });
                        if (res.ok) setInspectedReport(null);
                        return res;
                      },
                    });
                    return;
                  }
                  if (action === "take_down_free_item") {
                    setConfirmState({
                      title: `Take Down Post — ${r.reportCode}`,
                      description:
                        "Hides this Free Items post from public view, finalizes the report, and notifies both the donor (with your decision reason) and reporter.",
                      confirmLabel: "Take Down Post",
                      tone: "danger",
                      requireReason: true,
                      reasonPlaceholder: "State the policy violation reason shown to the donor (min 5 chars)...",
                      onConfirm: async (reason) => {
                        const res = await adminResolveReportAction({
                          reportId: r.id,
                          action: "take_down_free_item",
                          reason,
                          targetId: r.targetId,
                        });
                        if (res.ok) setInspectedReport(null);
                        return res;
                      },
                    });
                    return;
                  }
                  if (action === "warn_seller") {
                    setConfirmState({
                      title: `Warn Seller — ${r.reportCode}`,
                      description:
                        "Issues an official warning to this seller while keeping their account active, finalizes the report, and notifies both parties.",
                      confirmLabel: "Warn Seller",
                      tone: "primary",
                      requireReason: true,
                      reasonPlaceholder: "Enter official warning reason (min 5 chars)...",
                      onConfirm: async (reason) => {
                        const res = await adminResolveReportAction({
                          reportId: r.id,
                          action: "warn_seller",
                          reason,
                          targetId: r.targetId,
                        });
                        if (res.ok) setInspectedReport(null);
                        return res;
                      },
                    });
                    return;
                  }
                  if (action === "suspend_seller") {
                    setConfirmState({
                      title: `Suspend Seller — ${r.reportCode}`,
                      description:
                        "Suspends this seller account, finalizes the report, and notifies both the seller and reporter. Existing orders and financial records are preserved.",
                      confirmLabel: "Suspend Seller",
                      tone: "danger",
                      requireReason: true,
                      reasonPlaceholder: "Enter account suspension reason (min 5 chars)...",
                      onConfirm: async (reason) => {
                        const res = await adminResolveReportAction({
                          reportId: r.id,
                          action: "suspend_seller",
                          reason,
                          targetId: r.targetId,
                        });
                        if (res.ok) setInspectedReport(null);
                        return res;
                      },
                    });
                    return;
                  }
                  setConfirmState({
                    title: `Hide Review — ${r.reportCode}`,
                    description:
                      "Hides the reported review from public view and finalizes the report.",
                    confirmLabel: "Hide Review",
                    tone: "danger",
                    requireReason: true,
                    reasonPlaceholder: "Enter moderation reason (min 5 chars)...",
                    onConfirm: async (reason) => {
                      const res = await adminResolveReportAction({
                        reportId: r.id,
                        action: "hide_review",
                        reason,
                        targetId: r.targetId,
                      });
                      if (res.ok) setInspectedReport(null);
                      return res;
                    },
                  });
                };

                return (
                  <article
                    key={r.id}
                    id={`report-${r.id}`}
                    data-report-target={isTargeted ? "true" : undefined}
                    className={`rounded-2xl border bg-white p-5 shadow-[0_1px_4px_rgba(20,18,26,0.03)] transition-colors ${
                      isTargeted
                        ? "border-[#4E2A84] ring-2 ring-[#4E2A84]/25"
                        : "border-[#E2E0EB]"
                    }`}
                  >
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_272px] lg:items-start">
                      {/* Left: Report Information & Direct Final Decisions */}
                      <div className="flex min-w-0 flex-col">
                        {/* Top metadata row: ID + Target Type | Severity + Status */}
                        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#ECEAF3] pb-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-[#F5F2FB] px-2 py-0.5 font-mono text-[11.5px] font-bold tracking-tight text-[#4E2A84]">
                              {r.reportCode}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${targetTypeMeta.cls}`}
                            >
                              <TargetIcon className="h-3 w-3" aria-hidden="true" />
                              <span>{targetTypeMeta.label}</span>
                            </span>
                            <span className="text-[11px] text-[#6B6779]">
                              {formatMytDateTime(r.createdAt)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide ${severityCls}`}
                            >
                              {priorityLower}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.cls}`}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                        </div>

                        {/* Prominent Target Heading + Reason + Reporter (admin-only) */}
                        <div className="mt-3 space-y-1">
                          <h3 className="text-[16px] font-bold leading-snug text-[#14121A]">
                            {preview.title}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4A4656]">
                            <span>
                              Reason: <strong className="font-semibold text-[#14121A]">{r.reason}</strong>
                            </span>
                            {r.reporterName ? (
                              <span className="text-[#6B6779]">
                                Reporter:{" "}
                                <strong className="font-medium text-[#4A4656]">
                                  {r.reporterName}
                                </strong>
                                {r.reporterEmail ? ` (${r.reporterEmail})` : ""}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* Report Description */}
                        <div className="mt-3 rounded-xl border border-[#ECEAF3] bg-[#FAF9FC] p-3.5">
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6B6779]">
                            Report Description
                          </p>
                          <p className="mt-1 text-[13px] leading-relaxed text-[#2D2A37]">
                            {r.explanation}
                          </p>
                        </div>

                        {/* Finalized Member-Facing Decision Reason & Private Admin Notes (separated) */}
                        {r.decisionReason || r.adminNotes || r.resolvedAt ? (
                          <div className="mt-3 space-y-2">
                            {r.decisionReason ? (
                              <div className="rounded-xl border border-[#ECEAF3] border-l-[3px] border-l-[#4E2A84]/55 bg-[#F7F7F9]/80 px-3.5 py-2.5 text-xs text-[#4A4656]">
                                <p>
                                  <span className="font-semibold text-[#14121A]">
                                    Decision Reason (Member-Facing):{" "}
                                  </span>
                                  <span>{r.decisionReason}</span>
                                </p>
                                {r.resolvedAt || r.resolvedByName ? (
                                  <p className="mt-1 text-[11px] text-[#6B6779]">
                                    {r.resolvedAt
                                      ? `Decided ${formatMytDateTime(r.resolvedAt)}`
                                      : "Decision recorded"}
                                    {r.resolvedByName ? ` · by ${r.resolvedByName}` : ""}
                                  </p>
                                ) : null}
                              </div>
                            ) : null}

                            {r.adminNotes ? (
                              <div className="rounded-xl border border-[#ECEAF3] bg-[#FAF9FC] px-3.5 py-2 text-[11.5px] text-[#6B6779]">
                                <p>
                                  <span className="font-semibold text-[#4A4656]">
                                    Internal Admin Notes (Private):{" "}
                                  </span>
                                  <span>{r.adminNotes}</span>
                                </p>
                                {!r.decisionReason && (r.resolvedAt || r.resolvedByName) ? (
                                  <p className="mt-1 text-[11px] text-[#6B6779]">
                                    {r.resolvedAt
                                      ? `Decided ${formatMytDateTime(r.resolvedAt)}`
                                      : "Decision recorded"}
                                    {r.resolvedByName ? ` · by ${r.resolvedByName}` : ""}
                                  </p>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {/* Target-Specific Direct Final Decisions (Pending only) */}
                        {!isFinalized ? (
                          <div className="mt-4 flex flex-wrap items-center gap-2 pt-0.5">
                            {r.targetKind === "listing" ? (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => openDecisionConfirm("take_down_listing")}
                                className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl bg-[#B42318] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#912018] disabled:opacity-50"
                              >
                                Take Down Listing
                              </button>
                            ) : r.targetKind === "free_notice" ? (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => openDecisionConfirm("take_down_free_item")}
                                className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl bg-[#B42318] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#912018] disabled:opacity-50"
                              >
                                Take Down Post
                              </button>
                            ) : r.targetKind === "user" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() => openDecisionConfirm("warn_seller")}
                                  className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl border border-[#F6D5B0] bg-[#FEF3E6] px-3.5 py-1.5 text-xs font-semibold text-[#B54708] transition-colors hover:border-[#B54708] disabled:opacity-50"
                                >
                                  Warn Seller
                                </button>
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() => openDecisionConfirm("suspend_seller")}
                                  className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl bg-[#B42318] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#912018] disabled:opacity-50"
                                >
                                  Suspend Seller
                                </button>
                              </>
                            ) : r.targetKind === "review" ? (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => openDecisionConfirm("hide_review")}
                                className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl bg-[#B42318] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#912018] disabled:opacity-50"
                              >
                                Hide Review
                              </button>
                            ) : null}

                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => openDecisionConfirm("dismiss")}
                              className="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#4A4656] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:opacity-50"
                            >
                              Dismiss Report
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Right: Compact Target Summary Card + Quick Inspect Drawer Trigger */}
                      <aside
                        aria-label={`Target preview for ${r.reportCode}`}
                        className="rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-3.5"
                      >
                        <div className="flex items-start gap-3">
                          {preview.kind === "user" ? (
                            <MemberAvatar
                              name={preview.title}
                              src={preview.imageUrl ?? null}
                              className="size-12 text-sm"
                            />
                          ) : (
                            <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[#E2E0EB] bg-white">
                              <ListingImage
                                src={preview.imageUrl ?? null}
                                alt={preview.title}
                                fit="cover"
                                fallback={
                                  <span className="grid size-full place-items-center text-[#8E899E]">
                                    <TargetIcon className="h-5 w-5" aria-hidden="true" />
                                  </span>
                                }
                              />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 text-[13px] font-bold leading-snug text-[#14121A]">
                              {preview.title}
                            </p>
                            {preview.shortRef ? (
                              <p className="mt-0.5 font-mono text-[11px] text-[#6B6779]">
                                {preview.shortRef}
                              </p>
                            ) : preview.storefrontName ? (
                              <p className="mt-0.5 truncate text-[11.5px] font-medium text-[#4E2A84]">
                                {preview.storefrontName}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        {/* Compact key metadata */}
                        <dl className="mt-3 space-y-1.5 border-t border-[#ECEAF3] pt-2.5 text-[11.5px]">
                          {preview.kind === "listing" ? (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-[#6B6779]">Seller</dt>
                                <dd className="truncate font-semibold text-[#14121A]">{preview.subtitle || "—"}</dd>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-[#6B6779]">Type</dt>
                                <dd className="font-medium text-[#4A4656]">{preview.listingType || "Listing"}</dd>
                              </div>
                              {preview.category ? (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-[#6B6779]">Category</dt>
                                  <dd className="truncate font-medium text-[#4A4656]">{preview.category}</dd>
                                </div>
                              ) : null}
                              {typeof preview.priceSen === "number" ? (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-[#6B6779]">Price</dt>
                                  <dd className="tabular-price font-bold text-[#14121A]">
                                    {formatCurrencySen(preview.priceSen)}
                                  </dd>
                                </div>
                              ) : null}
                            </>
                          ) : preview.kind === "free_notice" ? (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-[#6B6779]">Donor</dt>
                                <dd className="truncate font-semibold text-[#14121A]">{preview.subtitle || "—"}</dd>
                              </div>
                              {preview.meta ? (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-[#6B6779]">Pickup</dt>
                                  <dd className="truncate font-medium text-[#4A4656]">{preview.meta}</dd>
                                </div>
                              ) : null}
                            </>
                          ) : preview.kind === "user" ? (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-[#6B6779]">Role</dt>
                                <dd className="font-semibold text-[#14121A]">{preview.subtitle || "UMS Member"}</dd>
                              </div>
                              {preview.meta ? (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-[#6B6779]">Faculty</dt>
                                  <dd className="truncate font-medium text-[#4A4656]">{preview.meta}</dd>
                                </div>
                              ) : null}
                            </>
                          ) : preview.kind === "review" ? (
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-[#6B6779]">Rating</dt>
                              <dd className="font-bold text-[#B54708]">{preview.rating ?? 0}/5</dd>
                            </div>
                          ) : null}

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-[#6B6779]">Status</dt>
                            <dd>
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold capitalize ${targetStatusCls}`}
                              >
                                {preview.status.replace(/_/g, " ")}
                              </span>
                            </dd>
                          </div>
                        </dl>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveInspectPhotoIdx(0);
                            setInspectedReport(r);
                          }}
                          className="mt-3 inline-flex min-h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#DFDCE8] bg-white px-3 py-1.5 text-xs font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{r.targetKind === "user" ? "Inspect Seller" : "Inspect Target"}</span>
                        </button>
                      </aside>
                    </div>
                  </article>
                );
              })}

              {/* Right-Side Quick Inspect Slide-Over Drawer (matches AdminListingsClient) */}
              {inspectedReport ? (() => {
                const p = inspectedReport.targetPreview ?? {
                  kind: "unavailable" as const,
                  title: inspectedReport.targetSummary,
                  status: "unavailable",
                  imageUrls: [],
                };
                const photos = p.imageUrls ?? (p.imageUrl ? [p.imageUrl] : []);
                const pStatusLower = p.status.toLowerCase();
                const pStatusCls =
                  pStatusLower === "published" || pStatusLower === "active" || pStatusLower === "visible"
                    ? "bg-[#ECFDF3] text-[#027A48]"
                    : pStatusLower === "hidden" || pStatusLower === "removed" || pStatusLower === "banned" || pStatusLower === "suspended"
                      ? "bg-[#FEF2F2] text-[#B42318]"
                      : "bg-[#F0EEF3] text-[#4A4656]";
                const drawerFinalized =
                  inspectedReport.status === "resolved" || inspectedReport.status === "dismissed";

                return (
                  <div
                    className="fixed inset-0 z-40 flex justify-end"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`Quick inspect ${p.title}`}
                  >
                    <button
                      type="button"
                      aria-label="Close quick inspect drawer"
                      onClick={() => setInspectedReport(null)}
                      className="fixed inset-0 bg-[#14121A]/35 backdrop-blur-[1px]"
                    />

                    <aside className="relative z-10 flex h-full w-full max-w-[420px] flex-col border-l border-[#E2E0EB] bg-white shadow-[0_0_40px_rgba(20,18,26,0.16)]">
                      {/* Drawer Header */}
                      <div className="flex items-start justify-between gap-3 border-b border-[#F0EEF3] px-5 py-4">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B6779]">
                            Quick Inspect
                          </p>
                          <h2 className="mt-0.5 truncate text-[16px] font-bold text-[#14121A]">
                            {p.title}
                          </h2>
                          <p className="font-mono text-[11.5px] text-[#6B6779]">
                            {p.shortRef || inspectedReport.reportCode}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectedReport(null)}
                          aria-label="Close drawer"
                          className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#6B6779] hover:bg-[#F5F4F8] hover:text-[#14121A]"
                        >
                          <X className="h-4.5 w-4.5" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Drawer Body */}
                      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
                        {/* Photo / Avatar Visual */}
                        {p.kind === "user" ? (
                          <div className="flex items-center gap-4 rounded-2xl border border-[#ECEAF3] bg-[#FAF9FC] p-4">
                            <MemberAvatar
                              name={p.title}
                              src={p.imageUrl ?? null}
                              className="size-16 text-xl"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-[#14121A]">{p.title}</p>
                              {p.storefrontName ? (
                                <p className="mt-0.5 truncate text-xs font-semibold text-[#4E2A84]">
                                  Storefront: {p.storefrontName}
                                </p>
                              ) : null}
                              <p className="mt-0.5 text-xs text-[#6B6779]">{p.subtitle || "UMS Member"}</p>
                            </div>
                          </div>
                        ) : photos.length > 0 ? (
                          <div className="space-y-2.5">
                            <div className="overflow-hidden rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC]">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={photos[activeInspectPhotoIdx] ?? photos[0]}
                                alt={p.title}
                                className="h-56 w-full bg-[#FAF9FC] object-contain"
                              />
                            </div>
                            {photos.length > 1 ? (
                              <div className="flex flex-wrap gap-2">
                                {photos.map((url, idx) => (
                                  <button
                                    key={url}
                                    type="button"
                                    onClick={() => setActiveInspectPhotoIdx(idx)}
                                    aria-label={`View photo ${idx + 1}`}
                                    className={`h-12 w-12 cursor-pointer overflow-hidden rounded-xl border-2 transition-colors ${
                                      idx === activeInspectPhotoIdx
                                        ? "border-[#4E2A84]"
                                        : "border-transparent opacity-75 hover:opacity-100"
                                    }`}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={url} alt="" className="h-full w-full object-cover" />
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="flex h-36 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] text-xs font-medium text-[#6B6779]">
                            <Package className="h-6 w-6 text-[#8B869B]" aria-hidden="true" />
                            <span>No photos available for this target</span>
                          </div>
                        )}

                        {/* Metadata Grid (2-col, matching AdminListingsClient) */}
                        <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-[#ECEAF3] bg-[#FAF9FC] p-3.5 text-[12.5px]">
                          {p.kind === "listing" ? (
                            <>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Price</dt>
                                <dd className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                                  {typeof p.priceSen === "number" ? formatCurrencySen(p.priceSen) : "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Seller</dt>
                                <dd className="mt-0.5 truncate font-semibold text-[#14121A]">
                                  {p.subtitle || "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Category</dt>
                                <dd className="mt-0.5 truncate font-semibold text-[#14121A]">
                                  {p.category || "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Stock</dt>
                                <dd className="mt-0.5 font-semibold text-[#14121A]">
                                  {typeof p.stock === "number" ? `${p.stock} available` : "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Status</dt>
                                <dd className="mt-1">
                                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${pStatusCls}`}>
                                    {p.status.replace(/_/g, " ")}
                                  </span>
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Last Updated</dt>
                                <dd className="mt-0.5 text-[11.5px] font-medium text-[#4A4656]">
                                  {p.updatedAt ? formatMytDateTime(p.updatedAt) : "—"}
                                </dd>
                              </div>
                            </>
                          ) : p.kind === "free_notice" ? (
                            <>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Donor</dt>
                                <dd className="mt-0.5 truncate font-semibold text-[#14121A]">
                                  {p.subtitle || "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Collection Location</dt>
                                <dd className="mt-0.5 truncate font-semibold text-[#14121A]">
                                  {p.meta || "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Status</dt>
                                <dd className="mt-1">
                                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${pStatusCls}`}>
                                    {p.status.replace(/_/g, " ")}
                                  </span>
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Last Updated</dt>
                                <dd className="mt-0.5 text-[11.5px] font-medium text-[#4A4656]">
                                  {p.updatedAt ? formatMytDateTime(p.updatedAt) : "—"}
                                </dd>
                              </div>
                            </>
                          ) : p.kind === "user" ? (
                            <>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">University Role</dt>
                                <dd className="mt-0.5 font-semibold text-[#14121A]">
                                  {p.subtitle || "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] font-medium text-[#6B6779]">Account Status</dt>
                                <dd className="mt-1">
                                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${pStatusCls}`}>
                                    {p.status.replace(/_/g, " ")}
                                  </span>
                                </dd>
                              </div>
                              <div className="col-span-2">
                                <dt className="text-[11px] font-medium text-[#6B6779]">Faculty</dt>
                                <dd className="mt-0.5 font-semibold text-[#14121A]">
                                  {p.meta || "Not specified"}
                                </dd>
                              </div>
                            </>
                          ) : (
                            <div className="col-span-2">
                              <dt className="text-[11px] font-medium text-[#6B6779]">Status</dt>
                              <dd className="mt-1">
                                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${pStatusCls}`}>
                                  {p.status.replace(/_/g, " ")}
                                </span>
                              </dd>
                            </div>
                          )}
                        </dl>

                        {/* Description */}
                        {p.description ? (
                          <div>
                            <p className="text-xs font-semibold text-[#4A4656]">Description</p>
                            <div className="mt-1.5 rounded-xl border border-[#ECEAF3] bg-white p-3 text-[13px] leading-relaxed text-[#2D2A37]">
                              {p.description}
                            </div>
                          </div>
                        ) : null}

                        {/* Public Page Link */}
                        {inspectedReport.targetHref ? (
                          <Link
                            href={inspectedReport.targetHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4E2A84] hover:underline"
                          >
                            <span>
                              {p.kind === "listing"
                                ? "Open Public Listing Page"
                                : p.kind === "user"
                                  ? "Open Public Storefront"
                                  : p.kind === "free_notice"
                                    ? "Open Free Items Board"
                                    : "Open Target Page"}
                            </span>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        ) : null}
                      </div>

                      {/* Drawer Footer: Direct Action Shortcut */}
                      {!drawerFinalized ? (
                        <div className="border-t border-[#F0EEF3] px-5 py-3.5">
                          {inspectedReport.targetKind === "listing" ? (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                setConfirmState({
                                  title: `Take Down Listing — ${inspectedReport.reportCode}`,
                                  description:
                                    "Hides this listing from public discovery, prevents new purchases, finalizes the report, and notifies both the seller and reporter.",
                                  confirmLabel: "Take Down Listing",
                                  tone: "danger",
                                  requireReason: true,
                                  reasonPlaceholder: "State the policy violation reason (min 5 chars)...",
                                  onConfirm: async (reason) => {
                                    const res = await adminResolveReportAction({
                                      reportId: inspectedReport.id,
                                      action: "take_down_listing",
                                      reason,
                                      targetId: inspectedReport.targetId,
                                    });
                                    if (res.ok) setInspectedReport(null);
                                    return res;
                                  },
                                })
                              }
                              className="inline-flex min-h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-[#B42318] bg-white px-4 text-xs font-bold text-[#B42318] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50"
                            >
                              Take Down Listing
                            </button>
                          ) : inspectedReport.targetKind === "free_notice" ? (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                setConfirmState({
                                  title: `Take Down Post — ${inspectedReport.reportCode}`,
                                  description:
                                    "Hides this Free Items post from public view, finalizes the report, and notifies both the donor and reporter.",
                                  confirmLabel: "Take Down Post",
                                  tone: "danger",
                                  requireReason: true,
                                  reasonPlaceholder: "State the policy violation reason (min 5 chars)...",
                                  onConfirm: async (reason) => {
                                    const res = await adminResolveReportAction({
                                      reportId: inspectedReport.id,
                                      action: "take_down_free_item",
                                      reason,
                                      targetId: inspectedReport.targetId,
                                    });
                                    if (res.ok) setInspectedReport(null);
                                    return res;
                                  },
                                })
                              }
                              className="inline-flex min-h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-[#B42318] bg-white px-4 text-xs font-bold text-[#B42318] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50"
                            >
                              Take Down Post
                            </button>
                          ) : inspectedReport.targetKind === "user" ? (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() =>
                                  setConfirmState({
                                    title: `Warn Seller — ${inspectedReport.reportCode}`,
                                    description:
                                      "Issues an official warning to this seller, finalizes the report, and notifies both parties.",
                                    confirmLabel: "Warn Seller",
                                    tone: "primary",
                                    requireReason: true,
                                    reasonPlaceholder: "Enter warning reason (min 5 chars)...",
                                    onConfirm: async (reason) => {
                                      const res = await adminResolveReportAction({
                                        reportId: inspectedReport.id,
                                        action: "warn_seller",
                                        reason,
                                        targetId: inspectedReport.targetId,
                                      });
                                      if (res.ok) setInspectedReport(null);
                                      return res;
                                    },
                                  })
                                }
                                className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl border border-[#F6D5B0] bg-[#FEF3E6] px-3 text-xs font-bold text-[#B54708] transition-colors hover:border-[#B54708] disabled:opacity-50"
                              >
                                Warn Seller
                              </button>
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() =>
                                  setConfirmState({
                                    title: `Suspend Seller — ${inspectedReport.reportCode}`,
                                    description:
                                      "Suspends this seller account, finalizes the report, and notifies both parties.",
                                    confirmLabel: "Suspend Seller",
                                    tone: "danger",
                                    requireReason: true,
                                    reasonPlaceholder: "Enter suspension reason (min 5 chars)...",
                                    onConfirm: async (reason) => {
                                      const res = await adminResolveReportAction({
                                        reportId: inspectedReport.id,
                                        action: "suspend_seller",
                                        reason,
                                        targetId: inspectedReport.targetId,
                                      });
                                      if (res.ok) setInspectedReport(null);
                                      return res;
                                    },
                                  })
                                }
                                className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl border border-[#B42318] bg-white px-3 text-xs font-bold text-[#B42318] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50"
                              >
                                Suspend Seller
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </aside>
                  </div>
                );
              })() : null}
              <div className="overflow-hidden rounded-2xl border border-[#E6E3EE] bg-white">
                <AdminPaginationBar
                  page={reports.page}
                  totalPages={reports.totalPages}
                  totalCount={reports.totalCount}
                  pageSize={reports.pageSize}
                  onPageChange={(p) => pushParams({ reportsPage: String(p) }, "reports")}
                />
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 6: REVIEWS */}
      {tab === "reviews" ? (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pushParams({ reviewsQ: reviewSearch.trim() || null, reviewsPage: "1" }, "reviews");
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="search"
              value={reviewSearch}
              onChange={(e) => setReviewSearch(e.target.value)}
              placeholder="Search review text, listing, or seller..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
            />
            <select
              aria-label="Filter reviews by visibility"
              value={reviews.status}
              onChange={(e) => pushParams({ reviewsStatus: e.target.value, reviewsPage: "1" }, "reviews")}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All reviews</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
            </select>
            <button type="submit" className="rounded-xl bg-[#4E2A84] px-3.5 py-2 text-xs font-bold text-white">
              Search
            </button>
          </form>

          {reviews.error ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {reviews.error}
            </div>
          ) : reviews.items.length === 0 ? (
            <p className="rounded-2xl border border-[#E6E3EE] bg-white p-8 text-center text-xs text-[#6B6779]">
              No reviews match the current filter.
            </p>
          ) : (
            <div className="space-y-3">
              {reviews.items.map((rv) => (
                <div
                  key={rv.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-[#E6E3EE] bg-white p-4 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-bold text-[#14121A]">
                        {"★".repeat(rv.rating)} ({rv.rating}/5) · {rv.hidden ? "Hidden" : "Published"}
                      </p>
                      {rv.isAnonymous ? (
                        <span className="rounded-full bg-[#F3EEFA] px-2 py-0.5 text-[10px] font-bold text-[#4E2A84]">
                          Anonymous
                        </span>
                      ) : null}
                      {rv.editedAt ? (
                        <span className="rounded-full bg-[#F5F4F8] px-2 py-0.5 text-[10px] font-semibold text-[#6B6779]">
                          Edited
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] text-[#6B6779]">
                      Listing:{" "}
                      {rv.listingHref ? (
                        <Link href={rv.listingHref} className="font-semibold text-[#4E2A84] hover:underline">
                          {rv.listingTitle}
                        </Link>
                      ) : (
                        <span className="font-semibold text-[#14121A]">{rv.listingTitle}</span>
                      )}{" "}
                      · Seller: <strong className="text-[#14121A]">{rv.sellerName}</strong> · Reviewer:{" "}
                      <strong className="text-[#14121A]">{rv.reviewerLabel}</strong>
                    </p>
                    <p className="mt-1.5 text-[#4A4656]">{rv.comment}</p>
                    {rv.sellerResponse ? (
                      <p className="mt-1.5 rounded-lg bg-[#FAF9FC] px-2.5 py-1.5 text-[11px] text-[#4A4656]">
                        <strong className="text-[#14121A]">Seller Reply:</strong> {rv.sellerResponse}
                      </p>
                    ) : null}
                    {rv.moderationReason ? (
                      <p className="mt-1.5 rounded-lg bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#B42318]">
                        <strong>Moderation Reason:</strong> {rv.moderationReason}
                      </p>
                    ) : null}
                    {rv.media && rv.media.length > 0 ? (
                      <ReviewGallery media={rv.media} compact eager />
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      setConfirmState({
                        title: `${rv.hidden ? "Restore" : "Hide"} Review`,
                        description: rv.hidden
                          ? "Restores this review to public visibility and notifies the reviewer."
                          : "Hides this review from public ratings and notifies the reviewer.",
                        confirmLabel: rv.hidden ? "Restore Review" : "Hide Review",
                        tone: rv.hidden ? "primary" : "danger",
                        requireReason: true,
                        reasonPlaceholder: "Enter moderation reason...",
                        onConfirm: (reason) =>
                          adminModerateReviewAction({
                            reviewId: rv.id,
                            hide: !rv.hidden,
                            reason,
                          }),
                      })
                    }
                    className="rounded-lg border border-[#4E2A84] px-3 py-1.5 text-[11px] font-bold text-[#4E2A84] hover:bg-[#F3EEFA]"
                  >
                    {rv.hidden ? "Restore Review" : "Hide Review"}
                  </button>
                </div>
              ))}
              <div className="overflow-hidden rounded-2xl border border-[#E6E3EE] bg-white">
                <AdminPaginationBar
                  page={reviews.page}
                  totalPages={reviews.totalPages}
                  totalCount={reviews.totalCount}
                  pageSize={reviews.pageSize}
                  onPageChange={(p) => pushParams({ reviewsPage: String(p) }, "reviews")}
                />
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 7: CATEGORIES & COLLECTION AREAS */}
      {tab === "catalog" ? (
        catalog.error ? (
          <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
            {catalog.error}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {(
              [
                ["Categories", "categories" as const, catalog.categories],
                ["Collection Areas", "collection_areas" as const, catalog.collectionAreas],
              ] as const
            ).map(([title, table, rows]) => {
              const isCat = table === "categories";
              const draftName = isCat ? newCategoryName : newAreaName;
              const setDraftName = isCat ? setNewCategoryName : setNewAreaName;
              return (
                <div key={table} className="rounded-2xl border border-[#E6E3EE] bg-white p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-[#14121A]">{title}</h3>
                    <span className="text-[11px] font-semibold text-[#6B6779]">
                      {rows.length} item{rows.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  {/* Create form */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (busy || !draftName.trim()) return;
                      setBusy(`create-${table}`);
                      setFeedback(null);
                      try {
                        const res = await adminCreateCatalogItemAction({
                          table,
                          name: draftName,
                          kind: isCat ? newCategoryKind : undefined,
                        });
                        setFeedback({ type: res.ok ? "ok" : "err", text: res.message });
                        if (res.ok) {
                          setDraftName("");
                          router.refresh();
                        }
                      } finally {
                        setBusy(null);
                      }
                    }}
                    className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#ECEAF3] bg-[#FAF9FC] p-2.5"
                  >
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder={isCat ? "New category name..." : "New collection area..."}
                      aria-label={isCat ? "New category name" : "New collection area name"}
                      maxLength={60}
                      className="min-w-0 flex-1 rounded-lg border border-[#E2DFEC] bg-white px-2.5 py-1.5 text-xs text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
                    />
                    {isCat ? (
                      <select
                        aria-label="New category type"
                        value={newCategoryKind}
                        onChange={(e) =>
                          setNewCategoryKind(e.target.value === "service" ? "service" : "product")
                        }
                        className="rounded-lg border border-[#E2DFEC] bg-white px-2 py-1.5 text-xs font-semibold text-[#14121A]"
                      >
                        <option value="product">Product</option>
                        <option value="service">Service</option>
                      </select>
                    ) : null}
                    <button
                      type="submit"
                      disabled={busy !== null || draftName.trim().length < 2}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#4E2A84] px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#381C63] disabled:opacity-45"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add
                    </button>
                  </form>

                  {/* Read / Update / Toggle / Delete list */}
                  <ul className="divide-y divide-[#F1EFF6] text-xs">
                    {rows.map((item) => {
                      const isEditing =
                        editingCatalog?.table === table && editingCatalog.id === item.id;
                      const itemKind =
                        "kind" in item && item.kind === "service" ? "service" : "product";
                      return (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                        >
                          {isEditing ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (busy || !editingCatalog) return;
                                setBusy(`update-${table}-${item.id}`);
                                setFeedback(null);
                                try {
                                  const res = await adminUpdateCatalogItemAction({
                                    table,
                                    id: item.id,
                                    name: editingCatalog.name,
                                    kind: isCat ? editingCatalog.kind : undefined,
                                  });
                                  setFeedback({
                                    type: res.ok ? "ok" : "err",
                                    text: res.message,
                                  });
                                  if (res.ok) {
                                    setEditingCatalog(null);
                                    router.refresh();
                                  }
                                } finally {
                                  setBusy(null);
                                }
                              }}
                              className="flex w-full flex-wrap items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={editingCatalog.name}
                                onChange={(e) =>
                                  setEditingCatalog((prev) =>
                                    prev ? { ...prev, name: e.target.value } : null
                                  )
                                }
                                aria-label={`Edit ${item.name}`}
                                maxLength={60}
                                className="min-w-0 flex-1 rounded-lg border border-[#4E2A84] bg-white px-2.5 py-1 text-xs font-semibold text-[#14121A] focus:outline-none"
                              />
                              {isCat ? (
                                <select
                                  aria-label={`Edit ${item.name} type`}
                                  value={editingCatalog.kind ?? "product"}
                                  onChange={(e) =>
                                    setEditingCatalog((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            kind:
                                              e.target.value === "service" ? "service" : "product",
                                          }
                                        : null
                                    )
                                  }
                                  className="rounded-lg border border-[#E2DFEC] bg-white px-2 py-1 text-xs font-semibold text-[#14121A]"
                                >
                                  <option value="product">Product</option>
                                  <option value="service">Service</option>
                                </select>
                              ) : null}
                              <button
                                type="submit"
                                disabled={busy !== null || editingCatalog.name.trim().length < 2}
                                aria-label="Save changes"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#008285] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#006B6E] disabled:opacity-45"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatalog(null)}
                                aria-label="Cancel edit"
                                className="inline-flex items-center rounded-lg border border-[#E2DFEC] px-2 py-1 text-[11px] font-semibold text-[#6B6779] hover:bg-[#F5F4F8]"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </form>
                          ) : (
                            <>
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="truncate font-semibold text-[#14121A]">
                                  {item.name}
                                </span>
                                {isCat ? (
                                  <span
                                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                                      itemKind === "service"
                                        ? "bg-[#E4F0FC] text-[#1D70B8]"
                                        : "bg-[#F3EEFA] text-[#4E2A84]"
                                    }`}
                                  >
                                    {itemKind}
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    setConfirmState({
                                      title: `${item.active ? "Deactivate" : "Activate"} ${item.name}`,
                                      description: `Changes catalog visibility for "${item.name}" (${title}) and writes an audit log entry.`,
                                      confirmLabel: item.active ? "Deactivate" : "Activate",
                                      tone: item.active ? "danger" : "primary",
                                      requireReason: true,
                                      reasonPlaceholder:
                                        "State reason for changing catalog availability...",
                                      onConfirm: (reason) =>
                                        adminToggleSpotOrCategoryAction({
                                          table,
                                          id: item.id,
                                          active: !item.active,
                                          reason,
                                          label: item.name,
                                        }),
                                    })
                                  }
                                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                                    item.active
                                      ? "bg-[#EDFAF7] text-[#006B6E]"
                                      : "bg-[#F5F4F8] text-[#6B6779]"
                                  }`}
                                >
                                  {item.active ? "Active" : "Inactive"}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    setEditingCatalog({
                                      table,
                                      id: item.id,
                                      name: item.name,
                                      kind: isCat ? itemKind : undefined,
                                    })
                                  }
                                  aria-label={`Edit ${item.name}`}
                                  title="Edit"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#E6E3EE] text-[#4A4656] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    setConfirmState({
                                      title: `Delete ${item.name}`,
                                      description: `Permanently deletes "${item.name}" from ${title}. Deletion is automatically blocked if any listings still reference it.`,
                                      confirmLabel: "Delete",
                                      tone: "danger",
                                      requireReason: true,
                                      reasonPlaceholder:
                                        "State reason for deleting this catalog item...",
                                      onConfirm: (reason) =>
                                        adminDeleteCatalogItemAction({
                                          table,
                                          id: item.id,
                                          label: item.name,
                                          reason,
                                        }),
                                    })
                                  }
                                  aria-label={`Delete ${item.name}`}
                                  title="Delete"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#F5D0CE] text-[#B42318] transition-colors hover:bg-[#FEF2F2]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {/* TAB 8: AUDIT LOGS */}
      {tab === "audit" ? (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pushParams({ auditQ: auditSearch.trim() || null, auditPage: "1" }, "audit");
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search audit action, target, or reason..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs"
            />
            <button type="submit" className="rounded-xl bg-[#4E2A84] px-3.5 py-2 text-xs font-bold text-white">
              Search
            </button>
          </form>

          {auditLogs.error ? (
            <div role="alert" className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-xs font-bold text-[#B42318]">
              {auditLogs.error}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                  <tr>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-4 py-2.5">Reason</th>
                    <th className="px-4 py-2.5">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFF6]">
                  {auditLogs.items.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-[#6B6779]">
                        {auditLogs.totalCount === 0
                          ? "No admin audit events logged yet."
                          : "No audit logs match your search."}
                      </td>
                    </tr>
                  ) : (
                    auditLogs.items.map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-3 font-mono font-bold text-[#4E2A84]">{a.action}</td>
                        <td className="px-4 py-3">
                          {a.targetKind} ({a.targetRef})
                        </td>
                        <td className="px-4 py-3 text-[#4A4656]">{a.reason}</td>
                        <td className="px-4 py-3 text-[#6B6779]">{formatShortDate(a.createdAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <AdminPaginationBar
                page={auditLogs.page}
                totalPages={auditLogs.totalPages}
                totalCount={auditLogs.totalCount}
                pageSize={auditLogs.pageSize}
                onPageChange={(p) => pushParams({ auditPage: String(p) }, "audit")}
              />
            </div>
          )}
        </div>
      ) : null}

      <AdminConfirmDialog
        key={confirmState?.title ?? "closed"}
        open={confirmState !== null}
        title={confirmState?.title ?? ""}
        description={confirmState?.description ?? ""}
        confirmLabel={confirmState?.confirmLabel ?? "Confirm"}
        tone={confirmState?.tone ?? "primary"}
        requireReason={confirmState?.requireReason ?? false}
        reasonPlaceholder={confirmState?.reasonPlaceholder}
        initialReason={confirmState?.initialReason}
        pending={busy !== null}
        onCancel={() => setConfirmState(null)}
        onConfirm={runConfirmed}
      />
    </div>
  );
}
