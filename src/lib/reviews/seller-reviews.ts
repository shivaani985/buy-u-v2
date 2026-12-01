import type { SupabaseClient } from "@supabase/supabase-js";
import { resolvePublicStorageUrl } from "../format.ts";
import { readOrderPages, readOrderRelations } from "../orders/read.ts";
import {
  buildReviewMediaProxyUrl,
  resolveMemberAvatarUrl,
  type ReviewMediaAttachment,
} from "./presentation.ts";
import { ANONYMOUS_REVIEWER_NAME } from "./validation.ts";

export interface SellerReviewedListingInfo {
  listingId: string | null;
  title: string;
  listingTypeLabel: string | null;
  variationLabel: string | null;
  thumbnailUrl: string | null;
  href: string | null;
  isDeleted: boolean;
}

export interface SellerReviewItem {
  id: string;
  rating: number;
  comment: string;
  isAnonymous: boolean;
  reviewerDisplayName: string;
  reviewerAvatarUrl: string | null;
  isVerifiedPurchase: boolean;
  isVerifiedService: boolean;
  isEdited: boolean;
  editedAt: string | null;
  createdAt: string;
  sellerResponse: string | null;
  sellerRespondedAt: string | null;
  media: ReviewMediaAttachment[];
  /** Direct single-listing attribution (shown for both anonymous and identified reviews). */
  reviewedListing: SellerReviewedListingInfo | null;
  /** Multi-item order context when review is order-level without a single reliable listing_id. */
  orderContextItems: SellerReviewedListingInfo[];
}

