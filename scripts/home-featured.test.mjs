import assert from "node:assert/strict";
import { selectFeaturedStudentBusiness } from "../src/lib/home.ts";

const NOW = Date.parse("2026-11-28T08:00:00Z");

const base = (overrides) => ({
  id: "id-1",
  slug: "item-1",
  title: "Item 1",
  description: "",
  priceSen: 1200,
  listingType: "business",
  categoryId: "cat-1",
  categoryName: "Food",
  campusArea: "UMS",
  condition: null,
  availableStock: 5,
  imageUrl: "/img.jpg",
  imageUrls: ["/img.jpg"],
  imageAlt: "Item",
  sellerDisplayName: "Student",
  sellerBadge: "Student",
  sellerFaculty: null,
  rating: null,
  reviewCount: 0,
  salesCount: 0,
  createdAt: "2026-11-27T10:00:00Z",
  ...overrides,
});

// Tier 1: soonest active pre-order with photo & stock wins over higher-rated business
const tier1 = selectFeaturedStudentBusiness(
  [
    base({ id: "biz-top", rating: 5.0, salesCount: 40 }),
    base({
      id: "food-later",
      listingType: "food",
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-29T10:00:00Z",
        start: null,
        end: null,
      },
    }),
    base({
      id: "food-soon",
      listingType: "food",
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-28T12:00:00Z",
        start: null,
        end: null,
      },
    }),
    base({
      id: "food-expired",
      listingType: "food",
      foodSchedule: {
        mode: "pre_order",
        cutoff: "2026-11-28T07:00:00Z",
        start: null,
        end: null,
      },
    }),
  ],
  NOW
);
assert.equal(tier1?.id, "food-soon", "Tier 1 should pick soonest open pre-order");

// Tier 2: highest rated business with photo & stock wins when no open pre-order
const tier2 = selectFeaturedStudentBusiness(
  [
    base({ id: "biz-oos", rating: 5.0, availableStock: 0 }),
    base({ id: "preloved-top", listingType: "preloved", rating: 5.0 }),
    base({ id: "biz-low", rating: 4.2, salesCount: 10 }),
    base({ id: "biz-high", rating: 4.9, salesCount: 5 }),
  ],
  NOW
);
assert.equal(tier2?.id, "biz-high", "Tier 2 should pick highest-rated in-stock business");

// Tier 3: latest active business preferring photo when none rated
const tier3 = selectFeaturedStudentBusiness(
  [
    base({ id: "biz-no-img", imageUrl: null, createdAt: "2026-11-28T07:59:00Z" }),
    base({ id: "biz-older-img", createdAt: "2026-11-26T10:00:00Z" }),
    base({ id: "biz-newer-img", createdAt: "2026-11-27T10:00:00Z" }),
  ],
  NOW
);
assert.equal(tier3?.id, "biz-newer-img", "Tier 3 should pick newest business with photo");

// Empty / non-business returns null
const none = selectFeaturedStudentBusiness(
  [
    base({ id: "p1", listingType: "preloved" }),
    base({ id: "s1", listingType: "service" }),
    base({ id: "f1", listingType: "free" }),
  ],
  NOW
);
assert.equal(none, null, "Non-business listings should return null");

console.log("PASS: home-featured.test.mjs (4/4 assertions)");
