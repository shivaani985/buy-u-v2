import { redirect } from "next/navigation";
import {
  fetchAllStrict,
  paginateAdminItems,
  parseAdminListQuery,
  type AdminPaginatedSlice,
} from "@/lib/admin/pagination";
import { loadAnalyticsDataset } from "@/lib/analytics/data";
import {
  allocateProportionalSen,
  computeAdminPlatformAnalytics,
  resolveAnalyticsWindow,
  type AnalyticsRangeKey,
} from "@/lib/analytics/metrics";
import { resolvePublicStorageUrl } from "@/lib/format";
import { freeNoticePhotoHref } from "@/lib/marketplace/free-noticeboard";
import { memberAvatarSrc } from "@/lib/member-avatar";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import {
  buildReviewMediaProxyUrl,
  type ReviewMediaAttachment,
} from "@/lib/reviews/presentation";
import type {
  AdminAuditLogItem,
  AdminFreeNoticeItem,
  AdminListingItem,
  AdminReportItem,
  AdminReportTargetPreview,
  AdminReviewItem,
  AdminUserItem,
} from "@/components/admin/AdminPlatformPortalClient";
import type { AuthSessionSummary } from "@/types/marketplace";

export async function requireActiveAdminSession(): Promise<
  | { authorized: true; session: AuthSessionSummary }
  | { authorized: false; session: AuthSessionSummary }
> {
  const session = await getSessionSummary();
  if (!session.isAuthenticated) {
    redirect("/admin/login");
  }
  if (!session.isActiveAdmin) {
    return { authorized: false, session };
  }
  return { authorized: true, session };
}

export function resolveAdminRangeParams(sp: Record<string, string | undefined>): {
  range: AnalyticsRangeKey;
  customStart: string | null;
  customEnd: string | null;
} {
  const rawRange = sp.range ?? "30d";
  const customStart = sp.start?.trim() || null;
  const customEnd = sp.end?.trim() || null;
  const range: AnalyticsRangeKey =
    rawRange === "7d" ||
    rawRange === "30d" ||
    rawRange === "90d" ||
    rawRange === "this_month" ||
    rawRange === "all" ||
    (rawRange === "custom" && customStart && customEnd)
      ? rawRange
      : "30d";
  return { range, customStart, customEnd };
}

