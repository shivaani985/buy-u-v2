"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  Briefcase,
  Check,
  Loader2,
  Package,
  Plus,
  Star,
  Utensils,
} from "lucide-react";
import { addToCartAction } from "@/app/listings/actions";
import { FreeNoticeVisibility } from "@/components/free-items/FreeNoticeVisibility";
import { FavouriteButton } from "@/components/shared/FavouriteButton";
import { ListingImage } from "@/components/shared/ListingImage";
import { formatFoodDate } from "@/lib/food";
import { formatSenToRm } from "@/lib/format";
import {
  resolveCardAvailabilityDisplay,
  resolveCardRatingDisplay,
} from "@/lib/marketplace/card-display";
import type { Listing } from "@/types/marketplace";

interface MarketplaceListingCardProps {
  listing: Listing;
  isFavourited?: boolean;
  canFavourite?: boolean;
  canPurchase?: boolean;
  currentUserId?: string | null;
  onFavouriteChange?: (listingId: string, isFavourited: boolean) => void;
}

function getTypeSubtitle(listing: Listing): string {
  const typeLabel =
    listing.listingType === "business"
      ? "Student Business"
      : listing.listingType === "preloved"
        ? "Pre-loved"
        : listing.listingType === "food"
          ? "Campus Food"
          : listing.listingType === "service"
            ? "Services"
            : "Free Items";

  if (listing.listingType === "food") {
    return typeLabel;
  }
  const cat = listing.categoryName?.trim();
  if (!cat || cat.toLowerCase() === typeLabel.toLowerCase()) {
    return typeLabel;
  }
  return `${typeLabel} · ${cat}`;
}

function getAvailabilityBadgeClass(
  tone: "neutral" | "info" | "purple" | null
): string {
  switch (tone) {
    case "neutral":
      return "bg-[#3F3B4A]/90 text-white";
    case "info":
      return "bg-[#E4F0FC]/95 text-[#14538A] ring-1 ring-[#1D70B8]/20";
    case "purple":
      return "bg-[#EDE5F6]/95 text-[#4E2A84] ring-1 ring-[#4E2A84]/15";
    default:
      return "";
  }
}

