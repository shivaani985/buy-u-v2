import type { Listing } from "../../types/marketplace.ts";

export interface CardRatingDisplay {
  averageText: string;
  count: number;
  isShopFallback: boolean;
  ariaLabel: string;
}

export interface CardAvailabilityDisplay {
  badgeLabel: string | null;
  tone: "neutral" | "info" | "purple" | null;
  isUnavailable: boolean;
}

/**
 * Pure rating formatter for shared listing cards (Homepage & Marketplace).
 * Enforces:
 * - Priority 1: listing-specific verified reviews ("4.8 (12)")
 * - Priority 2: cumulative storefront verified reviews ("4.7 (3) · Shop")
 * - Priority 3: omit when neither exists (never 0.0, never fabricated)
 */
export function resolveCardRatingDisplay(
  listing: Pick<Listing, "rating" | "reviewCount" | "ratingSource">
): CardRatingDisplay | null {
  const rating = listing.rating;
  const count = listing.reviewCount ?? 0;
  const source = listing.ratingSource ?? "none";

  if (
    source === "none" ||
    typeof rating !== "number" ||
    !Number.isFinite(rating) ||
    rating <= 0 ||
    count <= 0
  ) {
    return null;
  }

  const averageText = rating.toFixed(1);
  const reviewWord = count === 1 ? "review" : "reviews";

  if (source === "shop") {
    return {
      averageText,
      count,
      isShopFallback: true,
      ariaLabel: `Shop rating ${averageText} out of 5 from ${count} verified storefront ${reviewWord}`,
    };
  }

  return {
    averageText,
    count,
    isShopFallback: false,
    ariaLabel: `Listing rating ${averageText} out of 5 from ${count} verified ${reviewWord}`,
  };
}

/**
 * Pure simplified availability resolver for shared listing cards.
 * - Normal available products: NO redundant "In stock" badge.
 * - Sold out: compact neutral "Sold out" badge + unavailable.
 * - Expired or manually closed pre-order: compact neutral "Pre-order closed" + unavailable.
 * - Active pre-order: compact info "Pre-order" badge.
 * - Services: compact "Service" indicator (never physical stock).
 * - Free items: compact "Free" indicator.
 */
export function resolveCardAvailabilityDisplay(
  listing: Pick<Listing, "listingType" | "availableStock" | "foodSchedule">,
  nowMs: number = Date.now()
): CardAvailabilityDisplay {
  if (listing.listingType === "service") {
    return { badgeLabel: "Service", tone: "info", isUnavailable: false };
  }

  if (listing.listingType === "free") {
    return { badgeLabel: "Free", tone: "purple", isUnavailable: false };
  }

  const isPreOrder = listing.foodSchedule?.mode === "pre_order";
  if (isPreOrder) {
    const manuallyClosed = Boolean(listing.foodSchedule?.closedAt);
    const cutoffMs = listing.foodSchedule?.cutoff
      ? new Date(listing.foodSchedule.cutoff).getTime()
      : null;
    const isExpired =
      cutoffMs !== null && Number.isFinite(cutoffMs) && cutoffMs <= nowMs;

    if (manuallyClosed || isExpired) {
      return {
        badgeLabel: "Pre-order closed",
        tone: "neutral",
        isUnavailable: true,
      };
    }

    if (listing.availableStock === 0) {
      return {
        badgeLabel: "Sold out",
        tone: "neutral",
        isUnavailable: true,
      };
    }

    return {
      badgeLabel: "Pre-order",
      tone: "info",
      isUnavailable: false,
    };
  }

  if (listing.availableStock === 0) {
    return {
      badgeLabel: "Sold out",
      tone: "neutral",
      isUnavailable: true,
    };
  }

  return {
    badgeLabel: null,
    tone: null,
    isUnavailable: false,
  };
}
