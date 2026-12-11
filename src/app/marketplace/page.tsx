import type { Metadata } from "next";
import { cookies } from "next/headers";
import { MarketplaceShell } from "@/components/marketplace/MarketplaceShell";
import { DataSourceBanner } from "@/components/shared/DataSourceBanner";
import {
  getCategories,
  getCollectionAreas,
  getListings,
} from "@/lib/catalog";
import {
  IN_STOCK_PREF_COOKIE,
  resolveMarketplaceInStock,
} from "@/lib/marketplace/in-stock";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";
import type { ListingType, MarketplaceSort } from "@/types/marketplace";

export const metadata: Metadata = {
  title: "Marketplace",
  description:
    "Buy, sell, and support your campus community — from student businesses and pre-loved items to food and campus services.",
};

const VALID_TYPES = new Set<ListingType>([
  "preloved",
  "business",
  "food",
  "service",
  "free",
]);

const VALID_SORTS = new Set<MarketplaceSort>([
  "latest",
  "price_asc",
  "price_desc",
]);

interface MarketplacePageProps {
  searchParams: Promise<{
    q?: string;
    category?: string;
    type?: string;
    minPrice?: string;
    maxPrice?: string;
    condition?: string;
    availability?: string;
    area?: string;
    minRating?: string;
    serviceMode?: string;
    inStock?: string;
    sort?: string;
    demo?: string;
  }>;
}

export default async function MarketplacePage({
  searchParams,
}: MarketplacePageProps) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q : "";
  const category = typeof params.category === "string" ? params.category : "";
  const rawType = typeof params.type === "string" ? params.type : "all";
  const type: ListingType | "all" = VALID_TYPES.has(rawType as ListingType)
    ? (rawType as ListingType)
    : "all";
  const minPriceStr =
    typeof params.minPrice === "string" ? params.minPrice : "";
  const maxPriceStr =
    typeof params.maxPrice === "string" ? params.maxPrice : "";
  const condition = typeof params.condition === "string" ? params.condition : "";
  const rawAvail =
    typeof params.availability === "string" ? params.availability : "";
  const availability: "in_stock" | "pre_order" | "" =
    rawAvail === "in_stock" || rawAvail === "pre_order" ? rawAvail : "";
  const collectionArea = typeof params.area === "string" ? params.area : "";
  const minRatingNum =
    typeof params.minRating === "string" && Number.isFinite(Number(params.minRating))
      ? Math.max(0, Math.min(5, Math.floor(Number(params.minRating))))
      : 0;
  const serviceMode =
    typeof params.serviceMode === "string" ? params.serviceMode : "";
  const rawInStock = typeof params.inStock === "string" ? params.inStock : null;
  const rawSort = typeof params.sort === "string" ? params.sort : "latest";
  const sort: MarketplaceSort = VALID_SORTS.has(rawSort as MarketplaceSort)
    ? (rawSort as MarketplaceSort)
    : "latest";
  const useDemo = params.demo === "1";

  const cookieStore = await cookies();
  const inStockCookie = cookieStore.get(IN_STOCK_PREF_COOKIE)?.value ?? null;

  const sessionPromise = getSessionSummary();
  const favouritesPromise = sessionPromise.then(async (session) => {
    if (useDemo || !session.isActiveMember || !session.profile?.id) return [];
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data } = await supabase
      .from("favourites")
      .select("listing_id")
      .eq("user_id", session.profile.id);
    return ((data ?? []) as { listing_id: string }[]).map((row) => row.listing_id);
  });

  const [session, categoriesResult, collectionAreas, listingsResult, favouriteIds] =
    await Promise.all([
      sessionPromise,
      getCategories({ useDemo }),
      getCollectionAreas({ useDemo }),
      getListings({
        excludeFree: type !== "free",
        useDemo,
      }),
      favouritesPromise,
    ]);

  const inStock = resolveMarketplaceInStock({
    urlParam: rawInStock,
    cookieValue: inStockCookie,
    userId: session.profile?.id ?? null,
  });

  return (
    <div className="min-h-screen bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1440px] px-4 pt-3 pb-14 sm:px-5 lg:px-6">
        <section className="relative mb-5 overflow-hidden pt-2 pb-1 sm:pt-3 sm:pb-2">
          <div className="relative z-10 max-w-[540px]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.11em] text-[#4E2A84] sm:text-[11.5px]">
              BUY-U CAMPUS MARKETPLACE
            </p>
            <h1 className="mt-1 text-[34px] font-extrabold leading-[1.08] tracking-[-0.035em] text-[#14121A] sm:text-[44px] lg:text-[48px]">
              Marketplace
            </h1>
            <p className="mt-2 max-w-[460px] text-[14px] leading-[1.5] text-[#4A4656] sm:text-[15px]">
              Buy, sell, and support your campus community &mdash; from student
              businesses and pre-loved items to food and campus services.
            </p>
          </div>

        </section>

        {/* Status notice banner only when non-live (demo / auth_required / restricted / error) */}
        {listingsResult.source !== "supabase" ? (
          <div className="mb-4">
            <DataSourceBanner
              source={listingsResult.source}
              notice={listingsResult.notice}
              errorCode={listingsResult.errorCode}
              demoHref="/marketplace?demo=1"
              liveHref="/marketplace"
            />
          </div>
        ) : null}

        {/* Interactive 5-Tab Catalogue, Left Filter Sidebar & 5-Column Listing Grid */}
        <MarketplaceShell
          allListings={listingsResult.data}
          categories={categoriesResult.data}
          collectionAreas={collectionAreas}
          favouriteIds={favouriteIds}
          canFavourite={session.isActiveMember}
          canPurchase={session.isActiveMember}
          currentUserId={session.profile?.id ?? null}
          source={listingsResult.source}
          notice={listingsResult.notice}
          initialQuery={q}
          initialCategory={category}
          initialType={type}
          initialMinPrice={minPriceStr}
          initialMaxPrice={maxPriceStr}
          initialCondition={condition}
          initialAvailability={availability}
          initialCollectionArea={collectionArea}
          initialMinRating={minRatingNum}
          initialServiceMode={serviceMode}
          initialInStock={inStock}
          initialSort={sort}
          useDemo={useDemo}
        />
      </div>
    </div>
  );
}
