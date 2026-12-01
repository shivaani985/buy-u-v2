import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  PublicStorefrontClient,
  type PublicStorefrontFreeItem,
  type PublicStorefrontListingCard,
} from "@/components/storefront/PublicStorefrontClient";
import { PublicStorefrontActions } from "@/components/storefront/PublicStorefrontActions";
import { StorefrontIdentityHeader } from "@/components/storefront/StorefrontIdentityHeader";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { isValidUuid } from "@/lib/disputes/validation";
import { foodAvailability } from "@/lib/food";
import { resolvePublicStorageUrl } from "@/lib/format";
import { computeRatingSummary } from "@/lib/marketplace/phase8";
import {
  sanitizePublicReviewRow,
  type PublicReviewItem,
} from "@/lib/reviews/presentation";
import { formatVariationOptionLabel } from "@/lib/seller/variations";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = {
  title: "Student Storefront",
  description: "Verified UMSKAL student storefront on Buy-U.",
};

export const dynamic = "force-dynamic";

export default async function PublicStorefrontPage({
  params,
}: {
  params: Promise<{ sellerId: string }>;
}) {
  const { sellerId } = await params;
  if (!isValidUuid(sellerId)) notFound();

  const session = await getSessionSummary();
  if (!session.isActiveMember && !session.isActiveAdmin) notFound();
  const service = getServerServiceClient();
  if (!service) notFound();

  const env = getPublicSupabaseEnv();
  const storageBase = env?.url ?? "";

  const [profRes, sfRes, listRes, freeRes, revRes, ordCountRes] =
    await Promise.all([
      service
        .from("public_profiles")
        .select("id,display_name,university_role,faculty,bio,status")
        .eq("id", sellerId)
        .maybeSingle(),
      service
        .from("storefronts")
        .select(
          "seller_id,shop_name,description,logo_path,banner_path,business_info,is_open"
        )
        .eq("seller_id", sellerId)
        .maybeSingle()
        .then(async (res) => {
          if (!res.error) return res;
          return service
            .from("storefronts")
            .select("seller_id,shop_name,description,logo_path")
            .eq("seller_id", sellerId)
            .maybeSingle();
        }),
      service
        .from("listings")
        .select(
          "id,title,kind,price_sen,quantity,reserved_quantity,status,image_paths,is_food,availability_mode,packaged_food_acknowledged,preorder_close_at,pickup_window_start,pickup_window_end,food_event_closed_at,has_variants,service_mode"
        )
        .eq("seller_id", sellerId)
        .eq("status", "published")
        .order("created_at", { ascending: false })
        .limit(60),
      service
        .from("free_notices")
        .select("id,title,condition,spot_id,status")
        .eq("contributor_id", sellerId)
        .eq("status", "active")
        .limit(20),
      service
        .from("reviews")
        .select(
          "id,buyer_id,listing_id,rating,comment,seller_response,order_id,service_request_id,hidden,is_anonymous,image_paths,video_path,edited_at,created_at"
        )
        .eq("seller_id", sellerId)
        .eq("hidden", false)
        .order("created_at", { ascending: false })
        .limit(50)
        .then(async (res) => {
          if (!res.error) return res;
          return service
            .from("reviews")
            .select(
              "id,listing_id,rating,comment,seller_response,hidden,is_anonymous,created_at"
            )
            .eq("seller_id", sellerId)
            .eq("hidden", false)
            .order("created_at", { ascending: false })
            .limit(50);
        }),
      service
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("seller_id", sellerId)
        .eq("status", "completed")
        .not("paid_at", "is", null),
    ]);

  if (!profRes.data) notFound();

  const prof = profRes.data as {
    id: string;
    display_name: string | null;
    university_role: string;
    faculty: string | null;
    bio: string | null;
    status: string;
  };
  const sf = sfRes.data as {
    shop_name: string | null;
    description: string | null;
    logo_path?: string | null;
    banner_path?: string | null;
    business_info?: string | null;
    is_open?: boolean | null;
  } | null;

  const storeName =
    sf?.shop_name?.trim() ||
    prof.display_name ||
    "UMS Student Store";
  const bannerUrl =
    sf?.banner_path && storageBase
      ? resolvePublicStorageUrl("listings", sf.banner_path, storageBase)
      : null;
  const logoUrl =
    sf?.logo_path && storageBase
      ? resolvePublicStorageUrl("listings", sf.logo_path, storageBase)
      : null;

  type RawListingRow = {
    id: string;
    title: string;
    kind: string;
    price_sen: number;
    quantity: number;
    reserved_quantity: number;
    status: string;
    image_paths?: string[] | null;
    is_food?: boolean | null;
    availability_mode?: string | null;
    packaged_food_acknowledged?: boolean | null;
    preorder_close_at?: string | null;
    pickup_window_start?: string | null;
    pickup_window_end?: string | null;
    food_event_closed_at?: string | null;
    has_variants?: boolean | null;
    service_mode?: string | null;
  };

  const rawListings = ((listRes.data ?? []) as RawListingRow[]).filter(
    (l) => l.kind !== "free"
  );

  // Batch-load active variants for variant-enabled listings to show accurate price ranges & stock
  const variantListingIds = rawListings
    .filter((l) => Boolean(l.has_variants))
    .map((l) => l.id);

  const variantStatsByListing = new Map<
    string,
    { minPrice: number; maxPrice: number; activeStock: number }
  >();
  if (variantListingIds.length > 0) {
    const { data: varRows } = await service
      .from("listing_variants")
      .select("listing_id,price_sen,quantity,reserved_quantity,active")
      .in("listing_id", variantListingIds)
      .eq("active", true);

    for (const v of (varRows ?? []) as Array<{
      listing_id: string;
      price_sen: number;
      quantity: number;
      reserved_quantity: number;
      active: boolean;
    }>) {
      const avail = Math.max(
        0,
        Number(v.quantity ?? 0) - Number(v.reserved_quantity ?? 0)
      );
      const price = Number(v.price_sen ?? 0);
      const prev = variantStatsByListing.get(v.listing_id);
      if (!prev) {
        variantStatsByListing.set(v.listing_id, {
          minPrice: price,
          maxPrice: price,
          activeStock: avail,
        });
      } else {
        prev.minPrice = Math.min(prev.minPrice, price);
        prev.maxPrice = Math.max(prev.maxPrice, price);
        prev.activeStock += avail;
      }
    }
  }

  const now = new Date();
  const mappedListings: PublicStorefrontListingCard[] = rawListings.map((l) => {
    const isService = l.kind === "service";
    const isFood = Boolean(l.is_food);
    const vStat = l.has_variants ? variantStatsByListing.get(l.id) : undefined;
    const availStock = vStat
      ? vStat.activeStock
      : Math.max(0, Number(l.quantity ?? 0) - Number(l.reserved_quantity ?? 0));
    const minPriceSen = vStat ? vStat.minPrice : Number(l.price_sen ?? 0);
    const maxPriceSen = vStat ? vStat.maxPrice : minPriceSen;

    let availabilityLabel = "Available";
    let availabilityTone: PublicStorefrontListingCard["availabilityTone"] =
      "success";
    let isUnavailable = false;

    if (isService) {
      availabilityLabel = "Service Active";
      availabilityTone = "info";
    } else if (isFood) {
      const foodStatus = foodAvailability(
        {
          availabilityMode: l.availability_mode ?? null,
          packagedAcknowledged: Boolean(l.packaged_food_acknowledged),
          closedAt: l.food_event_closed_at ?? null,
          preorderCloseAt: l.preorder_close_at ?? null,
          pickupWindowStart: l.pickup_window_start ?? null,
          pickupWindowEnd: l.pickup_window_end ?? null,
        },
        vStat ? vStat.activeStock : Number(l.quantity ?? 0),
        vStat ? 0 : Number(l.reserved_quantity ?? 0),
        now.getTime()
      );
      availabilityLabel = foodStatus;
      if (foodStatus === "Pre-order Open") {
        availabilityTone = "info";
      } else if (
        foodStatus === "Pre-order Closed" ||
        foodStatus === "Temporarily Unavailable"
      ) {
        availabilityTone = "neutral";
        isUnavailable = true;
      } else if (foodStatus === "Sold Out") {
        availabilityTone = "danger";
        isUnavailable = true;
      } else {
        availabilityTone = "success";
      }
    } else if (availStock <= 0) {
      availabilityLabel = "Out of Stock";
      availabilityTone = "danger";
      isUnavailable = true;
    } else {
      availabilityLabel = `${availStock} in stock`;
      availabilityTone = "success";
    }

    const firstImg = Array.isArray(l.image_paths) ? l.image_paths[0] : null;
    return {
      id: l.id,
      title: l.title,
      kind: l.kind,
      isFood,
      isService,
      serviceMode: l.service_mode ?? null,
      imageUrl: resolvePublicStorageUrl("listings", firstImg, storageBase),
      minPriceSen,
      maxPriceSen,
      hasPriceRange: maxPriceSen > minPriceSen,
      availabilityLabel,
      availabilityTone,
      isUnavailable,
    };
  });

  const products = mappedListings.filter((l) => !l.isService);
  const services = mappedListings.filter((l) => l.isService);
  const freeItems = (freeRes.data ?? []) as PublicStorefrontFreeItem[];

  const rawReviews = (revRes.data ?? []) as Array<{
    id: string;
    buyer_id?: string | null;
    listing_id?: string | null;
    rating: number;
    comment: string | null;
    seller_response?: string | null;
    order_id?: string | null;
    service_request_id?: string | null;
    hidden: boolean;
    is_anonymous?: boolean | null;
    image_paths?: string[] | null;
    video_path?: string | null;
    edited_at?: string | null;
    created_at: string;
  }>;
  const ratingSummary = computeRatingSummary(rawReviews);

  const reviewerIds = Array.from(
    new Set(
      rawReviews.flatMap((r) => (!r.is_anonymous && r.buyer_id ? [r.buyer_id] : []))
    )
  );
  const reviewOrderIds = Array.from(
    new Set(
      rawReviews.flatMap((r) => (!r.is_anonymous && r.order_id ? [r.order_id] : []))
    )
  );

  const [revProfilesRes, revOrderItemsRes] = await Promise.all([
    reviewerIds.length > 0
      ? service
          .from("public_profiles")
          .select("id,display_name,avatar_url")
          .in("id", reviewerIds)
      : Promise.resolve({ data: [] }),
    reviewOrderIds.length > 0
      ? service
          .from("order_items")
          .select("order_id,listing_id,variant_snapshot")
          .in("order_id", reviewOrderIds)
      : Promise.resolve({ data: [] }),
  ]);

  const revProfileMap = new Map<
    string,
    {
      display_name: string | null;
      avatar_url: string | null;
    }
  >();
  for (const p of (revProfilesRes.data ?? []) as Array<{
    id: string;
    display_name: string | null;
    avatar_url: string | null;
  }>) {
    revProfileMap.set(p.id, p);
  }

  const revVariantMap = new Map<string, string>();
  for (const oi of (revOrderItemsRes.data ?? []) as Array<{
    order_id: string;
    listing_id: string | null;
    variant_snapshot?: Record<string, string> | null;
  }>) {
    if (
      oi.variant_snapshot &&
      typeof oi.variant_snapshot === "object" &&
      Object.keys(oi.variant_snapshot).length > 0
    ) {
      revVariantMap.set(
        `${oi.order_id}:${oi.listing_id ?? ""}`,
        formatVariationOptionLabel(oi.variant_snapshot)
      );
    }
  }

  const reviews: PublicReviewItem[] = rawReviews
    .map((r) =>
      sanitizePublicReviewRow({
        review: {
          ...r,
          listing_id: r.listing_id ?? null,
          buyer_id: r.buyer_id ?? "",
        },
        profile:
          !r.is_anonymous && r.buyer_id
            ? revProfileMap.get(r.buyer_id) ?? null
            : null,
        purchasedVariantLabel: r.order_id
          ? revVariantMap.get(`${r.order_id}:${r.listing_id ?? ""}`) ?? null
          : null,
        viewerUserId: session.profile?.id ?? null,
        storageBaseUrl: storageBase,
      })
    )
    .filter((r): r is PublicReviewItem => r !== null);

  let isBlocked = false;
  if (session.profile?.id && session.profile.id !== sellerId) {
    const { data: bRow } = await service
      .from("member_blocks")
      .select("blocked_id")
      .eq("blocker_id", session.profile.id)
      .eq("blocked_id", sellerId)
      .maybeSingle();
    isBlocked = Boolean(bRow);
  }

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Full-width Storefront Identity Hero (shared component with Editor Preview) */}
      <StorefrontIdentityHeader
        variant="public"
        shopName={storeName}
        description={
          sf?.description ||
          prof.bio ||
          "Campus student seller at Universiti Malaysia Sabah (UMSKAL)."
        }
        businessInfo={sf?.business_info ?? null}
        logoUrl={logoUrl}
        bannerUrl={bannerUrl}
        isVerifiedStudent={prof.university_role === "student"}
        faculty={prof.faculty}
        isOpen={sf?.is_open !== false}
        averageRating={ratingSummary.averageRating}
        reviewCount={ratingSummary.totalReviews}
        completedOrdersCount={ordCountRes.count ?? 0}
        campusLabel="UMSKAL Campus"
        actions={
          <PublicStorefrontActions
            sellerId={sellerId}
            sellerName={storeName}
            initialBlocked={isBlocked}
            canInteract={Boolean(
              evaluateBuyerEligibility(session).eligible &&
                session.profile?.id &&
                session.profile.id !== sellerId
            )}
          />
        }
      />

      {/* Summary Strip + Tabbed Content (Products, Services, Free Items, Reviews) */}
      <PublicStorefrontClient
        products={products}
        services={services}
        freeItems={freeItems}
        reviews={reviews}
        campusLabel="UMSKAL Campus"
      />
    </div>
  );
}
