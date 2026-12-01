import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { ListingViewTracker } from "@/components/listings/ListingViewTracker";
import {
  ProductDetailClient,
  type WriteReviewOrderContext,
} from "@/components/listings/ProductDetailClient";
import { MarketplaceListingCard } from "@/components/marketplace/MarketplaceListingCard";
import { DataSourceBanner } from "@/components/shared/DataSourceBanner";
import { getProductDetailData } from "@/lib/buyer/data";
import { isValidUuid } from "@/lib/buyer/validation";
import { resolvePublicStorageUrl } from "@/lib/format";
import { isBlockingRefundStatus } from "@/lib/orders/lifecycle";
import {
  loadListingRatingAndSoldMap,
  sanitizePublicReviewRow,
  type ListingRatingAndSoldMetrics,
  type PublicReviewItem,
} from "@/lib/reviews/presentation";
import { formatVariationOptionLabel } from "@/lib/seller/variations";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import type { Listing, ListingType } from "@/types/marketplace";

interface ListingDetailPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ demo?: string; variant?: string; prevVariant?: string }>;
}

function isFoodPreorderOpen(closedAt: string | null, cutoff: string | null): boolean {
  if (closedAt) return false;
  const cutoffMs = Date.parse(cutoff ?? "");
  return Number.isFinite(cutoffMs) && cutoffMs > Date.now();
}

export async function generateMetadata({
  params,
  searchParams,
}: ListingDetailPageProps): Promise<Metadata> {
  const [{ slug }, sp, session] = await Promise.all([
    params,
    searchParams,
    getSessionSummary(),
  ]);
  const result = await getProductDetailData(slug, session, {
    useDemo: sp.demo === "1",
  });
  if (!result.data) {
    return { title: "Listing Details" };
  }
  return {
    title: result.data.title,
    description: result.data.description,
  };
}