// UI: PRODUCT CARD — Shared listing card across Home, Marketplace, Favourites, and Storefront
export function MarketplaceListingCard({
  listing,
  isFavourited = false,
  canFavourite = false,
  canPurchase = false,
  currentUserId = null,
  onFavouriteChange,
}: MarketplaceListingCardProps) {
  const [cartFeedback, setCartFeedback] = useState<"idle" | "added" | "error">(
    "idle"
  );
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [isPending, startTransition] = useTransition();

  const detailHref = listing.isDemo
    ? `/listings/${encodeURIComponent(listing.slug)}?demo=1`
    : listing.listingType === "free"
      ? `/free-items?post=${listing.id}#post-${listing.id}`
      : `/listings/${encodeURIComponent(listing.slug)}`;

  const isOwnListing = Boolean(
    currentUserId && listing.sellerId && listing.sellerId === currentUserId
  );
  const availability = resolveCardAvailabilityDisplay(listing);
  const ratingDisplay = resolveCardRatingDisplay(listing);
  const isUnavailable = availability.isUnavailable;

  const requiresSelectionFlow =
    Boolean(listing.hasVariants) ||
    listing.foodSchedule?.mode === "pre_order" ||
    listing.listingType === "service" ||
    listing.listingType === "free";

  const canDirectQuickAdd =
    !listing.isDemo &&
    canPurchase &&
    !isOwnListing &&
    !isUnavailable &&
    !requiresSelectionFlow;

  const subtitle = getTypeSubtitle(listing);

  function handleQuickAdd(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (isPending || !canDirectQuickAdd) return;

    startTransition(async () => {
      const fd = new FormData();
      fd.set("listingId", listing.id);
      fd.set("quantity", "1");
      const res = await addToCartAction({ status: "idle" }, fd);
      if (res.status === "success") {
        setCartFeedback("added");
        setFeedbackMsg(`Added ${listing.title} to cart`);
        window.dispatchEvent(
          new CustomEvent("buyu:cart-updated", { detail: { delta: 1 } })
        );
        setTimeout(() => {
          setCartFeedback("idle");
        }, 1800);
      } else {
        setCartFeedback("error");
        setFeedbackMsg(res.message || "Open listing to add to cart");
        setTimeout(() => {
          setCartFeedback("idle");
        }, 2600);
      }
    });
  }

  const FallbackIcon =
    listing.listingType === "food"
      ? Utensils
      : listing.listingType === "service"
        ? Briefcase
        : Package;

  const fallback = (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#F3F1F7] p-4 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#4E2A84] shadow-[0_2px_8px_rgba(20,18,26,0.05)]">
        <FallbackIcon
          className="h-5 w-5"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </div>
      <span className="line-clamp-1 text-[11.5px] font-medium text-[#6B6779]">
        {listing.categoryName}
      </span>
    </div>
  );

  const actionAriaLabel = isUnavailable
    ? availability.badgeLabel === "Pre-order closed"
      ? `${listing.title} pre-order is closed`
      : `${listing.title} is sold out`
    : isOwnListing
      ? `Your listing: ${listing.title}`
      : listing.hasVariants
        ? `Select options for ${listing.title}`
        : listing.foodSchedule?.mode === "pre_order"
          ? `View pre-order schedule for ${listing.title}`
          : listing.listingType === "service"
            ? `View service details for ${listing.title}`
            : canDirectQuickAdd
              ? `Add ${listing.title} to cart`
              : `View ${listing.title}`;

  const card = (
    <article className="bu-card group flex h-full flex-col overflow-hidden rounded-[20px] border border-[#ECEAF2] bg-white p-2.5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-colors duration-150 hover:border-[#4E2A84]/30">
      {/* 1. Product Image + 2. Favourite Overlay + 8. Meaningful Availability Indicator (only when needed) */}
      <div className="relative aspect-[1/0.94] w-full overflow-hidden rounded-[15px] bg-[#F3F1F7]">
        <Link
          href={detailHref}
          className="block h-full w-full focus-visible:outline-offset-[-2px]"
          aria-label={`View ${listing.title}`}
        >
          <div
            className={`h-full w-full transition-transform duration-200 ease-out md:group-hover:scale-[1.02] ${
              isUnavailable ? "opacity-80" : ""
            }`}
          >
            <ListingImage
              src={listing.imageUrl}
              alt={listing.imageAlt}
              fallback={fallback}
            />
          </div>
        </Link>

        {availability.badgeLabel ? (
          <span
            className={`pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none backdrop-blur-xs ${getAvailabilityBadgeClass(
              availability.tone
            )}`}
          >
            {availability.badgeLabel}
          </span>
        ) : null}

        {listing.listingType !== "free" ? (
          <FavouriteButton
            listingId={listing.id}
            initialFavourited={isFavourited}
            canFavourite={canFavourite}
            isDemo={listing.isDemo}
            variant="soft"
            className="absolute top-2.5 right-2.5 z-10"
            onToggleComplete={
              onFavouriteChange
                ? (next) => onFavouriteChange(listing.id, next)
                : undefined
            }
          />
        ) : null}
      </div>

      {/* Card Body: 3. Title -> 4. Type & Category -> 5. Star Rating -> 6. Price + 7. Quick Action */}
      <div className="flex flex-1 flex-col px-1 pt-2.5 pb-0.5">
        <Link
          href={detailHref}
          className="block focus-visible:outline-offset-2"
        >
          <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-[1.32] tracking-[-0.01em] text-[#14121A] transition-colors duration-150 group-hover:text-[#4E2A84]">
            {listing.title}
          </h3>
          <p className="mt-0.5 truncate text-[12px] font-normal text-[#6B6779]">
            {subtitle}
          </p>
        </Link>

        {/* 5. Star Rating (Listing-specific or Shop fallback; omitted when neither exists) */}
        {ratingDisplay ? (
          <p
            className="mt-1.5 flex items-center gap-1 text-[12px] leading-none"
            aria-label={ratingDisplay.ariaLabel}
          >
            <Star
              className="h-3.5 w-3.5 shrink-0 fill-[#F59E0B] text-[#F59E0B]"
              aria-hidden="true"
            />
            <span className="tabular-price font-semibold text-[#14121A]">
              {ratingDisplay.averageText}
            </span>
            <span className="tabular-price truncate text-[#6B6779]">
              ({ratingDisplay.count})
              {ratingDisplay.isShopFallback ? " · Shop rating" : ""}
            </span>
          </p>
        ) : null}

        {listing.foodSchedule?.mode === "pre_order" &&
        listing.foodSchedule.cutoff &&
        !isUnavailable ? (
          <p className="mt-1 truncate text-[11px] font-medium text-[#14538A]">
            Order by {formatFoodDate(listing.foodSchedule.cutoff)}
          </p>
        ) : null}

        {/* 6. Price + 7. Quick Purchase Action */}
        <div className="mt-auto pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="tabular-price min-w-0 truncate text-[16px] font-bold leading-tight tracking-[-0.015em] text-[#14121A]">
              {listing.listingType === "free" ? (
                <span className="text-[#008386]">Free</span>
              ) : (
                <>
                  {listing.hasPriceRange ? (
                    <span className="mr-0.5 text-[12px] font-semibold text-[#5B5668]">
                      From
                    </span>
                  ) : null}
                  {formatSenToRm(listing.priceSen)}
                </>
              )}
            </p>

            {isUnavailable || isOwnListing ? (
              <button
                type="button"
                disabled
                aria-label={actionAriaLabel}
                title={
                  isUnavailable
                    ? availability.badgeLabel || "Unavailable"
                    : "Your own listing"
                }
                className="flex h-8 w-8 shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-[#F0EEF3] text-[#A29CB0]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : canDirectQuickAdd ? (
              <button
                type="button"
                onClick={handleQuickAdd}
                disabled={isPending}
                aria-label={actionAriaLabel}
                title={
                  cartFeedback === "added" ? "Added to cart" : "Add to cart"
                }
                className={`bu-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white shadow-[0_2px_6px_rgba(78,42,132,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-wait ${
                  cartFeedback === "added"
                    ? "bg-[#027A48] shadow-[0_2px_6px_rgba(2,122,72,0.28)]"
                    : cartFeedback === "error"
                      ? "bg-[#B42318]"
                      : "bg-[#4E2A84] hover:bg-[#381C63]"
                }`}
              >
                {isPending ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : cartFeedback === "added" ? (
                  <Check
                    className="bu-check-pop h-4 w-4"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  />
                ) : (
                  <Plus
                    className="h-4 w-4"
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                )}
              </button>
            ) : (
              <Link
                href={detailHref}
                aria-label={actionAriaLabel}
                title={actionAriaLabel}
                className="bu-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4E2A84] text-white shadow-[0_2px_6px_rgba(78,42,132,0.28)] hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </Link>
            )}
          </div>

          {cartFeedback !== "idle" && feedbackMsg ? (
            <p
              role="status"
              aria-live="polite"
              className={`mt-1.5 truncate text-[11px] font-medium ${
                cartFeedback === "error" ? "text-[#B42318]" : "text-[#027A48]"
              }`}
            >
              {feedbackMsg}
            </p>
          ) : null}
        </div>
      </div>
    </article>
  );

  const visibility = listing.freeVisibility;
  return visibility ? (
    <FreeNoticeVisibility key={visibility.expiresAt} {...visibility}>
      {card}
    </FreeNoticeVisibility>
  ) : (
    card
  );
}
