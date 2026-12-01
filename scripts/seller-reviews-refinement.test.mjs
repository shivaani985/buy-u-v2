import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildSellerReviewViews,
  computeSellerReviewStats,
  filterSortPaginateSellerReviews,
} from "../src/lib/reviews/seller-reviews.ts";

test("1. Anonymous review masks buyer identity while preserving reviewed listing & variation", () => {
  const views = buildSellerReviewViews({
    reviews: [
      {
        id: "rev-anon-1",
        listing_id: "lst-1",
        order_id: "ord-secret-1",
        buyer_id: "buyer-secret-uuid",
        rating: 5,
        comment: "goood",
        seller_response: null,
        hidden: false,
        is_anonymous: true,
        image_paths: ["rev-anon-1/photo1.jpg"],
        video_path: null,
        edited_at: null,
        created_at: "2026-11-27T10:00:00Z",
      },
    ],
    profiles: [
      {
        id: "buyer-secret-uuid",
        display_name: "Private Student Name",
        avatar_url: "https://example.com/private-avatar.jpg",
      },
    ],
    orderItems: [
      {
        order_id: "ord-secret-1",
        listing_id: "lst-1",
        title_snapshot: "Chicken Sandwich",
        variant_snapshot: { Spice: "Mild" },
        image_path: "food/sandwich.jpg",
        is_food: true,
        is_service: false,
      },
    ],
    listings: [
      {
        id: "lst-1",
        title: "Chicken Sandwich",
        kind: "business",
        is_food: true,
        image_paths: ["food/sandwich.jpg"],
        status: "published",
      },
    ],
    storageBaseUrl: "https://demo.supabase.co",
  });

  assert.equal(views.length, 1);
  const item = views[0];
  assert.equal(item.isAnonymous, true);
  assert.equal(item.reviewerDisplayName, "Anonymous Buyer");
  assert.equal(item.reviewerAvatarUrl, null);
  assert.equal("buyer_id" in item, false);
  assert.equal("order_id" in item, false);
  assert.equal(JSON.stringify(item).includes("Private Student Name"), false);
  assert.equal(JSON.stringify(item).includes("buyer-secret-uuid"), false);
  assert.equal(JSON.stringify(item).includes("ord-secret-1"), false);

  // Reviewed listing is STILL preserved for anonymous reviews
  assert.ok(item.reviewedListing);
  assert.equal(item.reviewedListing.title, "Chicken Sandwich");
  assert.equal(item.reviewedListing.listingTypeLabel, "Campus Food");
  assert.equal(item.reviewedListing.variationLabel, "Spice: Mild");
  assert.equal(item.reviewedListing.href, "/listings/lst-1");
  assert.equal(item.media.length, 1);
  assert.match(item.media[0].url, /^\/api\/reviews\/media\?/);
});

test("2. Multi-item order without listing_id shows orderContextItems without false single-listing attribution", () => {
  const views = buildSellerReviewViews({
    reviews: [
      {
        id: "rev-multi",
        listing_id: null,
        order_id: "ord-multi",
        buyer_id: "b1",
        rating: 4,
        comment: "Both items arrived in good condition",
        is_anonymous: true,
        created_at: "2026-11-26T10:00:00Z",
      },
    ],
    profiles: [],
    orderItems: [
      { order_id: "ord-multi", listing_id: "l-a", title_snapshot: "Notebook", is_food: false, is_service: false },
      { order_id: "ord-multi", listing_id: "l-b", title_snapshot: "Pen Set", is_food: false, is_service: false },
    ],
    listings: [
      { id: "l-a", title: "Notebook", kind: "business", status: "published" },
      { id: "l-b", title: "Pen Set", kind: "business", status: "deleted" },
    ],
  });

  assert.equal(views.length, 1);
  assert.equal(views[0].reviewedListing, null);
  assert.equal(views[0].orderContextItems.length, 2);
  assert.equal(views[0].orderContextItems[0].href, "/listings/l-a");
  assert.equal(views[0].orderContextItems[1].href, null);
  assert.equal(views[0].orderContextItems[1].isDeleted, true);
});

test("3. Overall rating, distribution, filters, sorting, and 10-per-page pagination operate over full cohort", () => {
  const raw = Array.from({ length: 12 }, (_, idx) => ({
    id: `r-${String(idx + 1).padStart(2, "0")}`,
    listing_id: null,
    order_id: null,
    buyer_id: `b-${idx}`,
    rating: idx < 8 ? 5 : idx < 11 ? 4 : 2,
    comment: `Review #${idx + 1}`,
    seller_response: idx % 3 === 0 ? "Thank you!" : null,
    created_at: new Date(Date.UTC(2026, 10, 1 + idx)).toISOString(),
  }));

  const views = buildSellerReviewViews({
    reviews: raw,
    profiles: [],
    orderItems: [],
    listings: [],
  });
  const stats = computeSellerReviewStats(views);
  assert.equal(stats.totalReviews, 12);
  assert.equal(stats.repliedCount, 4);
  assert.equal(stats.distribution[5], 8);
  assert.equal(stats.distribution[4], 3);
  assert.equal(stats.distribution[3], 0);
  assert.equal(stats.distribution[2], 1);
  assert.equal(stats.distribution[1], 0);
  assert.equal(Number(stats.averageRating?.toFixed(2)), 4.5);

  // Page 1 has 10 items, Page 2 has 2 items
  const p1 = filterSortPaginateSellerReviews(views, {
    tab: "all",
    starFilter: null,
    sort: "newest",
    page: 1,
    pageSize: 10,
  });
  assert.equal(p1.items.length, 10);
  assert.equal(p1.totalPages, 2);
  assert.equal(p1.items[0].id, "r-12");

  // Replied filter + lowest rating sort
  const replied = filterSortPaginateSellerReviews(views, {
    tab: "replied",
    starFilter: null,
    sort: "lowest",
    page: 1,
    pageSize: 10,
  });
  assert.equal(replied.totalFiltered, 4);
  assert.equal(replied.items[0].rating, 4);

  // Zero-review stats return null averageRating (no misleading 0.0 / 5)
  const emptyStats = computeSellerReviewStats([]);
  assert.equal(emptyStats.totalReviews, 0);
  assert.equal(emptyStats.averageRating, null);
});

test("4. SH10 Reviews has no Awaiting Reply / pending task labels, and SH07-B removes Earnings Breakdown", () => {
  const root = path.resolve("C:/FYP VAANI/Buy-U-v2");
  const reviewsUi = fs.readFileSync(
    path.join(root, "src/components/seller/SellerReviewsClient.tsx"),
    "utf8"
  );
  assert.doesNotMatch(reviewsUi, /Awaiting Reply|Pending Reply|Overdue/i);
  assert.match(reviewsUi, /Reply to Review/);
  assert.match(reviewsUi, /Your Reply/);

  const withdrawalsUi = fs.readFileSync(
    path.join(root, "src/components/seller/SellerWithdrawalsClient.tsx"),
    "utf8"
  );
  assert.doesNotMatch(withdrawalsUi, /Earnings Breakdown/);
  assert.match(withdrawalsUi, /Confirm Simulated Withdrawal/);
  assert.match(withdrawalsUi, /Account Details Validated/);
  assert.doesNotMatch(withdrawalsUi, /Verified Malaysian bank account/);
});
