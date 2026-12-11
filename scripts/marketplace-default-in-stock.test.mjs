import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  buildClearInStockCookieHeader,
  buildInStockOffCookieHeader,
  IN_STOCK_PREF_COOKIE,
  resolveMarketplaceInStock,
} from "../src/lib/marketplace/in-stock.ts";
import {
  isListingAvailableForDiscovery,
  uniqueHomeListings,
} from "../src/lib/home.ts";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

const NOW_MS = Date.parse("2026-12-11T12:00:00+08:00");

function makeListing(id, overrides = {}) {
  return {
    id,
    slug: id,
    sellerId: "seller-1",
    title: id,
    description: "",
    priceSen: 1000,
    categoryId: "cat-1",
    categoryName: "General",
    listingType: "business",
    condition: null,
    availableStock: 5,
    campusArea: "UMSKAL",
    sellerDisplayName: "Student Seller",
    sellerBadge: "Student",
    imageUrl: null,
    imageAlt: id,
    createdAt: "2026-12-10T10:00:00Z",
    ...overrides,
  };
}

test("Marketplace inStock defaults ON for student, staff, and guest; respects explicit OFF & isolates accounts", () => {
  assert.equal(resolveMarketplaceInStock({ userId: "student-1" }), true);
  assert.equal(resolveMarketplaceInStock({ userId: "staff-1" }), true);
  assert.equal(resolveMarketplaceInStock({ userId: null }), true);

  // Explicit URL override
  assert.equal(resolveMarketplaceInStock({ urlParam: "0", userId: "student-1" }), false);
  assert.equal(resolveMarketplaceInStock({ urlParam: "1", cookieValue: "u:student-1:0", userId: "student-1" }), true);

  // Matching user session cookie preserves OFF across navigation/refresh
  assert.equal(resolveMarketplaceInStock({ cookieValue: "u:student-1:0", userId: "student-1" }), false);
  assert.equal(resolveMarketplaceInStock({ cookieValue: "guest:0", userId: null }), false);

  // Account isolation: User A's OFF preference never leaks to User B or guest
  assert.equal(resolveMarketplaceInStock({ cookieValue: "u:student-1:0", userId: "student-2" }), true);
  assert.equal(resolveMarketplaceInStock({ cookieValue: "u:student-1:0", userId: null }), true);
  assert.equal(resolveMarketplaceInStock({ cookieValue: "guest:0", userId: "student-1" }), true);

  // Session cookie headers (no max-age on OFF so browser session scoped; max-age=0 on clear)
  const offHeader = buildInStockOffCookieHeader("student-1");
  assert.match(offHeader, new RegExp(`^${IN_STOCK_PREF_COOKIE}=`));
  assert.doesNotMatch(offHeader, /max-age/i);
  assert.match(buildClearInStockCookieHeader(), /max-age=0/);
});

test("Homepage discovery excludes sold-out & closed/expired pre-order listings before display limits while preserving services", () => {
  const listings = [
    makeListing("sold-out-1", { availableStock: 0, listingType: "preloved" }),
    makeListing("sold-out-2", { availableStock: 0, listingType: "business" }),
    makeListing("expired-preorder", {
      listingType: "food",
      availableStock: 4,
      foodSchedule: { mode: "pre_order", cutoff: "2026-12-10T10:00:00+08:00", closedAt: null },
    }),
    makeListing("closed-preorder", {
      listingType: "food",
      availableStock: 4,
      foodSchedule: { mode: "pre_order", cutoff: "2026-12-15T10:00:00+08:00", closedAt: "2026-12-11T08:00:00+08:00" },
    }),
    makeListing("free-item", { listingType: "free", availableStock: null }),
    makeListing("avail-1", { listingType: "business", availableStock: 3 }),
    makeListing("avail-2-service", { listingType: "service", availableStock: null }),
    makeListing("avail-3-open-preorder", {
      listingType: "food",
      availableStock: 2,
      foodSchedule: { mode: "pre_order", cutoff: "2026-12-15T10:00:00+08:00", closedAt: null },
    }),
    makeListing("avail-4-packaged", {
      listingType: "food",
      availableStock: 6,
      foodSchedule: { mode: "ready", cutoff: null, closedAt: null },
    }),
    makeListing("avail-5", { listingType: "preloved", availableStock: 1 }),
    makeListing("avail-6", { listingType: "business", availableStock: 2 }),
    makeListing("avail-7", { listingType: "business", availableStock: 2 }),
  ];

  const eligible = uniqueHomeListings(listings, NOW_MS);
  const firstSix = eligible.slice(0, 6);
  assert.equal(firstSix.length, 6);
  assert.deepEqual(
    firstSix.map((item) => item.id),
    [
      "avail-1",
      "avail-2-service",
      "avail-3-open-preorder",
      "avail-4-packaged",
      "avail-5",
      "avail-6",
    ]
  );
  assert.equal(isListingAvailableForDiscovery(makeListing("svc", { listingType: "service", availableStock: null }), NOW_MS), true);
  assert.equal(isListingAvailableForDiscovery(makeListing("free", { listingType: "free", availableStock: null }), NOW_MS), true);
});

test("MarketplaceShell, auth actions, discovery pages, original colours, and viva docs stay intact", () => {
  const shell = read("src/components/marketplace/MarketplaceShell.tsx");
  assert.match(shell, /if \(!inStockOnly\) params\.set\("inStock", "0"\);/);
  assert.match(shell, /!inStockOnly \? "stock" : ""/);
  assert.match(shell, /setInStockOnly\(true\);/);
  assert.match(shell, /buildInStockOffCookieHeader\(currentUserId\)/);

  const auth = read("src/app/auth/actions.ts");
  assert.equal((auth.match(/delete\(IN_STOCK_PREF_COOKIE\)/g) ?? []).length, 4);

  const mpPage = read("src/app/marketplace/page.tsx");
  assert.match(mpPage, /resolveMarketplaceInStock/);
  assert.match(mpPage, /bg-\[#F7F7F9\]/);

  const homePage = read("src/app/page.tsx");
  assert.match(homePage, /get_member_recommendations/);
  assert.match(homePage, /bg-\[#F7F7F9\]/);

  const detailPage = read("src/app/listings/[slug]/page.tsx");
  assert.match(detailPage, /\.limit\(24\)/);
  assert.match(detailPage, /if \(r\.kind !== "service" && availableStock !== null && availableStock <= 0\)/);

  assert.equal(existsSync(new URL("../docs/viva/00-QUICK-REFERENCE.md", import.meta.url)), true);
});