export default async function ListingDetailPage({
  params,
  searchParams,
}: ListingDetailPageProps) {
  const [{ slug }, sp, session] = await Promise.all([
    params,
    searchParams,
    getSessionSummary(),
  ]);
  const useDemo = sp.demo === "1";
  const result = await getProductDetailData(slug, session, { useDemo });

  if (
    result.source === "error" ||
    result.source === "auth_required" ||
    result.source === "restricted"
  ) {
    return (
      <div className="bori-container py-8">
        <Link
          href="/marketplace"
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-[#14121A] transition hover:text-[#4E2A84]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Marketplace</span>
        </Link>
        <DataSourceBanner
          source={result.source}
          notice={result.notice}
          errorCode={result.errorCode}
          demoHref="/marketplace?demo=1"
          liveHref="/marketplace"
        />
      </div>
    );
  }

  if (!result.data) {
    notFound();
  }

  const product = result.data;
  if (product.isFreeNotice && !product.isDemo) {
    redirect(`/free-items?post=${product.id}#post-${product.id}`);
  }

  const viewerUserId = session.profile?.id ?? null;
  let listingReviews: PublicReviewItem[] = [];
  let ratingMetrics: ListingRatingAndSoldMetrics = {
    listingRatingSummary: {
      averageRating: null,
      totalReviews: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    },
    shopRatingSummary: {
      averageRating: null,
      totalReviews: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    },
    effectiveRating: null,
    effectiveReviewCount: 0,
    ratingSource: "none",
    totalSold: 0,
  };
  let writeReviewOrder: WriteReviewOrderContext | null = null;

  if (!product.isDemo && product.seller.sellerId) {
    const service = getServerServiceClient();
    const supabase = await createSupabaseServerClient();
    const db = service ?? supabase;
    const env = getPublicSupabaseEnv();

    if (db) {
      const [metricsMap, rawRevRes] = await Promise.all([
        service
          ? loadListingRatingAndSoldMap(service, [
              { listingId: product.id, sellerId: product.seller.sellerId },
            ])
          : Promise.resolve(new Map<string, ListingRatingAndSoldMetrics>()),
        (service
          ? service
              .from("reviews")
              .select(
                "id,order_id,listing_id,service_request_id,buyer_id,rating,comment,seller_response,hidden,is_anonymous,image_paths,video_path,edited_at,created_at"
              )
              .eq("listing_id", product.id)
              .eq("hidden", false)
              .order("created_at", { ascending: false })
              .limit(50)
          : Promise.resolve({ data: null, error: true })
        ).then(async (res) => {
          if (!res.error) return res;
          return db
            .from("reviews")
            .select("id,listing_id,rating,comment,seller_response,hidden,is_anonymous,created_at")
            .eq("listing_id", product.id)
            .eq("hidden", false)
            .order("created_at", { ascending: false })
            .limit(50);
        }),
      ]);

      const resolvedMetrics = metricsMap.get(product.id);
      if (resolvedMetrics) {
        ratingMetrics = resolvedMetrics;
      }

      const rawReviews = (rawRevRes.data ?? []) as Array<{
        id: string;
        order_id?: string | null;
        listing_id: string | null;
        service_request_id?: string | null;
        buyer_id?: string | null;
        rating: number;
        comment: string | null;
        seller_response?: string | null;
        hidden?: boolean | null;
        is_anonymous?: boolean | null;
        image_paths?: string[] | null;
        video_path?: string | null;
        edited_at?: string | null;
        created_at: string;
      }>;

      const buyerIds = Array.from(
        new Set(
          rawReviews
            .filter((r) => !r.is_anonymous && r.buyer_id)
            .map((r) => r.buyer_id!)
        )
      );
      const reviewOrderIds = Array.from(
        new Set(rawReviews.flatMap((r) => !r.is_anonymous && r.order_id ? [r.order_id] : []))
      );

      const [profilesRes, orderItemsRes, viewerOrdersRes] = await Promise.all([
        service && buyerIds.length > 0
          ? service
              .from("public_profiles")
              .select("id,display_name,avatar_url")
              .in("id", buyerIds)
          : Promise.resolve({ data: [] }),
        reviewOrderIds.length > 0
          ? db
              .from("order_items")
              .select("order_id,listing_id,variant_snapshot")
              .in("order_id", reviewOrderIds)
              .eq("listing_id", product.id)
          : Promise.resolve({ data: [] }),
        service &&
        viewerUserId &&
        result.buyerEligibility.eligible &&
        viewerUserId !== product.seller.sellerId
          ? service
              .from("order_items")
              .select(
                "id,order_id,listing_id,title_snapshot,variant_snapshot,image_path,is_service,orders!inner(id,order_code,buyer_id,status,paid_at,completed_at)"
              )
              .eq("listing_id", product.id)
              .eq("orders.buyer_id", viewerUserId)
              .eq("orders.status", "completed")
              .limit(10)
          : Promise.resolve({ data: [] }),
      ]);

      const profileMap = new Map<
        string,
        { display_name: string | null;  avatar_url: string | null }
      >();
      for (const p of (profilesRes.data ?? []) as Array<{
        id: string;
        display_name: string | null;
        avatar_url: string | null;
      }>) {
        profileMap.set(p.id, p);
      }

      const variantByOrder = new Map<string, string>();
      for (const oi of (orderItemsRes.data ?? []) as Array<{
        order_id: string;
        variant_snapshot?: Record<string, string> | null;
      }>) {
        if (
          oi.variant_snapshot &&
          typeof oi.variant_snapshot === "object" &&
          Object.keys(oi.variant_snapshot).length > 0
        ) {
          variantByOrder.set(oi.order_id, formatVariationOptionLabel(oi.variant_snapshot));
        }
      }

      listingReviews = rawReviews
        .map((r) =>
          sanitizePublicReviewRow({
            review: {
              ...r,
              buyer_id: r.buyer_id ?? "",
            },
            profile:
              !r.is_anonymous && r.buyer_id ? profileMap.get(r.buyer_id) ?? null : null,
            purchasedVariantLabel: r.order_id ? variantByOrder.get(r.order_id) ?? null : null,
            viewerUserId,
            storageBaseUrl: env?.url,
          })
        )
        .filter((r): r is PublicReviewItem => r !== null);

      // Check whether the current buyer has a completed verified order for this listing with no review yet
      const candidateItems = (viewerOrdersRes.data ?? []) as Array<{
        id: string;
        order_id: string;
        listing_id: string | null;
        title_snapshot: string;
        variant_snapshot?: Record<string, string> | null;
        is_service?: boolean | null;
        orders: { id: string; order_code: string; paid_at: string | null } | Array<{ id: string; order_code: string; paid_at: string | null }>;
      }>;

      if (service && candidateItems.length > 0) {
        const candOrderIds = Array.from(new Set(candidateItems.map((c) => c.order_id)));
        const [existingRevs, refundsRes, disputesRes] = await Promise.all([
          service
            .from("reviews")
            .select("order_id,listing_id")
            .eq("buyer_id", viewerUserId!)
            .eq("listing_id", product.id)
            .in("order_id", candOrderIds),
          service
            .from("order_refunds")
            .select("order_id,refund_type,status")
            .in("order_id", candOrderIds),
          service
            .from("order_disputes")
            .select("order_id,status,refund_execution_status")
            .in("order_id", candOrderIds),
        ]);

        const reviewedOrders = new Set(
          ((existingRevs.data ?? []) as Array<{ order_id: string | null }>)
            .map((r) => r.order_id)
            .filter((id): id is string => Boolean(id))
        );
        const blockedOrders = new Set<string>();
        for (const rf of (refundsRes.data ?? []) as Array<{
          order_id: string;
          refund_type: string;
          status: string;
        }>) {
          if (
            (rf.refund_type === "full_refund" && rf.status === "succeeded") ||
            isBlockingRefundStatus(rf.status)
          ) {
            blockedOrders.add(rf.order_id);
          }
        }
        for (const dp of (disputesRes.data ?? []) as Array<{
          order_id: string;
          status: string;
          refund_execution_status?: string | null;
        }>) {
          if (
            ["open", "under_review"].includes(dp.status) ||
            ["pending_execution", "failed"].includes(dp.refund_execution_status ?? "")
          ) {
            blockedOrders.add(dp.order_id);
          }
        }

        const eligibleCandidate = candidateItems.find((c) => {
          const ord = Array.isArray(c.orders) ? c.orders[0] : c.orders;
          return Boolean(ord?.paid_at) && !reviewedOrders.has(c.order_id) && !blockedOrders.has(c.order_id);
        });

        if (eligibleCandidate) {
          const ord = Array.isArray(eligibleCandidate.orders)
            ? eligibleCandidate.orders[0]
            : eligibleCandidate.orders;
          const vLabel =
            eligibleCandidate.variant_snapshot &&
            typeof eligibleCandidate.variant_snapshot === "object" &&
            Object.keys(eligibleCandidate.variant_snapshot).length > 0
              ? formatVariationOptionLabel(eligibleCandidate.variant_snapshot)
              : null;
          writeReviewOrder = {
            orderId: eligibleCandidate.order_id,
            orderCode: ord?.order_code ?? "",
            listingId: product.id,
            itemTitle: eligibleCandidate.title_snapshot || product.title,
            variantLabel: vLabel,
            imageUrl: product.imageUrls[0] ?? null,
            isService: Boolean(eligibleCandidate.is_service),
          };
        }
      }
    }
  }

  // Load up to 4 other published listings from the same seller ("More from this store")
  const moreFromStore: Listing[] = [];
  const moreFromStoreFavIds = new Set<string>();
  const storeService = getServerServiceClient();
  const storeEnv = getPublicSupabaseEnv();
  if (storeService && !product.isDemo && product.seller.sellerId) {
    const { data: siblingRows } = await storeService
      .from("listings")
      .select(
        "id,title,description,kind,is_food,availability_mode,food_event_closed_at,preorder_close_at,pickup_window_start,pickup_window_end,category_id,collection_area_id,condition,price_sen,quantity,reserved_quantity,seller_id,image_paths,published_at,created_at"
      )
      .eq("seller_id", product.seller.sellerId)
      .eq("status", "published")
      .neq("id", product.id)
      .neq("kind", "free")
      .order("published_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(24);

    const siblings = (siblingRows ?? []) as Array<{
      id: string;
      title: string;
      description: string | null;
      kind: string;
      is_food: boolean | null;
      availability_mode: string | null;
      food_event_closed_at: string | null;
      preorder_close_at: string | null;
      pickup_window_start: string | null;
      pickup_window_end: string | null;
      category_id: string;
      collection_area_id: string | null;
      condition: string | null;
      price_sen: number | null;
      quantity: number | null;
      reserved_quantity: number | null;
      seller_id: string;
      image_paths: string[] | null;
      published_at: string | null;
      created_at: string;
    }>;

    if (siblings.length > 0) {
      const siblingIds = siblings.map((s) => s.id);
      const [sibVarRes, sibCatRes, sibAreaRes, sibMetricsMap, sibFavRes] =
        await Promise.all([
          storeService
            .from("listing_variants")
            .select("listing_id,price_sen,quantity,reserved_quantity,active")
            .in("listing_id", siblingIds)
            .eq("active", true),
          storeService.from("categories").select("id,name"),
          storeService.from("collection_areas").select("id,name"),
          loadListingRatingAndSoldMap(
            storeService,
            siblings.map((s) => ({ listingId: s.id, sellerId: s.seller_id }))
          ),
          session.profile?.id
            ? storeService
                .from("favourites")
                .select("listing_id")
                .eq("user_id", session.profile.id)
                .in("listing_id", siblingIds)
            : Promise.resolve({ data: [] }),
        ]);

      for (const f of (sibFavRes.data ?? []) as Array<{ listing_id: string }>) {
        moreFromStoreFavIds.add(f.listing_id);
      }

      const sibVarMap = new Map<
        string,
        Array<{
          price_sen: number | null;
          quantity: number | null;
          reserved_quantity: number | null;
        }>
      >();
      for (const v of (sibVarRes.data ?? []) as Array<{
        listing_id: string;
        price_sen: number | null;
        quantity: number | null;
        reserved_quantity: number | null;
      }>) {
        const arr = sibVarMap.get(v.listing_id) ?? [];
        arr.push(v);
        sibVarMap.set(v.listing_id, arr);
      }

      const catMap = new Map(
        ((sibCatRes.data ?? []) as Array<{ id: string; name: string }>).map(
          (c) => [c.id, c.name]
        )
      );
      const areaMap = new Map(
        ((sibAreaRes.data ?? []) as Array<{ id: string; name: string }>).map(
          (a) => [a.id, a.name]
        )
      );

      for (const r of siblings) {
        if (moreFromStore.length >= 4) break;
        if (
          r.is_food &&
          r.availability_mode === "pre_order" &&
          !isFoodPreorderOpen(r.food_event_closed_at, r.preorder_close_at)
        ) {
          continue;
        }
        const firstImg =
          Array.isArray(r.image_paths) && r.image_paths.length > 0
            ? r.image_paths[0]
            : null;
        const imageUrl = storeEnv
          ? resolvePublicStorageUrl("listings", firstImg, storeEnv.url)
          : null;
        const imageUrls =
          storeEnv && Array.isArray(r.image_paths)
            ? r.image_paths
                .map((p) => resolvePublicStorageUrl("listings", p, storeEnv.url))
                .filter((u): u is string => Boolean(u))
            : [];

        const activeVariants = sibVarMap.get(r.id) ?? [];
        const hasVariants = activeVariants.length > 0;
        const basePriceSen = r.price_sen ?? 0;
        let priceSen = basePriceSen;
        let hasPriceRange = false;
        let availableStock: number | null =
          r.kind === "service"
            ? null
            : Math.max(0, (r.quantity ?? 1) - (r.reserved_quantity ?? 0));

        if (hasVariants) {
          const prices = activeVariants.map((v) =>
            typeof v.price_sen === "number" && v.price_sen >= 0
              ? v.price_sen
              : basePriceSen
          );
          priceSen = Math.min(...prices);
          hasPriceRange = Math.max(...prices) > priceSen;
          if (r.kind !== "service") {
            availableStock = activeVariants.reduce(
              (sum, v) =>
                sum + Math.max(0, (v.quantity ?? 0) - (v.reserved_quantity ?? 0)),
              0
            );
          }
        }

        if (r.kind !== "service" && availableStock !== null && availableStock <= 0) {
          continue;
        }

        const lType: ListingType = r.is_food
          ? "food"
          : r.kind === "business"
            ? "business"
            : r.kind === "service"
              ? "service"
              : "preloved";
        const m = sibMetricsMap.get(r.id);

        moreFromStore.push({
          id: r.id,
          slug: r.id,
          sellerId: r.seller_id,
          title: r.title,
          description: r.description ?? "",
          priceSen,
          hasPriceRange,
          hasVariants,
          categoryId: r.category_id,
          categoryName: catMap.get(r.category_id) ?? "Campus",
          listingType: lType,
          condition: r.condition ?? null,
          availableStock,
          foodSchedule: r.is_food
            ? {
                mode:
                  r.availability_mode === "pre_order" ? "pre_order" : "ready",
                cutoff: r.preorder_close_at,
                start: r.pickup_window_start,
                end: r.pickup_window_end,
                closedAt: r.food_event_closed_at,
              }
            : undefined,
          campusArea:
            (r.collection_area_id && areaMap.get(r.collection_area_id)) ||
            "UMSKAL, Labuan",
          sellerDisplayName: product.seller.displayName,
          sellerBadge: product.seller.badge,
          sellerFaculty: product.seller.faculty ?? null,
          imageUrl,
          imageUrls,
          imageAlt: r.title,
          createdAt: r.published_at || r.created_at,
          isDemo: false,
          salesCount: m?.totalSold ?? 0,
          rating: m?.effectiveRating ?? null,
          reviewCount: m?.effectiveReviewCount ?? 0,
          ratingSource: m?.ratingSource ?? "none",
        });
      }
    }
  }

  const preselectedVariantId =
    sp.variant && isValidUuid(sp.variant) ? sp.variant : null;
  const prevVariantLabel =
    typeof sp.prevVariant === "string" && sp.prevVariant.trim()
      ? sp.prevVariant.trim().slice(0, 80)
      : null;
  const canFavouriteStoreItems = Boolean(
    session.isAuthenticated && session.isEmailVerified
  );
  const canPurchaseStoreItems = result.buyerEligibility.eligible;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-6 lg:px-8">
        {result.notice ? (
          <div className="mb-4">
            <DataSourceBanner
              source={result.source}
              notice={result.notice}
              demoHref={`/listings/${encodeURIComponent(slug)}?demo=1`}
              liveHref={`/listings/${encodeURIComponent(slug)}`}
            />
          </div>
        ) : null}

        {!product.isDemo && session.isAuthenticated ? (
          <ListingViewTracker listingId={product.id} />
        ) : null}

        <ProductDetailClient
          product={product}
          buyerEligibility={result.buyerEligibility}
          ratingMetrics={ratingMetrics}
          listingReviews={listingReviews}
          preselectedVariantId={preselectedVariantId}
          prevVariantLabel={prevVariantLabel}
          writeReviewOrder={writeReviewOrder}
        />

        {moreFromStore.length > 0 ? (
          <section
            aria-labelledby="more-from-store-heading"
            className="mt-6 pb-8"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2
                id="more-from-store-heading"
                className="text-[18px] font-bold tracking-[-0.015em] text-[#14121A]"
              >
                More from this store
              </h2>
              {product.seller.sellerId ? (
                <Link
                  href={`/store/${encodeURIComponent(product.seller.sellerId)}`}
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
                >
                  <span>View Storefront</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
              {moreFromStore.map((item) => (
                <MarketplaceListingCard
                  key={item.id}
                  listing={item}
                  isFavourited={moreFromStoreFavIds.has(item.id)}
                  canFavourite={canFavouriteStoreItems}
                  canPurchase={canPurchaseStoreItems}
                  currentUserId={session.profile?.id ?? null}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
