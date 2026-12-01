import assert from "node:assert/strict";
import {
  filterAndSortSellerListings,
  formatListingPriceRange,
  getEffectiveListingStatus,
  getListingTypeTabKey,
  paginateItems,
} from "../src/lib/seller/listings-filter.ts";

const mk = (overrides) => ({
  id: "l1",
  title: "Item",
  kind: "business",
  isFood: false,
  availabilityMode: "ready",
  hasVariants: false,
  minPriceSen: 1000,
  maxPriceSen: 1000,
  createdAt: "2026-11-20T08:00:00Z",
  categoryId: "c1",
  categoryName: "Fashion & Apparel",
  collectionAreaName: "UMSKAL",
  priceSen: 1000,
  quantity: 5,
  reservedQuantity: 0,
  availableStock: 5,
  status: "published",
  condition: null,
  imageUrl: null,
  publishedAt: "2026-11-20T08:00:00Z",
  updatedAt: "2026-11-27T08:00:00Z",
  ...overrides,
});

const dataset = [
  mk({ id: "biz1", title: "Cotton T-Shirt", kind: "business", isFood: false, categoryId: "c-fash", categoryName: "Fashion & Apparel", priceSen: 2000, minPriceSen: 1800, maxPriceSen: 2500, hasVariants: true, availableStock: 10, updatedAt: "2026-11-27T10:00:00Z" }),
  mk({ id: "food1", title: "Brownies", kind: "business", isFood: true, availabilityMode: "pre_order", foodStatus: "Pre-order Open", categoryId: "c-food", categoryName: "Campus Food & Snacks", priceSen: 600, minPriceSen: 600, maxPriceSen: 600, availableStock: 24, updatedAt: "2026-11-27T12:00:00Z" }),
  mk({ id: "food2", title: "Nasi Lemak", kind: "business", isFood: true, availabilityMode: "pre_order", foodStatus: "Sold Out", categoryId: "c-food", categoryName: "Campus Food & Snacks", priceSen: 500, minPriceSen: 500, maxPriceSen: 500, availableStock: 0, updatedAt: "2026-11-26T12:00:00Z" }),
  mk({ id: "pre1", title: "Calculator", kind: "preloved", isFood: false, categoryId: "c-elec", categoryName: "Electronics & Gadgets", priceSen: 5000, minPriceSen: 5000, maxPriceSen: 5000, availableStock: 1, updatedAt: "2026-11-27T09:00:00Z" }),
  mk({ id: "srv1", title: "Poster Design", kind: "service", isFood: false, categoryId: "c-des", categoryName: "Design, Photo & Video", priceSen: 1500, minPriceSen: 1500, maxPriceSen: 1500, availableStock: 0, updatedAt: "2026-11-25T09:00:00Z" }),
  mk({ id: "drf1", title: "Draft Hoodie", kind: "business", isFood: false, status: "draft", categoryId: "c-fash", categoryName: "Fashion & Apparel", priceSen: 4500, minPriceSen: 4500, maxPriceSen: 4500, availableStock: 3, updatedAt: "2026-11-24T09:00:00Z" }),
];

// 1. Mutually exclusive tab classification (food separated from non-food business)
assert.equal(getListingTypeTabKey(dataset[0]), "business");
assert.equal(getListingTypeTabKey(dataset[1]), "food");
assert.equal(getListingTypeTabKey(dataset[3]), "preloved");
assert.equal(getListingTypeTabKey(dataset[4]), "service");

// 2. Variation price range formatting
assert.equal(formatListingPriceRange(dataset[0]), "18.00 – 25.00");
assert.equal(formatListingPriceRange(dataset[3]), "50.00");

// 3. Effective status (services never marked Out of Stock)
assert.equal(getEffectiveListingStatus(dataset[1]).label, "Pre-order Open");
assert.equal(getEffectiveListingStatus(dataset[2]).isOutOfStock, true);
assert.equal(getEffectiveListingStatus(dataset[4]).label, "Service Active");
assert.equal(getEffectiveListingStatus(dataset[4]).isOutOfStock, false);
assert.equal(getEffectiveListingStatus(dataset[5]).label, "Draft");

// 4. Filtering & sorting
const onlyFood = filterAndSortSellerListings(dataset, {
  typeTab: "food",
  query: "",
  statusFilter: "all",
  categoryFilter: "",
  sort: "price_asc",
});
assert.deepEqual(onlyFood.map((i) => i.id), ["food2", "food1"]);

const onlyOutOfStock = filterAndSortSellerListings(dataset, {
  typeTab: "all",
  query: "",
  statusFilter: "out_of_stock",
  categoryFilter: "",
  sort: "updated_desc",
});
assert.deepEqual(onlyOutOfStock.map((i) => i.id), ["food2"]);

const bySpecificCategory = filterAndSortSellerListings(dataset, {
  typeTab: "all",
  query: "calc",
  statusFilter: "all",
  categoryFilter: "c-elec",
  sort: "updated_desc",
});
assert.deepEqual(bySpecificCategory.map((i) => i.id), ["pre1"]);

// 5. Pagination clamping when deleting last item on page 2
const pageClamped = paginateItems(dataset, 3, 10);
assert.equal(pageClamped.page, 1);
assert.equal(pageClamped.startIndex, 1);
assert.equal(pageClamped.endIndex, 6);

const pageTwoOfSix = paginateItems(dataset, 2, 4);
assert.equal(pageTwoOfSix.page, 2);
assert.equal(pageTwoOfSix.items.length, 2);
assert.equal(pageTwoOfSix.startIndex, 5);
assert.equal(pageTwoOfSix.endIndex, 6);

console.log("PASS: seller-listings.test.mjs (all assertions passed)");
