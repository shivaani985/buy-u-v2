"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Heart,
  Loader2,
  Package,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { toggleFavouriteAction } from "@/app/listings/actions";
import { MarketplaceListingCard } from "@/components/marketplace/MarketplaceListingCard";
import type { Listing, ListingType } from "@/types/marketplace";

export interface UnavailableFavouriteItem {
  listingId: string;
  title: string;
  imageUrl: string | null;
  statusLabel: string;
}

interface FavouritesClientProps {
  initialListings: Listing[];
  initialUnavailable: UnavailableFavouriteItem[];
  canFavourite: boolean;
  canPurchase: boolean;
  currentUserId: string | null;
}

type FavouriteTypeFilter = "all" | "business" | "preloved" | "food" | "service";
type FavouriteSortOption = "recent" | "price_asc" | "price_desc";

const TYPE_TABS: Array<{ key: FavouriteTypeFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "business", label: "Student Business" },
  { key: "preloved", label: "Pre-loved" },
  { key: "food", label: "Food" },
  { key: "service", label: "Services" },
];

function matchesTypeFilter(
  listingType: ListingType,
  filter: FavouriteTypeFilter
): boolean {
  if (filter === "all") return true;
  return listingType === filter;
}

export function FavouritesClient({
  initialListings,
  initialUnavailable,
  canFavourite,
  canPurchase,
  currentUserId,
}: FavouritesClientProps) {
  const router = useRouter();
  const [listings, setListings] = useState<Listing[]>(initialListings);
  const [unavailable, setUnavailable] =
    useState<UnavailableFavouriteItem[]>(initialUnavailable);
  const [typeFilter, setTypeFilter] = useState<FavouriteTypeFilter>("all");
  const [sort, setSort] = useState<FavouriteSortOption>("recent");
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const filteredListings = useMemo(() => {
    const base = listings.filter((item) =>
      matchesTypeFilter(item.listingType, typeFilter)
    );
    if (sort === "price_asc") {
      return [...base].sort((a, b) => a.priceSen - b.priceSen);
    }
    if (sort === "price_desc") {
      return [...base].sort((a, b) => b.priceSen - a.priceSen);
    }
    return base;
  }, [listings, typeFilter, sort]);

  function handleFavouriteChange(listingId: string, isFavourited: boolean) {
    if (!isFavourited) {
      setListings((prev) => prev.filter((item) => item.id !== listingId));
      router.refresh();
    }
  }

  function handleRemoveUnavailable(listingId: string) {
    if (removingId) return;
    setRemovingId(listingId);
    startTransition(async () => {
      try {
        const res = await toggleFavouriteAction(listingId);
        if (res.ok && res.isFavourited === false) {
          setUnavailable((prev) =>
            prev.filter((item) => item.listingId !== listingId)
          );
          router.refresh();
        }
      } finally {
        setRemovingId(null);
      }
    });
  }

  const totalSavedCount = listings.length + unavailable.length;

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-[26px] font-bold tracking-[-0.025em] text-[#14121A] sm:text-[30px]">
            <Heart
              className="h-6 w-6 shrink-0 fill-[#E11D48] text-[#E11D48]"
              aria-hidden="true"
            />
            <span>My Favourites</span>
          </h1>
          <p className="mt-1 text-[13.5px] text-[#6B6779]">
            Saved items, campus food, and student services across UMSKAL.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {listings.length > 0 ? (
            <>
              <label className="sr-only" htmlFor="favourites-sort">
                Sort saved listings
              </label>
              <select
                id="favourites-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as FavouriteSortOption)}
                className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3 text-[13px] font-medium text-[#14121A] shadow-[0_1px_2px_rgba(20,18,26,0.03)] focus:border-[#4E2A84] focus:outline-none"
              >
                <option value="recent">Recently Saved</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
              </select>
            </>
          ) : null}

          <Link
            href="/marketplace"
            className="bu-press inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[13px] font-semibold text-[#14121A] shadow-[0_1px_2px_rgba(20,18,26,0.03)] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            <span>Browse Marketplace</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Category / Type Filter Row */}
      {listings.length > 0 ? (
        <div
          role="tablist"
          aria-label="Filter favourites by listing type"
          className="flex flex-wrap items-center gap-2"
        >
          {TYPE_TABS.map((t) => {
            const active = typeFilter === t.key;
            const count =
              t.key === "all"
                ? listings.length
                : listings.filter((l) => l.listingType === t.key).length;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTypeFilter(t.key)}
                className={`bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-colors ${
                  active
                    ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                    : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#CFC9DE] hover:text-[#14121A]"
                }`}
              >
                <span>{t.label}</span>
                {t.key === "all" || count > 0 ? (
                  <span
                    className={`tabular-price text-[12px] ${
                      active ? "text-white/85" : "text-[#7A7589]"
                    }`}
                  >
                    ({count})
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Main Content */}
      {totalSavedCount === 0 ? (
        <section className="rounded-[20px] border border-[#E2E0EB] bg-white px-6 py-14 text-center shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F7F4FC] text-[#E11D48]">
            <Heart className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-[18px] font-bold text-[#14121A]">
            No favourites yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6B6779]">
            Tap the heart icon on any campus listing to save it here for quick
            access later.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/marketplace"
              className="bu-press inline-flex h-10 items-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[13.5px] font-semibold text-white shadow-[0_3px_10px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63]"
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span>Explore Marketplace</span>
            </Link>
          </div>
        </section>
      ) : listings.length > 0 && filteredListings.length === 0 ? (
        <section className="rounded-[20px] border border-dashed border-[#E2E0EB] bg-white px-6 py-12 text-center">
          <p className="text-[14.5px] font-semibold text-[#14121A]">
            No saved listings in this category
          </p>
          <p className="mt-1 text-[13px] text-[#6B6779]">
            Switch back to All to view your other saved items.
          </p>
          <button
            type="button"
            onClick={() => setTypeFilter("all")}
            className="bu-press mt-4 inline-flex h-9 cursor-pointer items-center rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
          >
            Show all favourites
          </button>
        </section>
      ) : listings.length > 0 ? (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {filteredListings.map((listing) => (
            <MarketplaceListingCard
              key={listing.id}
              listing={listing}
              isFavourited
              canFavourite={canFavourite}
              canPurchase={canPurchase}
              currentUserId={currentUserId}
              onFavouriteChange={handleFavouriteChange}
            />
          ))}
        </div>
      ) : null}

      {/* Truthful Unavailable / Removed Saved Listings (DESIGN.md §7) */}
      {unavailable.length > 0 ? (
        <section
          aria-labelledby="unavailable-favourites-heading"
          className="rounded-[18px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="unavailable-favourites-heading"
              className="text-[15px] font-semibold text-[#14121A]"
            >
              No longer available ({unavailable.length})
            </h2>
            <p className="text-[12px] text-[#6B6779]">
              These saved listings were unpublished or removed.
            </p>
          </div>
          <ul className="mt-3 divide-y divide-[#F0EEF3]">
            {unavailable.map((item) => (
              <li
                key={item.listingId}
                className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      className="h-11 w-11 shrink-0 rounded-xl border border-[#ECEAF2] object-cover opacity-70"
                    />
                  ) : (
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F0EEF3] text-[#7A7589]"
                      aria-hidden="true"
                    >
                      <Package className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#4A4656]">
                      {item.title}
                    </p>
                    <span className="mt-0.5 inline-flex rounded-full bg-[#F0EEF3] px-2 py-0.5 text-[11px] font-medium text-[#5B5668]">
                      {item.statusLabel}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={removingId === item.listingId}
                  onClick={() => handleRemoveUnavailable(item.listingId)}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3 text-[12px] font-semibold text-[#4A4656] transition-colors hover:border-[#B42318] hover:text-[#B42318] disabled:opacity-50"
                >
                  {removingId === item.listingId ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Remove</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
