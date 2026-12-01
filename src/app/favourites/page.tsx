import type { Metadata } from "next";
import Link from "next/link";
import { Lock } from "lucide-react";
import {
  FavouritesClient,
  type UnavailableFavouriteItem,
} from "@/components/favourites/FavouritesClient";
import { resolvePublicStorageUrl } from "@/lib/format";
import { loadListingRatingAndSoldMap } from "@/lib/reviews/presentation";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import type { Listing, ListingType } from "@/types/marketplace";

export const metadata: Metadata = {
  title: "Favourites",
  description:
    "Your saved UMSKAL marketplace items, food, and student services.",
};

export const dynamic = "force-dynamic";

function mapDbKindToListingType(kind: string, isFood: boolean): ListingType {
  if (isFood) return "food";
  if (kind === "business") return "business";
  if (kind === "service") return "service";
  if (kind === "free") return "free";
  return "preloved";
}

export default async function FavouritesPage() {
  const session = await getSessionSummary();
  const userId = session.profile?.id ?? null;

  if (!session.isAuthenticated || !userId) {
    return (
      <div className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
        <section className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-8">
          <div className="flex items-start gap-3">
            <Lock
              className="mt-0.5 h-5 w-5 shrink-0 text-[#4E2A84]"
              aria-hidden="true"
            />
            <div>
              <h1 className="text-lg font-bold text-[#14121A]">
                Sign in to view your Favourites
              </h1>
              <p className="mt-1 text-sm text-[#6B6779]">
                Save campus items, food, and student services to find them
                quickly later.
              </p>
              <Link
                href="/login?next=%2Ffavourites"
                className="bu-press mt-4 inline-flex items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#381C63]"
              >
                Sign In with UMS Email
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const service = getServerServiceClient();
  const env = getPublicSupabaseEnv();
  const listings: Listing[] = [];
  const unavailable: UnavailableFavouriteItem[] = [];

  if (service) {
    const { data: favRows } = await service
      .from("favourites")
      .select("listing_id,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100);

    const favIds = ((favRows ?? []) as Array<{ listing_id: string }>).map(
      (f) => f.listing_id
    );

    if (favIds.length > 0) {
      const [listRes, varRes, catRes, areaRes] = await Promise.all([
        service
          .from("listings")
          .select(
            "id,title,description,kind,is_food,availability_mode,food_event_closed_at,preorder_close_at,pickup_window_start,pickup_window_end,category_id,collection_area_id,condition,price_sen,quantity,reserved_quantity,seller_id,image_paths,published_at,created_at,status"
          )
          .in("id", favIds),
        service
          .from("listing_variants")
          .select("listing_id,price_sen,quantity,reserved_quantity,active")
          .in("listing_id", favIds)
          .eq("active", true),
        service.from("categories").select("id,name"),
        service.from("collection_areas").select("id,name"),
      ]);

      const rawListings = (listRes.data ?? []) as Array<{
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
        status: string;
      }>;

      const publishedRaw = rawListings.filter((r) => r.status === "published");
      const sellerIds = Array.from(
        new Set(publishedRaw.map((r) => r.seller_id))
      );

      const [profRes, metricsMap] = await Promise.all([
        sellerIds.length > 0
          ? service
              .from("public_profiles")
              .select("id,display_name,faculty")
              .in("id", sellerIds)
          : Promise.resolve({ data: [] }),
        publishedRaw.length > 0
          ? loadListingRatingAndSoldMap(
              service,
              publishedRaw.map((r) => ({
                listingId: r.id,
                sellerId: r.seller_id,
              }))
            )
          : Promise.resolve(new Map()),
      ]);

      const variantsByListing = new Map<
        string,
        Array<{
          price_sen: number | null;
          quantity: number | null;
          reserved_quantity: number | null;
        }>
      >();
      for (const v of (varRes.data ?? []) as Array<{
        listing_id: string;
        price_sen: number | null;
        quantity: number | null;
        reserved_quantity: number | null;
      }>) {
        const arr = variantsByListing.get(v.listing_id) ?? [];
        arr.push(v);
        variantsByListing.set(v.listing_id, arr);
      }

      const catMap = new Map(
        ((catRes.data ?? []) as Array<{ id: string; name: string }>).map(
          (c) => [c.id, c.name]
        )
      );
      const areaMap = new Map(
        ((areaRes.data ?? []) as Array<{ id: string; name: string }>).map(
          (a) => [a.id, a.name]
        )
      );
      const sellerMap = new Map(
        (
          (profRes.data ?? []) as Array<{
            id: string;
            display_name: string | null;
            faculty: string | null;
          }>
        ).map((p) => [
          p.id,
          {
            name: p.display_name?.trim() || "UMS Student",
            faculty: p.faculty ?? null,
          },
        ])
      );

      const listingById = new Map(rawListings.map((r) => [r.id, r]));
      for (const id of favIds) {
        const r = listingById.get(id);
        if (!r) {
          unavailable.push({
            listingId: id,
            title: "Removed listing",
            imageUrl: null,
            statusLabel: "No longer listed",
          });
          continue;
        }

        const firstImg =
          Array.isArray(r.image_paths) && r.image_paths.length > 0
            ? r.image_paths[0]
            : null;
        const imageUrl = env
          ? resolvePublicStorageUrl("listings", firstImg, env.url)
          : null;

        if (r.status !== "published") {
          unavailable.push({
            listingId: r.id,
            title: r.title,
            imageUrl,
            statusLabel:
              r.status === "sold_out"
                ? "Sold out"
                : r.status === "draft"
                  ? "Unpublished"
                  : "No longer listed",
          });
          continue;
        }

        const seller = sellerMap.get(r.seller_id);
        const metrics = metricsMap.get(r.id);
        const activeVariants = variantsByListing.get(r.id) ?? [];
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
          const minPrice = Math.min(...prices);
          const maxPrice = Math.max(...prices);
          priceSen = minPrice;
          hasPriceRange = maxPrice > minPrice;
          if (r.kind !== "service") {
            availableStock = activeVariants.reduce(
              (sum, v) =>
                sum + Math.max(0, (v.quantity ?? 0) - (v.reserved_quantity ?? 0)),
              0
            );
          }
        }

        const imageUrls =
          env && Array.isArray(r.image_paths)
            ? r.image_paths
                .map((p) => resolvePublicStorageUrl("listings", p, env.url))
                .filter((u): u is string => Boolean(u))
            : [];

        const listingType = mapDbKindToListingType(r.kind, Boolean(r.is_food));

        listings.push({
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
          listingType,
          condition: r.condition ?? null,
          availableStock,
          foodSchedule: r.is_food
            ? {
                mode:
                  r.availability_mode === "pre_order"
                    ? "pre_order"
                    : "ready",
                cutoff: r.preorder_close_at,
                start: r.pickup_window_start,
                end: r.pickup_window_end,
                closedAt: r.food_event_closed_at,
              }
            : undefined,
          campusArea:
            (r.collection_area_id && areaMap.get(r.collection_area_id)) ||
            "UMSKAL, Labuan",
          sellerDisplayName: seller?.name ?? "UMS Student",
          sellerBadge: seller?.faculty || "Verified Student",
          sellerFaculty: seller?.faculty ?? null,
          imageUrl,
          imageUrls,
          imageAlt: r.title,
          createdAt: r.published_at || r.created_at,
          isDemo: false,
          salesCount: metrics?.totalSold ?? 0,
          rating: metrics?.effectiveRating ?? null,
          reviewCount: metrics?.effectiveReviewCount ?? 0,
          ratingSource: metrics?.ratingSource ?? "none",
        });
      }
    }
  }

  const canFavourite = Boolean(
    session.isAuthenticated && session.isEmailVerified
  );
  const canPurchase = Boolean(
    session.isAuthenticated &&
      session.isEmailVerified &&
      (session.profile?.status ?? "").toLowerCase() === "active"
  );

  return (
    <FavouritesClient
      initialListings={listings}
      initialUnavailable={unavailable}
      canFavourite={canFavourite}
      canPurchase={canPurchase}
      currentUserId={userId}
    />
  );
}
