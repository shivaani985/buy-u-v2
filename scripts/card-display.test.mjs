import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveCardAvailabilityDisplay,
  resolveCardRatingDisplay,
} from "../src/lib/marketplace/card-display.ts";

test("resolveCardRatingDisplay: listing-specific rating formats to 1 decimal without Shop label", () => {
  const res = resolveCardRatingDisplay({
    rating: 4.8,
    reviewCount: 12,
    ratingSource: "listing",
  });
  assert.ok(res);
  assert.equal(res.averageText, "4.8");
  assert.equal(res.count, 12);
  assert.equal(res.isShopFallback, false);
  assert.match(res.ariaLabel, /Listing rating 4\.8 out of 5 from 12 verified reviews/);
});

test("resolveCardRatingDisplay: shop fallback rating includes Shop flag and storefront aria-label", () => {
  const res = resolveCardRatingDisplay({
    rating: 4.7,
    reviewCount: 3,
    ratingSource: "shop",
  });
  assert.ok(res);
  assert.equal(res.averageText, "4.7");
  assert.equal(res.count, 3);
  assert.equal(res.isShopFallback, true);
  assert.match(res.ariaLabel, /Shop rating 4\.7 out of 5 from 3 verified storefront reviews/);
});

test("resolveCardRatingDisplay: omits rating when none, null, or zero", () => {
  assert.equal(
    resolveCardRatingDisplay({ rating: null, reviewCount: 0, ratingSource: "none" }),
    null
  );
  assert.equal(
    resolveCardRatingDisplay({ rating: 0, reviewCount: 0, ratingSource: "listing" }),
    null
  );
  assert.equal(
    resolveCardRatingDisplay({ rating: 5, reviewCount: 0, ratingSource: "shop" }),
    null
  );
});

test("resolveCardAvailabilityDisplay: ordinary available product omits redundant In stock badge", () => {
  const res = resolveCardAvailabilityDisplay({
    listingType: "business",
    availableStock: 8,
  });
  assert.deepEqual(res, { badgeLabel: null, tone: null, isUnavailable: false });
});

test("resolveCardAvailabilityDisplay: sold-out product returns compact neutral Sold out and blocks purchase", () => {
  const res = resolveCardAvailabilityDisplay({
    listingType: "preloved",
    availableStock: 0,
  });
  assert.deepEqual(res, {
    badgeLabel: "Sold out",
    tone: "neutral",
    isUnavailable: true,
  });
});

test("resolveCardAvailabilityDisplay: active pre-order returns Pre-order and remains actionable", () => {
  const now = Date.parse("2026-11-28T10:00:00Z");
  const res = resolveCardAvailabilityDisplay(
    {
      listingType: "food",
      availableStock: 5,
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-29T10:00:00Z",
        start: "2026-11-30T04:00:00Z",
        end: "2026-11-30T06:00:00Z",
        closedAt: null,
      },
    },
    now
  );
  assert.deepEqual(res, {
    badgeLabel: "Pre-order",
    tone: "info",
    isUnavailable: false,
  });
});

test("resolveCardAvailabilityDisplay: expired or manually closed pre-order is unavailable even with stock remaining", () => {
  const now = Date.parse("2026-11-28T10:00:00Z");
  const expired = resolveCardAvailabilityDisplay(
    {
      listingType: "food",
      availableStock: 10,
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-27T10:00:00Z",
        start: null,
        end: null,
        closedAt: null,
      },
    },
    now
  );
  assert.deepEqual(expired, {
    badgeLabel: "Pre-order closed",
    tone: "neutral",
    isUnavailable: true,
  });

  const closed = resolveCardAvailabilityDisplay(
    {
      listingType: "food",
      availableStock: 10,
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-29T10:00:00Z",
        start: null,
        end: null,
        closedAt: "2026-11-28T09:00:00Z",
      },
    },
    now
  );
  assert.deepEqual(closed, {
    badgeLabel: "Pre-order closed",
    tone: "neutral",
    isUnavailable: true,
  });
});

test("resolveCardAvailabilityDisplay: service listing shows Service indicator without physical stock", () => {
  const res = resolveCardAvailabilityDisplay({
    listingType: "service",
    availableStock: null,
  });
  assert.deepEqual(res, {
    badgeLabel: "Service",
    tone: "info",
    isUnavailable: false,
  });
});