export function formatAdminAuditActionLabel(action: string): string {
  const map: Record<string, string> = {
    user_warn: "Issued member warning",
    user_suspend: "Suspended member account",
    user_restrict: "Suspended member account",
    user_restore: "Restored member account",
    listing_hidden: "Hidden listing",
    listing_restored: "Restored listing",
    free_notice_hidden: "Hidden Free Items post",
    free_notice_restored: "Restored Free Items post",
    review_hidden: "Hidden review",
    review_restored: "Restored review",
    report_under_review: "Marked report under review",
    report_resolved: "Resolved community report",
    report_dismissed: "Dismissed community report",
    dispute_under_review: "Marked dispute under review",
    dispute_resolved: "Resolved order dispute",
    refund_succeeded: "Executed simulated refund",
    refund_failed: "Simulated refund failed",
    refund_reconciliation_required: "Refund flagged for reconciliation",
    financial_recovery_refund: "Ran refund recovery check",
    financial_recovery_withdrawal: "Ran withdrawal recovery check",
    categories_activated: "Activated category",
    categories_deactivated: "Deactivated category",
    categories_created: "Created category",
    categories_updated: "Updated category",
    categories_deleted: "Deleted category",
    collection_areas_activated: "Activated collection area",
    collection_areas_deactivated: "Deactivated collection area",
    collection_areas_created: "Created collection area",
    collection_areas_updated: "Updated collection area",
    collection_areas_deleted: "Deleted collection area",
  };
  return map[action] ?? action.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface AdminDashboardRecentListing {
  id: string;
  shortRef: string;
  title: string;
  thumbnailUrl: string | null;
  sellerName: string;
  kind: string;
  priceSen: number;
  status: string;
  updatedAt: string;
}

export interface AdminDashboardActivityRow {
  id: string;
  action: string;
  actionLabel: string;
  targetKind: string;
  targetRef: string;
  reason: string;
  createdAt: string;
}

export interface AdminDashboardData {
  range: AnalyticsRangeKey;
  customStart: string | null;
  customEnd: string | null;
  stats: ReturnType<typeof computeAdminPlatformAnalytics>;
  analyticsError?: string;
  categoryNames: Record<string, string>;
  requiresAttention: {
    openReports: number | null;
    activeDisputes: number | null;
    pendingRefunds: number | null;
  };
  recentActivity: AdminDashboardActivityRow[];
  recentActivityError?: string;
  recentListings: AdminDashboardRecentListing[];
  recentListingsError?: string;
}

const EMPTY_ANALYTICS_INPUT = {
  profiles: [],
  listings: [],
  orders: [],
  orderItems: [],
  checkoutSessions: [],
  legacyPayments: [],
  refunds: [],
  views: [],
  favourites: [],
  serviceRequests: [],
  freeNotices: [],
  freeClaims: [],
  reviews: [],
  reports: [],
  disputes: [],
};

export async function loadAdminDashboardData(
  sp: Record<string, string | undefined>
): Promise<AdminDashboardData> {
  const { range, customStart, customEnd } = resolveAdminRangeParams(sp);
  const service = getServerServiceClient();

  const [
    analyticsDataset,
    catsRes,
    openReportsRes,
    activeDisputesRes,
    pendingRefundsRes,
    auditRes,
    recentListingsRes,
  ] = await Promise.all([
    loadAnalyticsDataset(),
    service
      ? service.from("categories").select("id,name").order("sort_order")
      : Promise.resolve({ data: [], error: { message: "Unavailable" } }),
    service
      ? service
          .from("reports")
          .select("id", { count: "exact", head: true })
          .in("status", ["submitted", "under_review"])
      : Promise.resolve({ count: null, error: { message: "Unavailable" } }),
    service
      ? service
          .from("order_disputes")
          .select("id", { count: "exact", head: true })
          .in("status", ["open", "under_review"])
      : Promise.resolve({ count: null, error: { message: "Unavailable" } }),
    service
      ? service
          .from("order_refunds")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_execution")
      : Promise.resolve({ count: null, error: { message: "Unavailable" } }),
    service
      ? service
          .from("admin_audit_logs")
          .select("id,action,target_kind,target_id,reason,details,created_at")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(5)
      : Promise.resolve({ data: null, error: { message: "Unavailable" } }),
    service
      ? service
          .from("listings")
          .select("id,title,kind,price_sen,status,seller_id,image_paths,updated_at,created_at")
          .order("updated_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(6)
      : Promise.resolve({ data: null, error: { message: "Unavailable" } }),
  ]);

  const stats = computeAdminPlatformAnalytics(
    analyticsDataset ?? EMPTY_ANALYTICS_INPUT,
    resolveAnalyticsWindow(range, undefined, customStart, customEnd)
  );

  const categoryNames: Record<string, string> = {};
  for (const c of (catsRes.data ?? []) as Array<{ id: string; name: string }>) {
    categoryNames[c.id] = c.name;
  }

  const rawListings = (recentListingsRes.data ?? []) as Array<{
    id: string;
    title: string;
    kind: string;
    price_sen: number;
    status: string;
    seller_id: string;
    image_paths?: string[] | null;
    updated_at?: string | null;
    created_at: string;
  }>;

  const sellerIds = Array.from(new Set(rawListings.map((l) => l.seller_id)));
  const sellerMap = new Map<string, string>();
  if (service && sellerIds.length > 0) {
    const { data: sellers } = await service
      .from("profiles")
      .select("id,display_name,full_name")
      .in("id", sellerIds);
    for (const s of (sellers ?? []) as Array<{
      id: string;
      display_name: string | null;
      full_name: string | null;
    }>) {
      sellerMap.set(s.id, s.display_name?.trim() || s.full_name?.trim() || "UMS Seller");
    }
  }

  const recentListings: AdminDashboardRecentListing[] = rawListings.map((l) => {
    const firstPath = Array.isArray(l.image_paths) ? l.image_paths.find(Boolean) ?? null : null;
    return {
      id: l.id,
      shortRef: `LST-${l.id.slice(0, 6).toUpperCase()}`,
      title: l.title,
      thumbnailUrl: firstPath
        ? resolvePublicStorageUrl("listings", firstPath, process.env.NEXT_PUBLIC_SUPABASE_URL)
        : null,
      sellerName: sellerMap.get(l.seller_id) ?? "UMS Seller",
      kind: l.kind,
      priceSen: l.price_sen,
      status: l.status,
      updatedAt: l.updated_at || l.created_at,
    };
  });

  const recentActivity: AdminDashboardActivityRow[] = (
    (auditRes.data ?? []) as Array<{
      id: string | number;
      action: string;
      target_kind: string;
      target_id: string | null;
      reason: string;
      details?: Record<string, unknown> | null;
      created_at: string;
    }>
  ).map((a) => ({
    id: String(a.id),
    action: a.action,
    actionLabel: formatAdminAuditActionLabel(a.action),
    targetKind: a.target_kind,
    targetRef:
      typeof a.details?.target_ref === "string"
        ? a.details.target_ref
        : a.target_id
          ? a.target_id.slice(0, 8)
          : "—",
    reason: a.reason,
    createdAt: a.created_at,
  }));

  return {
    range,
    customStart,
    customEnd,
    stats,
    analyticsError: analyticsDataset === null ? "Analytics data is currently unavailable." : undefined,
    categoryNames,
    requiresAttention: {
      openReports: openReportsRes.error ? null : (openReportsRes.count ?? 0),
      activeDisputes: activeDisputesRes.error ? null : (activeDisputesRes.count ?? 0),
      pendingRefunds: pendingRefundsRes.error ? null : (pendingRefundsRes.count ?? 0),
    },
    recentActivity,
    recentActivityError: auditRes.error ? "Administrative activity could not be loaded." : undefined,
    recentListings,
    recentListingsError: recentListingsRes.error ? "Recent listings could not be loaded." : undefined,
  };
}

export interface AdminFacultyEntrepreneurshipRow {
  faculty: string;
  publishedSellers: number;
  activeSellers: number;
  netSalesSen: number;
}

export interface AdminEntrepreneurshipData {
  range: AnalyticsRangeKey;
  customStart: string | null;
  customEnd: string | null;
  stats: ReturnType<typeof computeAdminPlatformAnalytics>;
  analyticsError?: string;
  facultyBreakdown: AdminFacultyEntrepreneurshipRow[];
}

export async function loadAdminEntrepreneurshipData(
  sp: Record<string, string | undefined>
): Promise<AdminEntrepreneurshipData> {
  const { range, customStart, customEnd } = resolveAdminRangeParams(sp);
  const analyticsDataset = await loadAnalyticsDataset();
  const window = resolveAnalyticsWindow(range, undefined, customStart, customEnd);
  const dataset = analyticsDataset ?? EMPTY_ANALYTICS_INPUT;
  const stats = computeAdminPlatformAnalytics(dataset, window);

  const profileFaculty = new Map<string, string>();
  for (const p of dataset.profiles) {
    profileFaculty.set(p.id, p.faculty?.trim() || "Unspecified Faculty");
  }

  const businessListingIds = new Set(
    dataset.listings.filter((l) => l.kind === "business").map((l) => l.id)
  );
  const facultyBuckets = new Map<
    string,
    { published: Set<string>; active: Set<string>; netSalesSen: number }
  >();
  const ensureBucket = (faculty: string) => {
    let bucket = facultyBuckets.get(faculty);
    if (!bucket) {
      bucket = { published: new Set(), active: new Set(), netSalesSen: 0 };
      facultyBuckets.set(faculty, bucket);
    }
    return bucket;
  };

  for (const l of dataset.listings) {
    if (l.kind === "business" && l.status === "published") {
      ensureBucket(profileFaculty.get(l.seller_id) ?? "Unspecified Faculty").published.add(
        l.seller_id
      );
    }
  }

  const verifiedCheckoutIds = new Set(
    dataset.checkoutSessions
      .filter((cs) => cs.status === "paid" || cs.payment_status === "paid" || Boolean(cs.paid_at))
      .map((cs) => cs.id)
  );
  const verifiedLegacyOrderIds = new Set(
    dataset.legacyPayments
      .filter((p) => p.status === "succeeded" || p.status === "paid" || Boolean(p.verified_at))
      .map((p) => p.order_id)
  );
  const refundProductByOrder = new Map<string, number>();
  for (const r of dataset.refunds) {
    if (r.status === "succeeded") {
      refundProductByOrder.set(
        r.order_id,
        (refundProductByOrder.get(r.order_id) ?? 0) + r.refund_amount_sen
      );
    }
  }
  const itemsByOrder = new Map<string, typeof dataset.orderItems>();
  for (const oi of dataset.orderItems) {
    const arr = itemsByOrder.get(oi.order_id) ?? [];
    arr.push(oi);
    itemsByOrder.set(oi.order_id, arr);
  }

  for (const o of dataset.orders) {
    const isVerified =
      Boolean(o.paid_at) ||
      (o.checkout_session_id ? verifiedCheckoutIds.has(o.checkout_session_id) : false) ||
      verifiedLegacyOrderIds.has(o.id);
    if (!isVerified) continue;
    const ts = Date.parse(o.paid_at ?? o.created_at);
    if (Number.isNaN(ts) || (window.startMs !== null && ts < window.startMs) || ts > window.endMs) {
      continue;
    }

    const netOrd = Math.max(0, o.subtotal_sen - (refundProductByOrder.get(o.id) ?? 0));
    const items = itemsByOrder.get(o.id) ?? [];
    const allocs = allocateProportionalSen(
      netOrd,
      items.map((it) => it.unit_sen * it.quantity)
    );
    let bizSales = 0;
    let hasBiz = false;
    for (let i = 0; i < items.length; i += 1) {
      const lid = items[i]?.listing_id;
      if (lid && businessListingIds.has(lid)) {
        hasBiz = true;
        bizSales += allocs[i] ?? 0;
      }
    }
    if (hasBiz) {
      const bucket = ensureBucket(profileFaculty.get(o.seller_id) ?? "Unspecified Faculty");
      bucket.active.add(o.seller_id);
      bucket.netSalesSen += bizSales;
    }
  }

  const facultyBreakdown: AdminFacultyEntrepreneurshipRow[] = Array.from(facultyBuckets.entries())
    .map(([faculty, b]) => ({
      faculty,
      publishedSellers: b.published.size,
      activeSellers: b.active.size,
      netSalesSen: b.netSalesSen,
    }))
    .sort(
      (a, b) =>
        b.netSalesSen - a.netSalesSen ||
        b.activeSellers - a.activeSellers ||
        a.faculty.localeCompare(b.faculty)
    );

  return {
    range,
    customStart,
    customEnd,
    stats,
    analyticsError: analyticsDataset === null ? "Analytics data is currently unavailable." : undefined,
    facultyBreakdown,
  };
}

export interface AdminListingModerationItem {
  id: string;
  shortRef: string;
  title: string;
  description: string;
  kind: string;
  categoryId: string;
  categoryName: string;
  status: string;
  sellerId: string;
  sellerName: string;
  priceSen: number;
  availableQty: number;
  isSoldOut: boolean;
  thumbnailUrl: string | null;
  imageUrls: string[];
  openReportCount: number;
  updatedAt: string;
}

export interface AdminListingsPageData {
  slice: AdminPaginatedSlice<AdminListingModerationItem>;
  typeFilter: string;
  counts: {
    total: number;
    published: number;
    hidden: number;
    soldOut: number;
    reported: number;
  };
}

export async function loadAdminListingsData(
  sp: Record<string, string | undefined>
): Promise<AdminListingsPageData> {
  const service = getServerServiceClient();
  const lq = parseAdminListQuery(sp, "listings", 20);
  const rawType = (sp.listingsType ?? "all").trim().toLowerCase();
  const typeFilter = ["business", "pre_loved", "service"].includes(rawType) ? rawType : "all";

  const [listingsRes, profilesRes, catsRes, openReportsRes] = await Promise.all([
    service
      ? fetchAllStrict<{
          id: string;
          title: string;
          description?: string | null;
          kind: string;
          category_id: string | null;
          status: string;
          seller_id: string;
          price_sen: number;
          quantity: number;
          reserved_quantity: number;
          image_paths?: string[] | null;
          updated_at?: string | null;
          created_at: string;
        }>((from, to) =>
          service
            .from("listings")
            .select(
              "id,title,description,kind,category_id,status,seller_id,price_sen,quantity,reserved_quantity,image_paths,updated_at,created_at"
            )
            .order("updated_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
    service
      ? fetchAllStrict<{ id: string; display_name: string | null; full_name: string | null }>((from, to) =>
          service.from("profiles").select("id,display_name,full_name").order("id", { ascending: true }).range(from, to)
        )
      : Promise.resolve({ data: [], error: null }),
    service
      ? service.from("categories").select("id,name")
      : Promise.resolve({ data: [], error: null }),
    service
      ? fetchAllStrict<{ target_id: string }>((from, to) =>
          service
            .from("reports")
            .select("target_id")
            .eq("target_kind", "listing")
            .in("status", ["submitted", "under_review"])
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: null }),
  ]);

  const sellerMap = new Map(
    profilesRes.data.map((p) => [p.id, p.display_name?.trim() || p.full_name?.trim() || "UMS Seller"])
  );
  const catMap = new Map(
    ((catsRes.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name])
  );
  const reportCounts = new Map<string, number>();
  for (const r of openReportsRes.data) {
    reportCounts.set(r.target_id, (reportCounts.get(r.target_id) ?? 0) + 1);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const allItems: AdminListingModerationItem[] = listingsRes.data.map((l) => {
    const rawPaths = Array.isArray(l.image_paths) ? l.image_paths.filter(Boolean) : [];
    const imageUrls = rawPaths
      .map((p) => resolvePublicStorageUrl("listings", p, supabaseUrl))
      .filter((u): u is string => Boolean(u));
    const availableQty = Math.max(0, (l.quantity ?? 0) - (l.reserved_quantity ?? 0));
    const isSoldOut = l.kind !== "service" && availableQty <= 0;
    return {
      id: l.id,
      shortRef: `LST-${l.id.slice(0, 6).toUpperCase()}`,
      title: l.title,
      description: l.description?.trim() || "",
      kind: l.kind,
      categoryId: l.category_id ?? "other-goods",
      categoryName: (l.category_id ? catMap.get(l.category_id) : null) ?? "Other Goods",
      status: l.status,
      sellerId: l.seller_id,
      sellerName: sellerMap.get(l.seller_id) ?? "UMS Seller",
      priceSen: l.price_sen,
      availableQty,
      isSoldOut,
      thumbnailUrl: imageUrls[0] ?? null,
      imageUrls,
      openReportCount: reportCounts.get(l.id) ?? 0,
      updatedAt: l.updated_at || l.created_at,
    };
  });

  const counts = {
    total: allItems.length,
    published: allItems.filter((i) => i.status === "published").length,
    hidden: allItems.filter((i) => i.status === "hidden").length,
    soldOut: allItems.filter((i) => i.isSoldOut).length,
    reported: allItems.filter((i) => i.openReportCount > 0).length,
  };

  const filtered = allItems.filter((item) => {
    if (typeFilter !== "all" && item.kind !== typeFilter) return false;
    if (lq.status === "sold_out") {
      if (!item.isSoldOut) return false;
    } else if (lq.status === "reported") {
      if (item.openReportCount <= 0) return false;
    } else if (lq.status !== "all" && item.status.toLowerCase() !== lq.status) {
      return false;
    }
    if (!lq.q) return true;
    const needle = lq.q.toLowerCase();
    return (
      item.title.toLowerCase().includes(needle) ||
      item.sellerName.toLowerCase().includes(needle) ||
      item.shortRef.toLowerCase().includes(needle) ||
      item.categoryName.toLowerCase().includes(needle) ||
      item.kind.toLowerCase().includes(needle)
    );
  });

  return {
    slice: paginateAdminItems(filtered, lq, listingsRes.error ?? undefined),
    typeFilter,
    counts,
  };
}

export interface AdminFreeItemModerationRow {
  id: string;
  title: string;
  description: string;
  donorName: string;
  donorMatric: string | null;
  pickupLocation: string | null;
  status: string;
  effectiveStatus: "active" | "expired" | "hidden" | "closed";
  imageUrls: string[];
  openReportCount: number;
  publishedAt: string;
  expiresAt: string;
}

export interface AdminFreeItemsPageData {
  slice: AdminPaginatedSlice<AdminFreeItemModerationRow>;
  serverNow: number;
}

export async function loadAdminFreeItemsData(
  sp: Record<string, string | undefined>
): Promise<AdminFreeItemsPageData> {
  const service = getServerServiceClient();
  const fq = parseAdminListQuery(sp, "free", 20);
  const serverNow = Date.now();

  const [freeRes, profilesRes, openReportsRes] = await Promise.all([
    service
      ? fetchAllStrict<{
          id: string;
          title: string;
          description?: string | null;
          contributor_id: string;
          pickup_location: string | null;
          image_paths?: string[] | null;
          status: string;
          published_at?: string | null;
          expires_at: string;
          created_at: string;
        }>((from, to) =>
          service
            .from("free_notices")
            .select(
              "id,title,description,contributor_id,pickup_location,image_paths,status,published_at,expires_at,created_at"
            )
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
    service
      ? fetchAllStrict<{
          id: string;
          display_name: string | null;
          full_name: string | null;
          matric_number: string | null;
        }>((from, to) =>
          service
            .from("profiles")
            .select("id,display_name,full_name,matric_number")
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: null }),
    service
      ? fetchAllStrict<{ target_id: string }>((from, to) =>
          service
            .from("reports")
            .select("target_id")
            .eq("target_kind", "free_notice")
            .in("status", ["submitted", "under_review"])
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: null }),
  ]);

  const donorMap = new Map(
    profilesRes.data.map((p) => [
      p.id,
      {
        name: p.display_name?.trim() || p.full_name?.trim() || "UMS Student",
        matric: p.matric_number?.trim() || null,
      },
    ])
  );
  const reportCounts = new Map<string, number>();
  for (const r of openReportsRes.data) {
    reportCounts.set(r.target_id, (reportCounts.get(r.target_id) ?? 0) + 1);
  }

  const allItems: AdminFreeItemModerationRow[] = freeRes.data.map((fn) => {
    const donor = donorMap.get(fn.contributor_id);
    const rawPaths = Array.isArray(fn.image_paths) ? fn.image_paths.filter(Boolean) : [];
    const imageUrls = rawPaths
      .slice(0, 5)
      .map((_, idx) => `/api/free-items/photo?post=${encodeURIComponent(fn.id)}&index=${idx}`);
    const rawStatus = fn.status.toLowerCase();
    const isExpired = rawStatus === "active" && Date.parse(fn.expires_at) <= serverNow;
    const effectiveStatus: AdminFreeItemModerationRow["effectiveStatus"] =
      rawStatus === "hidden"
        ? "hidden"
        : rawStatus === "closed"
          ? "closed"
          : isExpired
            ? "expired"
            : "active";
    return {
      id: fn.id,
      title: fn.title,
      description: fn.description?.trim() || "",
      donorName: donor?.name ?? "UMS Student",
      donorMatric: donor?.matric ?? null,
      pickupLocation: fn.pickup_location,
      status: fn.status,
      effectiveStatus,
      imageUrls,
      openReportCount: reportCounts.get(fn.id) ?? 0,
      publishedAt: fn.published_at || fn.created_at,
      expiresAt: fn.expires_at,
    };
  });

  const filtered = allItems.filter((item) => {
    if (fq.status !== "all" && item.effectiveStatus !== fq.status) return false;
    if (!fq.q) return true;
    const needle = fq.q.toLowerCase();
    return (
      item.title.toLowerCase().includes(needle) ||
      item.donorName.toLowerCase().includes(needle) ||
      (item.donorMatric ?? "").toLowerCase().includes(needle) ||
      (item.pickupLocation ?? "").toLowerCase().includes(needle)
    );
  });

  return {
    slice: paginateAdminItems(filtered, fq, freeRes.error ?? undefined),
    serverNow,
  };
}

function emptySlice<T>(pageSize = 20): AdminPaginatedSlice<T> {
  return { items: [], page: 1, pageSize, totalCount: 0, totalPages: 1, q: "", status: "all" };
}

export async function loadAdminPortalModuleProps(
  module:
    | "entrepreneurship"
    | "users"
    | "listings"
    | "free-items"
    | "reviews"
    | "reports"
    | "catalogue"
    | "audit-logs",
  sp: Record<string, string | undefined>
) {
  const { range, customStart, customEnd } = resolveAdminRangeParams(sp);
  const service = getServerServiceClient();

  let stats = computeAdminPlatformAnalytics(
    EMPTY_ANALYTICS_INPUT,
    resolveAnalyticsWindow(range, undefined, customStart, customEnd)
  );
  let analyticsError: string | undefined;
  let usersSlice: AdminPaginatedSlice<AdminUserItem> = emptySlice(20);
  let listingsSlice: AdminPaginatedSlice<AdminListingItem> = emptySlice(20);
  let freeSlice: AdminPaginatedSlice<AdminFreeNoticeItem> = emptySlice(20);
  let reportsSlice: AdminPaginatedSlice<AdminReportItem> = emptySlice(20);
  let reviewsSlice: AdminPaginatedSlice<AdminReviewItem> = emptySlice(20);
  let auditSlice: AdminPaginatedSlice<AdminAuditLogItem> = emptySlice(25);
  let categories: Array<{ id: string; name: string; kind: string; active: boolean }> = [];
  let collectionAreas: Array<{ id: string; name: string; active: boolean }> = [];
  let catalogError: string | undefined;
  let highlightedReportId: string | undefined;

  if (module === "entrepreneurship") {
    const analyticsDataset = await loadAnalyticsDataset();
    if (!analyticsDataset) {
      analyticsError = "Analytics data is currently unavailable.";
    } else {
      stats = computeAdminPlatformAnalytics(
        analyticsDataset,
        resolveAnalyticsWindow(range, undefined, customStart, customEnd)
      );
    }
  } else if (module === "users") {
    const q = parseAdminListQuery(sp, "users", 20);
    const [adminUsersRes, usersRes] = await Promise.all([
      service
        ? fetchAllStrict<{ user_id: string }>((from, to) =>
            service.from("admin_users").select("user_id").order("user_id", { ascending: true }).range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
      service
        ? fetchAllStrict<{
            id: string;
            display_name: string | null;
            full_name: string | null;
            email: string;
            university_role: string;
            status: string;
            faculty: string | null;
            created_at: string;
          }>((from, to) =>
            service
              .from("profiles")
              .select("id,display_name,full_name,email,university_role,status,faculty,created_at")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
    ]);
    const adminIds = new Set(adminUsersRes.data.map((a) => a.user_id));
    const filtered = usersRes.data
      .map((u) => ({
        id: u.id,
        displayName: u.display_name || u.full_name || "UMS Member",
        email: u.email,
        role: u.university_role,
        status: u.status,
        faculty: u.faculty,
        isAdmin: adminIds.has(u.id),
        createdAt: u.created_at,
      }))
      .filter((u) => {
        if (q.status !== "all" && u.status.toLowerCase() !== q.status) return false;
        if (!q.q) return true;
        const needle = q.q.toLowerCase();
        return u.displayName.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle);
      });
    usersSlice = paginateAdminItems(filtered, q, usersRes.error ?? adminUsersRes.error ?? undefined);
  } else if (module === "listings" || module === "free-items") {
    const lq = parseAdminListQuery(sp, "listings", 20);
    const fq = parseAdminListQuery(sp, "free", 20);
    const [profilesRes, listingsRes, freeRes] = await Promise.all([
      service
        ? fetchAllStrict<{ id: string; display_name: string | null; full_name: string | null }>((from, to) =>
            service.from("profiles").select("id,display_name,full_name").order("id", { ascending: true }).range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
      module === "listings" && service
        ? fetchAllStrict<{
            id: string;
            title: string;
            kind: string;
            status: string;
            seller_id: string;
            price_sen: number;
          }>((from, to) =>
            service
              .from("listings")
              .select("id,title,kind,status,seller_id,price_sen")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: service ? null : "Admin database client unavailable." }),
      module === "free-items" && service
        ? fetchAllStrict<{
            id: string;
            title: string;
            contributor_id: string;
            pickup_location: string | null;
            status: string;
            expires_at: string;
            created_at: string;
          }>((from, to) =>
            service
              .from("free_notices")
              .select("id,title,contributor_id,pickup_location,status,expires_at,created_at")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: service ? null : "Admin database client unavailable." }),
    ]);
    const nameMap = new Map(
      profilesRes.data.map((p) => [p.id, p.display_name?.trim() || p.full_name?.trim() || "UMS Member"])
    );
    if (module === "listings") {
      const filtered = listingsRes.data
        .map((l) => ({
          id: l.id,
          slug: null,
          title: l.title,
          kind: l.kind,
          status: l.status,
          sellerId: l.seller_id,
          sellerName: nameMap.get(l.seller_id) ?? "UMS Seller",
          priceSen: l.price_sen,
        }))
        .filter((l) => {
          if (lq.status !== "all" && l.status.toLowerCase() !== lq.status) return false;
          if (!lq.q) return true;
          const needle = lq.q.toLowerCase();
          return (
            l.title.toLowerCase().includes(needle) ||
            l.sellerName.toLowerCase().includes(needle) ||
            l.kind.toLowerCase().includes(needle)
          );
        });
      listingsSlice = paginateAdminItems(filtered, lq, listingsRes.error ?? undefined);
    } else {
      const filtered = freeRes.data
        .map((fn) => ({
          id: fn.id,
          title: fn.title,
          donorName: nameMap.get(fn.contributor_id) ?? "UMS Student",
          pickupLocation: fn.pickup_location,
          status: fn.status,
          expiresAt: fn.expires_at,
          createdAt: fn.created_at,
        }))
        .filter((fn) => {
          if (fq.status !== "all" && fn.status.toLowerCase() !== fq.status) return false;
          if (!fq.q) return true;
          const needle = fq.q.toLowerCase();
          return (
            fn.title.toLowerCase().includes(needle) ||
            fn.donorName.toLowerCase().includes(needle) ||
            (fn.pickupLocation ?? "").toLowerCase().includes(needle)
          );
        });
      freeSlice = paginateAdminItems(filtered, fq, freeRes.error ?? undefined);
    }
  } else if (module === "reviews") {
    const rq = parseAdminListQuery(sp, "reviews", 20);
    const [profilesRes, listingsRes, reviewsRes] = await Promise.all([
      service
        ? fetchAllStrict<{ id: string; display_name: string | null; full_name: string | null }>((from, to) =>
            service.from("profiles").select("id,display_name,full_name").order("id", { ascending: true }).range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
      service
        ? fetchAllStrict<{ id: string; title: string }>((from, to) =>
            service.from("listings").select("id,title").order("id", { ascending: true }).range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
      service
        ? fetchAllStrict<{
            id: string;
            listing_id: string | null;
            seller_id: string | null;
            buyer_id: string | null;
            rating: number;
            comment: string;
            seller_response?: string | null;
            moderation_reason?: string | null;
            hidden: boolean;
            is_anonymous?: boolean | null;
            image_paths?: string[] | null;
            video_path?: string | null;
            edited_at?: string | null;
            created_at: string;
          }>((from, to) =>
            service
              .from("reviews")
              .select("id,listing_id,seller_id,buyer_id,rating,comment,seller_response,moderation_reason,hidden,is_anonymous,image_paths,video_path,edited_at,created_at")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
    ]);
    const nameMap = new Map(
      profilesRes.data.map((p) => [p.id, p.display_name?.trim() || p.full_name?.trim() || "UMS Member"])
    );
    const listingMap = new Map(listingsRes.data.map((l) => [l.id, l.title]));
    const filtered = reviewsRes.data
      .map((r) => {
        const imgs = Array.isArray(r.image_paths) ? r.image_paths.filter(Boolean) : [];
        const hasVid = Boolean(r.video_path && r.video_path.trim());
        const media: ReviewMediaAttachment[] = [
          ...imgs.map((_, index) => ({
            kind: "image" as const,
            url: buildReviewMediaProxyUrl({ reviewId: r.id, kind: "image", index }),
          })),
          ...(hasVid
            ? [{ kind: "video" as const, url: buildReviewMediaProxyUrl({ reviewId: r.id, kind: "video" }) }]
            : []),
        ];
        const listingTitle = (r.listing_id ? listingMap.get(r.listing_id) : null) ?? "Listing unavailable";
        return {
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          hidden: Boolean(r.hidden),
          isAnonymous: Boolean(r.is_anonymous),
          reviewerLabel: r.is_anonymous
            ? "Anonymous Buyer"
            : (r.buyer_id ? nameMap.get(r.buyer_id) : null) ?? "Verified Buyer",
          listingTitle,
          listingHref: r.listing_id && listingMap.has(r.listing_id) ? `/listing/${r.listing_id}` : null,
          sellerName: (r.seller_id ? nameMap.get(r.seller_id) : null) ?? "UMS Seller",
          sellerResponse: r.seller_response ?? null,
          moderationReason: r.moderation_reason ?? null,
          editedAt: r.edited_at ?? null,
          media,
          createdAt: r.created_at,
        };
      })
      .filter((rv) => {
        if (rq.status === "hidden" && !rv.hidden) return false;
        if (rq.status === "published" && rv.hidden) return false;
        if (!rq.q) return true;
        const needle = rq.q.toLowerCase();
        return (
          rv.comment.toLowerCase().includes(needle) ||
          rv.listingTitle.toLowerCase().includes(needle) ||
          rv.sellerName.toLowerCase().includes(needle)
        );
      });
    reviewsSlice = paginateAdminItems(filtered, rq, reviewsRes.error ?? undefined);
  } else if (module === "reports") {
    const rq = parseAdminListQuery(sp, "reports", 20);
    highlightedReportId = sp.report?.trim() || undefined;
    const supabaseUrl = getPublicSupabaseEnv()?.url ?? null;
    const [reportsRes, profilesRes, listingsRes, freeRes, reviewsRes, catsRes, storefrontsRes] = await Promise.all([
      service
        ? fetchAllStrict<{
            id: string;
            report_code?: string | null;
            reporter_id?: string | null;
            target_kind: string;
            target_id: string;
            reason: string;
            explanation: string;
            status: string;
            priority?: string | null;
            outcome?: string | null;
            decision_reason?: string | null;
            admin_notes?: string | null;
            resolved_by?: string | null;
            resolved_at?: string | null;
            created_at: string;
          }>((from, to) =>
            service
              .from("reports")
              .select("*")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: "Admin database client unavailable." }),
      service
        ? fetchAllStrict<{
            id: string;
            display_name: string | null;
            full_name: string | null;
            email: string | null;
            university_role: string;
            status: string;
            faculty: string | null;
            bio: string | null;
            avatar_url: string | null;
          }>((from, to) =>
            service
              .from("profiles")
              .select("id,display_name,full_name,email,university_role,status,faculty,bio,avatar_url")
              .order("id", { ascending: true })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: null }),
      service
        ? fetchAllStrict<{
            id: string;
            title: string;
            kind: string | null;
            status: string;
            seller_id: string;
            category_id: string | null;
            price_sen: number | null;
            quantity: number | null;
            description: string | null;
            image_paths: string[] | null;
            updated_at: string | null;
          }>((from, to) =>
            service
              .from("listings")
              .select(
                "id,title,kind,status,seller_id,category_id,price_sen,quantity,description,image_paths,updated_at"
              )
              .order("id", { ascending: true })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: null }),
      service
        ? fetchAllStrict<{
            id: string;
            title: string;
            status: string;
            contributor_id: string;
            pickup_location: string | null;
            description: string | null;
            image_paths: string[] | null;
            updated_at: string | null;
          }>((from, to) =>
            service
              .from("free_notices")
              .select("id,title,status,contributor_id,pickup_location,description,image_paths,updated_at")
              .order("id", { ascending: true })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: null }),
      service
        ? fetchAllStrict<{
            id: string;
            rating: number;
            listing_id: string | null;
            comment: string | null;
            hidden: boolean | null;
          }>((from, to) =>
            service
              .from("reviews")
              .select("id,rating,listing_id,comment,hidden")
              .order("id", { ascending: true })
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: null }),
      service
        ? service.from("categories").select("id,name")
        : Promise.resolve({ data: [], error: null }),
      service
        ? service.from("storefronts").select("seller_id,display_name")
        : Promise.resolve({ data: [], error: null }),
    ]);

    const userMap = new Map(profilesRes.data.map((u) => [u.id, u]));
    const listingMap = new Map(listingsRes.data.map((l) => [l.id, l]));
    const freeMap = new Map(freeRes.data.map((f) => [f.id, f]));
    const revMap = new Map(reviewsRes.data.map((rv) => [rv.id, rv]));
    const catMap = new Map(
      ((catsRes.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name])
    );
    const storefrontMap = new Map(
      ((storefrontsRes.data ?? []) as Array<{ seller_id: string; display_name: string | null }>).map(
        (s) => [s.seller_id, s.display_name?.trim() || null]
      )
    );

    const formatListingKindLabel = (kind: string | null | undefined) => {
      const k = (kind ?? "").toLowerCase();
      if (k === "business") return "Student Business";
      if (k === "food") return "Campus Food";
      if (k === "service") return "Service";
      return "Pre-loved";
    };

    const filtered = reportsRes.data
      .map((r) => {
        let targetSummary = "Target unavailable or deleted";
        let targetHref: string | null = null;
        let targetPreview: AdminReportTargetPreview = {
          kind: "unavailable",
          title: "Target unavailable or deleted",
          status: "unavailable",
          imageUrls: [],
        };
        if (r.target_kind === "listing") {
          const t = listingMap.get(r.target_id);
          if (t) {
            const seller = userMap.get(t.seller_id);
            const sellerName =
              seller?.display_name?.trim() || seller?.full_name?.trim() || "UMS Seller";
            const imageUrls = supabaseUrl
              ? (t.image_paths ?? [])
                  .map((p) => resolvePublicStorageUrl("listings", p, supabaseUrl))
                  .filter((u): u is string => Boolean(u))
              : [];
            targetSummary = `${t.title} (${t.status})`;
            targetHref = `/listing/${t.id}`;
            targetPreview = {
              kind: "listing",
              title: t.title,
              shortRef: `LST-${t.id.slice(0, 6).toUpperCase()}`,
              listingType: formatListingKindLabel(t.kind),
              subtitle: sellerName,
              category: t.category_id ? (catMap.get(t.category_id) ?? null) : null,
              priceSen: typeof t.price_sen === "number" ? t.price_sen : null,
              stock: typeof t.quantity === "number" ? t.quantity : null,
              status: t.status,
              imageUrl: imageUrls[0] ?? null,
              imageUrls,
              description: t.description?.trim() || null,
              updatedAt: t.updated_at ?? null,
            };
          }
        } else if (r.target_kind === "user") {
          const t = userMap.get(r.target_id);
          if (t) {
            const name = t.display_name?.trim() || t.full_name?.trim() || "UMS Member";
            const avatar = memberAvatarSrc(t.id, t.avatar_url);
            targetSummary = `${name} (${t.university_role} · ${t.status})`;
            targetHref = t.university_role === "student" ? `/store/${t.id}` : null;
            targetPreview = {
              kind: "user",
              title: name,
              storefrontName: storefrontMap.get(t.id) ?? null,
              subtitle:
                t.university_role === "student"
                  ? "UMS Student"
                  : t.university_role === "staff"
                    ? "UMS Staff"
                    : t.university_role,
              meta: t.faculty?.trim() || null,
              description: t.bio?.trim() || null,
              status: t.status,
              imageUrl: avatar,
              imageUrls: avatar ? [avatar] : [],
            };
          }
        } else if (r.target_kind === "free_notice") {
          const t = freeMap.get(r.target_id);
          if (t) {
            const contributor = userMap.get(t.contributor_id);
            const contributorName =
              contributor?.display_name?.trim() || contributor?.full_name?.trim() || "UMS Member";
            const imageUrls = (t.image_paths ?? []).map((_, idx) => freeNoticePhotoHref(t.id, idx));
            targetSummary = `${t.title} (${t.status})`;
            targetHref = "/free-items";
            targetPreview = {
              kind: "free_notice",
              title: t.title,
              shortRef: `FREE-${t.id.slice(0, 6).toUpperCase()}`,
              subtitle: contributorName,
              meta: t.pickup_location?.trim() || null,
              description: t.description?.trim() || null,
              status: t.status,
              imageUrl: imageUrls[0] ?? null,
              imageUrls,
              updatedAt: t.updated_at ?? null,
            };
          }
        } else if (r.target_kind === "review") {
          const t = revMap.get(r.target_id);
          if (t) {
            const lTitle = (t.listing_id ? listingMap.get(t.listing_id)?.title : null) ?? "Listing";
            targetSummary = `${t.rating}/5 on ${lTitle}`;
            targetHref = "/admin/reviews";
            targetPreview = {
              kind: "review",
              title: lTitle,
              rating: t.rating,
              meta: t.comment?.trim() || null,
              description: t.comment?.trim() || null,
              status: t.hidden ? "hidden" : "visible",
              imageUrls: [],
            };
          }
        } else if (r.target_kind === "message") {
          targetSummary = `Reported chat message (${r.target_id.slice(0, 8)})`;
          targetPreview = {
            kind: "message",
            title: `Chat message #${r.target_id.slice(0, 8)}`,
            meta: "Private member conversation reference.",
            status: "logged",
            imageUrls: [],
          };
        }

        const reporter = r.reporter_id ? userMap.get(r.reporter_id) : undefined;
        const reporterName =
          reporter?.display_name?.trim() || reporter?.full_name?.trim() || null;
        const reporterEmail = reporter?.email?.trim() || null;
        const resolver = r.resolved_by ? userMap.get(r.resolved_by) : undefined;
        const resolvedByName =
          resolver?.display_name?.trim() || resolver?.full_name?.trim() || null;

        return {
          id: r.id,
          reportCode: r.report_code || `RPT-${r.id.slice(0, 6).toUpperCase()}`,
          targetKind: r.target_kind,
          targetId: r.target_id,
          targetSummary,
          targetHref,
          targetPreview,
          reporterName,
          reporterEmail,
          reason: r.reason,
          explanation: r.explanation,
          status: r.status,
          priority: r.priority || "normal",
          outcome: r.outcome ?? null,
          decisionReason: r.decision_reason ?? null,
          adminNotes: r.admin_notes ?? null,
          resolvedAt: r.resolved_at ?? null,
          resolvedByName,
          createdAt: r.created_at,
        };
      })
      .filter((r) => {
        const st = r.status.toLowerCase();
        if (rq.status === "open") {
          if (st !== "submitted" && st !== "under_review") return false;
        } else if (rq.status !== "all" && st !== rq.status) {
          return false;
        }
        if (!rq.q) return true;
        const needle = rq.q.toLowerCase();
        return (
          r.reportCode.toLowerCase().includes(needle) ||
          r.reason.toLowerCase().includes(needle) ||
          r.targetSummary.toLowerCase().includes(needle) ||
          r.explanation.toLowerCase().includes(needle)
        );
      });

    if (highlightedReportId && !sp.reportsPage) {
      const lower = highlightedReportId.toLowerCase();
      const idx = filtered.findIndex(
        (r) => r.id.toLowerCase() === lower || r.reportCode.toLowerCase() === lower
      );
      if (idx >= 0) rq.page = Math.floor(idx / rq.pageSize) + 1;
    }

    reportsSlice = paginateAdminItems(filtered, rq, reportsRes.error ?? undefined);
  } else if (module === "catalogue") {
    const [catsRes, areasRes] = await Promise.all([
      service
        ? service.from("categories").select("id,name,kind,active").order("sort_order")
        : Promise.resolve({ data: [], error: { message: "Admin database client unavailable." } }),
      service
        ? service.from("collection_areas").select("id,name,active").order("name")
        : Promise.resolve({ data: [], error: { message: "Admin database client unavailable." } }),
    ]);
    categories = (catsRes.data ?? []) as Array<{ id: string; name: string; kind: string; active: boolean }>;
    collectionAreas = (areasRes.data ?? []) as Array<{ id: string; name: string; active: boolean }>;
    catalogError = catsRes.error?.message || areasRes.error?.message || undefined;
  } else if (module === "audit-logs") {
    const aq = parseAdminListQuery(sp, "audit", 25);
    const auditRes = service
      ? await fetchAllStrict<{
          id: string | number;
          action: string;
          target_kind: string;
          target_id: string | null;
          reason: string;
          details?: Record<string, unknown> | null;
          created_at: string;
        }>((from, to) =>
          service
            .from("admin_audit_logs")
            .select("id,action,target_kind,target_id,reason,details,created_at")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        )
      : { data: [], error: "Admin database client unavailable." };

    const filtered = auditRes.data
      .map((a) => ({
        id: String(a.id),
        action: a.action,
        targetKind: a.target_kind,
        targetId: a.target_id,
        targetRef:
          typeof a.details?.target_ref === "string"
            ? a.details.target_ref
            : a.target_id
              ? a.target_id.slice(0, 8)
              : "—",
        reason: a.reason,
        createdAt: a.created_at,
      }))
      .filter((a) => {
        if (!aq.q) return true;
        const needle = aq.q.toLowerCase();
        return (
          a.action.toLowerCase().includes(needle) ||
          a.targetKind.toLowerCase().includes(needle) ||
          a.targetRef.toLowerCase().includes(needle) ||
          a.reason.toLowerCase().includes(needle)
        );
      });
    auditSlice = paginateAdminItems(filtered, aq, auditRes.error ?? undefined);
  }

  return {
    range,
    customStart,
    customEnd,
    stats,
    analyticsError,
    highlightedReportId,
    users: usersSlice,
    listings: listingsSlice,
    freeNotices: freeSlice,
    reports: reportsSlice,
    reviews: reviewsSlice,
    catalog: {
      categories,
      collectionAreas,
      error: catalogError,
    },
    auditLogs: auditSlice,
  };
}
