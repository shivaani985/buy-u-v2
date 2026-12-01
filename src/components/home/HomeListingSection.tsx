import Link from "next/link";
import { ArrowRight, Lock, LogIn, Package, UserPlus } from "lucide-react";
import { DiscoveryBanners } from "@/components/home/DiscoveryBanners";
import { MarketplaceListingCard } from "@/components/marketplace/MarketplaceListingCard";
import type { CatalogDataSource, Listing } from "@/types/marketplace";
import { uniqueHomeListings } from "@/lib/home";

interface HomeListingSectionProps {
  listings: Listing[];
  source: CatalogDataSource;
  notice?: string;
  useDemo?: boolean;
  favouriteIds?: string[];
  canFavourite?: boolean;
  canPurchase?: boolean;
  currentUserId?: string | null;
  recommendations?: Listing[];
}

export function HomeListingSection({
  listings,
  source,
  notice,
  useDemo = false,
  favouriteIds = [],
  canFavourite = false,
  canPurchase = false,
  currentUserId = null,
  recommendations = [],
}: HomeListingSectionProps) {
  const viewAllHref = useDemo ? "/marketplace?demo=1" : "/marketplace";

  const uniqueListings = uniqueHomeListings(listings);

  const firstSix = uniqueListings.slice(0, 6);
  const recommendationIds = new Set(recommendations.map((item) => item.id));
  const moreFinds = uniqueListings.slice(6).filter((item) => !recommendationIds.has(item.id)).slice(0, 12);

  return (
    <>
      {/* 4. Latest on Campus — first six unique listings */}
      <section aria-labelledby="latest-heading" className="pt-4 pb-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="latest-heading"
              className="text-[20px] font-bold tracking-[-0.02em] text-[#14121A] sm:text-[22px]"
            >
              Latest on Campus
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[#5B5668]">
              Fresh listings from the UMS community.
            </p>
          </div>

          <Link
            href={viewAllHref}
            className="group inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
          >
            <span>View All</span>
            <ArrowRight
              className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>

        <div className="mt-4">
          {source === "auth_required" ? (
            <div className="flex flex-col justify-between rounded-[20px] border border-[#E6E3EE] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:flex-row sm:items-center sm:gap-6">
              <div className="flex items-start gap-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
                  <Lock className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-[15.5px] font-semibold text-[#14121A]">
                    Sign in with your UMS email to see live campus listings
                  </h3>
                  <p className="mt-1 max-w-[54ch] text-xs leading-relaxed text-[#5B5668] sm:text-sm">
                    Buy-U protects student and staff listings inside the
                    verified Universiti Malaysia Sabah community (
                    <code className="font-mono text-[#4E2A84]">
                      @iluv.ums.edu.my
                    </code>{" "}
                    &amp;{" "}
                    <code className="font-mono text-[#008386]">
                      @ums.edu.my
                    </code>
                    ).
                  </p>
                </div>
              </div>

              <div className="mt-4 flex shrink-0 flex-wrap items-center gap-2.5 sm:mt-0">
                <Link
                  href="/login?next=%2F"
                  className="bu-press inline-flex items-center gap-1.5 rounded-full bg-[#4E2A84] px-4 py-2 text-sm font-semibold text-white hover:bg-[#381C63]"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  <span>Sign In</span>
                </Link>
                <Link
                  href="/register"
                  className="bu-press inline-flex items-center gap-1.5 rounded-full border border-[#D8D4E4] bg-white px-4 py-2 text-sm font-semibold text-[#14121A] hover:border-[#4E2A84]"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Register</span>
                </Link>
                <Link
                  href="/?demo=1"
                  className="bu-press rounded-full border border-[#1D70B8]/35 bg-[#F4F9FD] px-3.5 py-2 text-sm font-semibold text-[#14538A] hover:bg-[#E4F0FC]"
                >
                  Demo Preview
                </Link>
              </div>
            </div>
          ) : source === "restricted" || source === "error" ? (
            <div
              role="alert"
              className="rounded-[20px] border border-[#E6E3EE] bg-white p-6 text-center shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              <h3 className="text-base font-semibold text-[#4E2A84]">
                {source === "restricted"
                  ? "Account verification required"
                  : "Unable to load live listings"}
              </h3>
              <p className="mt-1 text-sm text-[#4A4656]">{notice}</p>
            </div>
          ) : firstSix.length === 0 ? (
            <div className="flex items-center gap-3 rounded-[20px] border border-[#E6E3EE] bg-white px-5 py-4 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
              <Package
                className="h-5 w-5 shrink-0 text-[#716C7D]"
                aria-hidden="true"
              />
              <p className="text-sm text-[#5B5668]">
                <span className="font-semibold text-[#14121A]">
                  No listings posted yet.
                </span>{" "}
                Check back soon for fresh student items on campus.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-6">
              {firstSix.map((listing) => (
                <MarketplaceListingCard
                  key={listing.id}
                  listing={listing}
                  isFavourited={favouriteIds.includes(listing.id)}
                  canFavourite={canFavourite}
                  canPurchase={canPurchase}
                  currentUserId={currentUserId}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 5. Campus Services & Free Items Discovery Banners */}
      <DiscoveryBanners useDemo={useDemo} />

      {recommendations.length > 0 && (
        <section aria-labelledby="recommended-heading" className="pt-3 pb-4">
          <h2 id="recommended-heading" className="text-[20px] font-bold tracking-[-0.02em] text-[#14121A] sm:text-[22px]">
            Recommended for You
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-6">
            {recommendations.map((listing) => (
              <MarketplaceListingCard key={listing.id} listing={listing}
                isFavourited={favouriteIds.includes(listing.id)} canFavourite={canFavourite}
                canPurchase={canPurchase} currentUserId={currentUserId} />
            ))}
          </div>
        </section>
      )}

      {/* 6. More Campus Finds — remaining non-duplicated listings (omitted when empty) */}
      {moreFinds.length > 0 ? (
        <section aria-labelledby="more-finds-heading" className="pt-3 pb-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2
              id="more-finds-heading"
              className="text-[20px] font-bold tracking-[-0.02em] text-[#14121A] sm:text-[22px]"
            >
              More Campus Finds
            </h2>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-6">
            {moreFinds.map((listing) => (
              <MarketplaceListingCard
                key={listing.id}
                listing={listing}
                isFavourited={favouriteIds.includes(listing.id)}
                canFavourite={canFavourite}
                canPurchase={canPurchase}
                currentUserId={currentUserId}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* 7. Final Explore Marketplace action */}
      {firstSix.length > 0 ? (
        <div className="flex justify-center pt-5 pb-2">
          <Link
            href={viewAllHref}
            className="bu-press group inline-flex h-11 items-center gap-2 rounded-full bg-[#4E2A84] px-6 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors duration-150 hover:bg-[#381C63]"
          >
            <span>Explore Marketplace</span>
            <ArrowRight
              className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      ) : null}
    </>
  );
}
