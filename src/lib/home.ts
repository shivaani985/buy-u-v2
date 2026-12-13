import type { Listing } from "@/types/marketplace";

/**
 * Returns true when a published listing is currently available for discovery sections
 * (Latest on Campus, More Campus Finds). Preserves services (`availableStock === null`),
 * variants/reserved stock (`availableStock > 0`), and open food pre-orders.
 */
// LOGIC: HOMEPAGE DISCOVERY AVAILABILITY — Excludes sold-out items and closed pre-orders before slicing homepage slots
export function isListingAvailableForDiscovery(
  item: Listing,
  nowMs: number = Date.now()
): boolean {
  if (item.listingType === "service" || item.listingType === "free") {
    return true;
  }
  if (item.availableStock !== null && item.availableStock <= 0) {
    return false;
  }
  if (item.foodSchedule?.mode === "pre_order") {
    if (item.foodSchedule.closedAt) return false;
    if (item.foodSchedule.cutoff) {
      const cutoffMs = Date.parse(item.foodSchedule.cutoff);
      if (!Number.isFinite(cutoffMs) || cutoffMs <= nowMs) return false;
    }
  }
  return true;
}

export function uniqueHomeListings(
  listings: Listing[],
  nowMs: number = Date.now()
) {
  const seen = new Set<string>();
  return listings.filter((item) => {
    if (
      item.listingType === "free" ||
      seen.has(item.id) ||
      !isListingAvailableForDiscovery(item, nowMs)
    ) {
      return false;
    }
    seen.add(item.id);
    return true;
  });
}

/**
 * Selects the Featured Student Business spotlight for the Homepage Bento Hero
 * using a deterministic 3-tier waterfall over live listings:
 *   1. Active food pre-order closing soonest (in stock, has photo, cutoff in future)
 *   2. Highest-rated student business / food listing (in stock, has photo, has rating or sales)
 *   3. Most recent active student business / food listing (preferring one with photo)
 */
export function selectFeaturedStudentBusiness(
  listings: Listing[],
  nowMs: number = Date.now()
): Listing | null {
  const activeBusinessListings = listings.filter(
    (item) =>
      (item.listingType === "business" || item.listingType === "food") &&
      item.availableStock !== 0
  );

  if (activeBusinessListings.length === 0) {
    return null;
  }

  // Tier 1: Active food pre-order with an upcoming cutoff, photo, and stock
  const upcomingPreOrders = activeBusinessListings
    .filter((item) => {
      if (item.foodSchedule?.mode !== "pre_order") return false;
      if (!item.imageUrl) return false;
      if (!item.foodSchedule.cutoff) return false;
      const cutoffMs = Date.parse(item.foodSchedule.cutoff);
      return Number.isFinite(cutoffMs) && cutoffMs > nowMs;
    })
    .sort((a, b) => {
      const aMs = Date.parse(a.foodSchedule!.cutoff!);
      const bMs = Date.parse(b.foodSchedule!.cutoff!);
      return aMs - bMs;
    });

  if (upcomingPreOrders.length > 0) {
    return upcomingPreOrders[0] ?? null;
  }

  // Tier 2: Highest-rated / most-sold student business or food with a photo
  const ratedWithPhoto = activeBusinessListings
    .filter(
      (item) =>
        Boolean(item.imageUrl) &&
        ((typeof item.rating === "number" && item.rating > 0) ||
          (typeof item.salesCount === "number" && item.salesCount > 0))
    )
    .sort((a, b) => {
      const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (ratingDiff !== 0) return ratingDiff;
      const salesDiff = (b.salesCount ?? 0) - (a.salesCount ?? 0);
      if (salesDiff !== 0) return salesDiff;
      const reviewDiff = (b.reviewCount ?? 0) - (a.reviewCount ?? 0);
      if (reviewDiff !== 0) return reviewDiff;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

  if (ratedWithPhoto.length > 0) {
    return ratedWithPhoto[0] ?? null;
  }

  // Tier 3: Most recent active student business / food (prefer one with photo)
  const sortedRecent = [...activeBusinessListings].sort((a, b) => {
    const aHasImg = a.imageUrl ? 1 : 0;
    const bHasImg = b.imageUrl ? 1 : 0;
    if (bHasImg !== aHasImg) return bHasImg - aHasImg;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });

  return sortedRecent[0] ?? null;
}
