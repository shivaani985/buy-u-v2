import assert from "node:assert/strict";
import { test } from "node:test";
import { validateListingInput } from "../src/lib/seller/validation.ts";
import { mapAtomicUpdateError, validateListingEditInput } from "../src/lib/seller/listing-edit.ts";
import { LISTING_TITLE_ERROR, normalizeListingTitle } from "../src/lib/seller/listing-title.ts";

const draft = {
  description: "A synthetic listing for title validation.",
  listingType: "preloved",
  categoryId: "electronics",
  priceRm: "7.00",
  quantity: 1,
  collectionAreaId: "",
  condition: "",
  status: "draft",
  rulesAcknowledged: false,
};

const edit = {
  ...draft,
  currentStatus: "draft",
  currentReservedQuantity: 0,
  targetStatus: "draft",
  allowOffers: false,
  keptPhotoPaths: [],
  newPhotoCount: 0,
  hasVariants: false,
  optionGroups: [],
  variants: [],
  existingVariants: [],
  referencedVariantIds: new Set(),
};

test("listing title length uses trimmed Unicode code points on create and edit", () => {
  const cases = [
    ["1234", null], ["12345", "12345"],
    ["x".repeat(100), "x".repeat(100)], ["x".repeat(101), null],
    ["😀".repeat(4), null], ["😀".repeat(5), "😀".repeat(5)],
    ["😀".repeat(100), "😀".repeat(100)], ["😀".repeat(101), null],
    ["  A&B — 7\" (Blue) ☕  ", 'A&B — 7" (Blue) ☕'],
    ["\t 1234 \n", null], ["\t 12345 \n", "12345"], [" \t\n ", null],
  ];
  for (const [title, expected] of cases) {
    assert.equal(normalizeListingTitle(title), expected);
    for (const result of [
      validateListingInput({ ...draft, title }),
      validateListingEditInput({ ...edit, title }),
    ]) {
      if (expected === null) assert.deepEqual(result, { ok: false, error: LISTING_TITLE_ERROR });
      else {
        assert.equal(result.ok, true);
        assert.equal(result.data.title, expected);
      }
    }
  }
});

test("the hosted title constraint error maps to the actionable message", () => {
  assert.equal(
    mapAtomicUpdateError('new row for relation "listings" violates check constraint "listings_title_check"'),
    "Enter a listing title between 5 and 100 characters.",
  );
});