export interface SellerReviewStats {
  totalReviews: number;
  repliedCount: number;
  averageRating: number | null;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

export type SellerReviewFilterTab = "all" | "replied";
export type SellerReviewSortOption = "newest" | "oldest" | "highest" | "lowest";

export interface SellerReviewsDataset {
  available: boolean;
  unavailableReason?: string;
  reviews: SellerReviewItem[];
  stats: SellerReviewStats;
}

export interface RawSellerReviewRow {
  id: string;
  listing_id: string | null;
  order_id: string | null;
  service_request_id?: string | null;
  buyer_id: string;
  rating: number;
  comment: string | null;
  seller_response?: string | null;
  seller_responded_at?: string | null;
  hidden?: boolean | null;
  is_anonymous?: boolean | null;
  image_paths?: string[] | null;
  video_path?: string | null;
  edited_at?: string | null;
  created_at: string;
}

export interface RawReviewProfileRow {
  id: string;
  display_name: string | null;
  avatar_url?: string | null;
}

export interface RawReviewOrderItemRow {
  order_id: string;
  listing_id: string | null;
  title_snapshot: string;
  variant_snapshot?: Record<string, string> | null;
  image_path?: string | null;
  is_food?: boolean | null;
  is_service?: boolean | null;
}

export interface RawReviewListingRow {
  id: string;
  title: string;
  kind?: string | null;
  is_food?: boolean | null;
  image_paths?: string[] | null;
  status?: string | null;
}

export const SELLER_REVIEW_RESPONSE_MIN = 3;
export const SELLER_REVIEW_RESPONSE_MAX = 800;

export function formatListingTypeLabel(input: {
  kind?: string | null;
  isFood?: boolean | null;
  isService?: boolean | null;
}): string | null {
  if (input.isFood) return "Campus Food";
  const k = (input.kind ?? "").toLowerCase();
  if (input.isService || k === "service") return "Service";
  if (k === "pre_loved" || k === "preloved") return "Pre-loved";
  if (k === "business") return "Student Business";
  return null;
}

export function formatVariantSnapshotLabel(
  snapshot: Record<string, string> | null | undefined
): string | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const parts = Object.entries(snapshot)
    .filter(
      ([k, v]) =>
        typeof k === "string" &&
        k.trim().length > 0 &&
        typeof v === "string" &&
        v.trim().length > 0
    )
    .map(([k, v]) => `${k.trim()}: ${v.trim()}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function isListingPubliclyAccessible(status: string | null | undefined): boolean {
  const s = (status ?? "").toLowerCase();
  return s === "published" || s === "active" || s === "sold_out";
}

function buildListingInfo(input: {
  listingId: string | null;
  listing: RawReviewListingRow | null;
  orderItem: RawReviewOrderItemRow | null;
  storageBaseUrl: string | null;
}): SellerReviewedListingInfo | null {
  const { listingId, listing, orderItem, storageBaseUrl } = input;
  const title =
    orderItem?.title_snapshot?.trim() || listing?.title?.trim() || "";
  if (!title && !listingId) return null;

  const isDeleted = !listing || (listing.status ?? "").toLowerCase() === "deleted";
  const canLink = Boolean(
    listingId && listing && isListingPubliclyAccessible(listing.status)
  );
  const rawImagePath =
    orderItem?.image_path?.trim() ||
    (Array.isArray(listing?.image_paths) ? listing.image_paths[0]?.trim() : null) ||
    null;

  return {
    listingId,
    title: title || "Unavailable Campus Listing",
    listingTypeLabel: formatListingTypeLabel({
      kind: listing?.kind,
      isFood: orderItem?.is_food ?? listing?.is_food,
      isService: orderItem?.is_service,
    }),
    variationLabel: formatVariantSnapshotLabel(orderItem?.variant_snapshot),
    thumbnailUrl: rawImagePath
      ? resolvePublicStorageUrl("listings", rawImagePath, storageBaseUrl)
      : null,
    href: canLink && listingId ? `/listings/${listingId}` : null,
    isDeleted,
  };
}

/**
 * Projects raw review + related rows into privacy-safe SellerReviewItem records.
 * - Never emits buyer_id, email, matric, phone, order_id, or order_code.
 * - Anonymous reviews preserve reviewed listing attribution while masking buyer identity.
 * - Multi-item orders without a direct review.listing_id show order-level item context
 *   without falsely claiming a single item was reviewed.
 */
export function buildSellerReviewViews(input: {
  reviews: RawSellerReviewRow[];
  profiles: RawReviewProfileRow[];
  orderItems: RawReviewOrderItemRow[];
  listings: RawReviewListingRow[];
  storageBaseUrl?: string | null;
}): SellerReviewItem[] {
  const storageBaseUrl = input.storageBaseUrl ?? null;

  const profileById = new Map<string, RawReviewProfileRow>();
  for (const p of input.profiles) {
    profileById.set(p.id, p);
  }

  const listingById = new Map<string, RawReviewListingRow>();
  for (const l of input.listings) {
    listingById.set(l.id, l);
  }

  const itemsByOrderId = new Map<string, RawReviewOrderItemRow[]>();
  for (const item of input.orderItems) {
    const arr = itemsByOrderId.get(item.order_id) ?? [];
    arr.push(item);
    itemsByOrderId.set(item.order_id, arr);
  }

  const result: SellerReviewItem[] = [];
  for (const r of input.reviews) {
    if (r.hidden) continue;

    const isAnonymous = Boolean(r.is_anonymous);
    const profile = isAnonymous ? null : (profileById.get(r.buyer_id) ?? null);
    const reviewerDisplayName = isAnonymous
      ? ANONYMOUS_REVIEWER_NAME
      : profile?.display_name?.trim() ||
        "UMS Buyer";
    const reviewerAvatarUrl = isAnonymous
      ? null
      : resolveMemberAvatarUrl(profile?.avatar_url, storageBaseUrl, r.buyer_id);

    const rawImages = Array.isArray(r.image_paths)
      ? r.image_paths.filter((p) => typeof p === "string" && p.trim().length > 0)
      : [];
    const hasVideo =
      typeof r.video_path === "string" && r.video_path.trim().length > 0;
    const media: ReviewMediaAttachment[] = [
      ...rawImages.map((_, index) => ({
        kind: "image" as const,
        url: buildReviewMediaProxyUrl({ reviewId: r.id, kind: "image", index }),
      })),
      ...(hasVideo
        ? [
            {
              kind: "video" as const,
              url: buildReviewMediaProxyUrl({ reviewId: r.id, kind: "video" }),
            },
          ]
        : []),
    ];

    const orderItems = r.order_id ? (itemsByOrderId.get(r.order_id) ?? []) : [];
    let reviewedListing: SellerReviewedListingInfo | null = null;
    let orderContextItems: SellerReviewedListingInfo[] = [];

    if (r.listing_id) {
      const matchingItem =
        orderItems.find((i) => i.listing_id === r.listing_id) ?? null;
      const listing = listingById.get(r.listing_id) ?? null;
      reviewedListing = buildListingInfo({
        listingId: r.listing_id,
        listing,
        orderItem: matchingItem,
        storageBaseUrl,
      });
    } else if (orderItems.length === 1) {
      const single = orderItems[0]!;
      const listing = single.listing_id
        ? (listingById.get(single.listing_id) ?? null)
        : null;
      reviewedListing = buildListingInfo({
        listingId: single.listing_id,
        listing,
        orderItem: single,
        storageBaseUrl,
      });
    } else if (orderItems.length > 1) {
      // Multi-item order without listing_id: show order-level purchased items without false attribution
      const seenKey = new Set<string>();
      orderContextItems = orderItems
        .map((item) =>
          buildListingInfo({
            listingId: item.listing_id,
            listing: item.listing_id ? (listingById.get(item.listing_id) ?? null) : null,
            orderItem: item,
            storageBaseUrl,
          })
        )
        .filter((info): info is SellerReviewedListingInfo => {
          if (!info) return false;
          const k = `${info.listingId ?? ""}|${info.title}|${info.variationLabel ?? ""}`;
          if (seenKey.has(k)) return false;
          seenKey.add(k);
          return true;
        });
    }

    result.push({
      id: r.id,
      rating: Math.max(1, Math.min(5, Number(r.rating ?? 5))),
      comment: r.comment ?? "",
      isAnonymous,
      reviewerDisplayName,
      reviewerAvatarUrl,
      isVerifiedPurchase: Boolean(r.order_id || !r.service_request_id),
      isVerifiedService: Boolean(r.service_request_id),
      isEdited: Boolean(r.edited_at),
      editedAt: r.edited_at ?? null,
      createdAt: r.created_at,
      sellerResponse: r.seller_response?.trim() ? r.seller_response : null,
      sellerRespondedAt: r.seller_responded_at ?? null,
      media,
      reviewedListing,
      orderContextItems,
    });
  }

  return result;
}

export function computeSellerReviewStats(
  reviews: Array<{ rating: number; sellerResponse: string | null }>
): SellerReviewStats {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
    5: 0,
    4: 0,
    3: 0,
    2: 0,
    1: 0,
  };
  let sum = 0;
  let repliedCount = 0;

  for (const r of reviews) {
    const star = Math.max(1, Math.min(5, Math.round(Number(r.rating)))) as
      | 1
      | 2
      | 3
      | 4
      | 5;
    distribution[star] += 1;
    sum += Number(r.rating);
    if (r.sellerResponse && r.sellerResponse.trim().length > 0) {
      repliedCount += 1;
    }
  }

  return {
    totalReviews: reviews.length,
    repliedCount,
    averageRating: reviews.length > 0 ? sum / reviews.length : null,
    distribution,
  };
}

export function filterSortPaginateSellerReviews(
  reviews: SellerReviewItem[],
  options: {
    tab: SellerReviewFilterTab;
    starFilter: number | null;
    sort: SellerReviewSortOption;
    page: number;
    pageSize?: number;
  }
): {
  items: SellerReviewItem[];
  totalFiltered: number;
  page: number;
  totalPages: number;
  startItem: number;
  endItem: number;
} {
  const pageSize = options.pageSize ?? 10;

  let filtered = reviews.filter((r) => {
    if (options.tab === "replied" && !r.sellerResponse) return false;
    if (
      options.starFilter !== null &&
      Math.round(r.rating) !== options.starFilter
    ) {
      return false;
    }
    return true;
  });

  filtered = [...filtered].sort((a, b) => {
    const aMs = Date.parse(a.createdAt) || 0;
    const bMs = Date.parse(b.createdAt) || 0;
    if (options.sort === "oldest") return aMs - bMs || a.id.localeCompare(b.id);
    if (options.sort === "highest") {
      return b.rating - a.rating || bMs - aMs || b.id.localeCompare(a.id);
    }
    if (options.sort === "lowest") {
      return a.rating - b.rating || bMs - aMs || b.id.localeCompare(a.id);
    }
    return bMs - aMs || b.id.localeCompare(a.id);
  });

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const page = Math.max(1, Math.min(options.page, totalPages));
  const startIdx = (page - 1) * pageSize;
  const items = filtered.slice(startIdx, startIdx + pageSize);

  return {
    items,
    totalFiltered,
    page,
    totalPages,
    startItem: totalFiltered === 0 ? 0 : startIdx + 1,
    endItem: Math.min(startIdx + pageSize, totalFiltered),
  };
}

export async function loadSellerReviewsDataset(
  service: SupabaseClient | null,
  sellerId: string,
  storageBaseUrl: string | null
): Promise<SellerReviewsDataset> {
  const emptyStats = computeSellerReviewStats([]);
  if (!service || !sellerId) {
    return {
      available: false,
      unavailableReason: "Review records are temporarily unavailable.",
      reviews: [],
      stats: emptyStats,
    };
  }

  const revRes = await readOrderPages<RawSellerReviewRow>(
    (start, end) =>
      service
        .from("reviews")
        .select(
          "id,listing_id,order_id,service_request_id,buyer_id,rating,comment,seller_response,seller_responded_at,hidden,is_anonymous,image_paths,video_path,edited_at,created_at",
          { count: "exact" }
        )
        .eq("seller_id", sellerId)
        .eq("hidden", false)
        .order("id", { ascending: true })
        .range(start, end),
    true
  );

  if (revRes.error || !revRes.data) {
    return {
      available: false,
      unavailableReason: "Unable to load verified seller reviews right now.",
      reviews: [],
      stats: emptyStats,
    };
  }

  const rawReviews = revRes.data;
  if (rawReviews.length === 0) {
    return {
      available: true,
      reviews: [],
      stats: emptyStats,
    };
  }

  // Only fetch buyer profiles for non-anonymous reviews (defense-in-depth privacy)
  const identifiedBuyerIds = Array.from(
    new Set(
      rawReviews
        .filter((r) => !r.is_anonymous && r.buyer_id)
        .map((r) => r.buyer_id)
    )
  );
  const orderIds = Array.from(
    new Set(
      rawReviews
        .map((r) => r.order_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const [profilesRes, orderItemsRes] = await Promise.all([
    identifiedBuyerIds.length > 0
      ? readOrderRelations<RawReviewProfileRow>(
          identifiedBuyerIds,
          (batch, start, end) =>
            service
              .from("public_profiles")
              .select("id,display_name,avatar_url", { count: "exact" })
              .in("id", batch)
              .order("id", { ascending: true })
              .range(start, end),
          true
        )
      : Promise.resolve({ data: [] as RawReviewProfileRow[], error: null }),
    orderIds.length > 0
      ? readOrderRelations<RawReviewOrderItemRow>(
          orderIds,
          (batch, start, end) =>
            service
              .from("order_items")
              .select(
                "order_id,listing_id,title_snapshot,variant_snapshot,image_path,is_food,is_service",
                { count: "exact" }
              )
              .in("order_id", batch)
              .order("id", { ascending: true })
              .range(start, end),
          true
        )
      : Promise.resolve({ data: [] as RawReviewOrderItemRow[], error: null }),
  ]);

  const orderItems = orderItemsRes.error ? [] : (orderItemsRes.data ?? []);
  const listingIds = Array.from(
    new Set([
      ...rawReviews
        .map((r) => r.listing_id)
        .filter((id): id is string => Boolean(id)),
      ...orderItems
        .map((i) => i.listing_id)
        .filter((id): id is string => Boolean(id)),
    ])
  );

  const listingsRes =
    listingIds.length > 0
      ? await readOrderRelations<RawReviewListingRow>(
          listingIds,
          (batch, start, end) =>
            service
              .from("listings")
              .select("id,title,kind,is_food,image_paths,status", {
                count: "exact",
              })
              .in("id", batch)
              .order("id", { ascending: true })
              .range(start, end),
          true
        )
      : { data: [] as RawReviewListingRow[], error: null };

  const reviews = buildSellerReviewViews({
    reviews: rawReviews,
    profiles: profilesRes.error ? [] : (profilesRes.data ?? []),
    orderItems,
    listings: listingsRes.error ? [] : (listingsRes.data ?? []),
    storageBaseUrl,
  }).sort(
    (a, b) =>
      (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) ||
      b.id.localeCompare(a.id)
  );

  return {
    available: true,
    reviews,
    stats: computeSellerReviewStats(reviews),
  };
}
