import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cartHasPhysicalItems } from "../src/lib/buyer/cart.ts";
import { shouldShowSafeCollectionReminder } from "../src/lib/orders/lifecycle.ts";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("CH01-CH03: cartHasPhysicalItems handles physical, mixed, service-only, and empty carts", () => {
  assert.equal(cartHasPhysicalItems({ groups: [] }), false);
  assert.equal(
    cartHasPhysicalItems({
      groups: [{ items: [{ isService: true }] }],
    }),
    false
  );
  assert.equal(
    cartHasPhysicalItems({
      groups: [{ items: [{ isService: false }] }],
    }),
    true
  );
  assert.equal(
    cartHasPhysicalItems({
      groups: [{ items: [{ isService: true }, { isService: false }] }],
    }),
    true
  );
  assert.equal(
    cartHasPhysicalItems({
      groups: [{ items: [{ isService: undefined }] }],
    }),
    true
  );
});

test("CH04 & CH10 & CH11: Cart notice placement, exact wording, colours, and excluded pages", () => {
  const cart = read("src/components/cart/CartClient.tsx");
  const idxNotice = cart.indexOf("Campus handover only");
  const idxSelectAll = cart.indexOf("Select all available");
  assert.ok(idxNotice > -1 && idxSelectAll > -1 && idxNotice < idxSelectAll);
  assert.match(cart, /role="note"/);
  assert.match(cart, /#FFFBEA/);
  assert.match(cart, /#F5D66B/);
  assert.match(cart, /#FDE68A/);
  assert.match(cart, /#4E2A84/);
  assert.match(
    cart,
    /Physical items must be collected within UMSKAL\. Shipping and\s+courier delivery are not supported\. Arrange collection with your\s+seller at a safe campus location\./
  );

  // Excluded pages must not receive these new notices
  const checkout = read("src/components/checkout/CheckoutClient.tsx");
  assert.doesNotMatch(checkout, /Campus handover only|Before confirming collection/);
});

test("CH05-CH09: shouldShowSafeCollectionReminder enforces status, refund, dispute, and service rules", () => {
  const base = {
    isServiceOrder: false,
    items: [{ isService: false }],
    status: "paid",
    paymentVerified: true,
    reviewing: false,
    blocked: false,
    refundStatus: null,
    refundType: null,
  };

  // CH05: paid and handed_over physical orders (including food) show reminder
  assert.equal(shouldShowSafeCollectionReminder(base), true);
  assert.equal(shouldShowSafeCollectionReminder({ ...base, status: "handed_over" }), true);

  // CH07: completed, cancelled, expired, pending_payment, blocked, unverified, late-review, and fully refunded hide reminder
  for (const status of ["completed", "cancelled", "expired", "pending_payment", "disputed"]) {
    assert.equal(shouldShowSafeCollectionReminder({ ...base, status }), false);
  }
  assert.equal(shouldShowSafeCollectionReminder({ ...base, paymentVerified: false }), false);
  assert.equal(shouldShowSafeCollectionReminder({ ...base, reviewing: true }), false);
  assert.equal(shouldShowSafeCollectionReminder({ ...base, blocked: true }), false);
  assert.equal(
    shouldShowSafeCollectionReminder({ ...base, refundStatus: "succeeded", refundType: "full" }),
    false
  );
  // Partial refund with active paid order still shows reminder
  assert.equal(
    shouldShowSafeCollectionReminder({ ...base, refundStatus: "succeeded", refundType: "partial" }),
    true
  );

  // CH08: service-only orders never show physical collection reminder
  assert.equal(
    shouldShowSafeCollectionReminder({ ...base, isServiceOrder: true, items: [{ isService: true }] }),
    false
  );
});

test("CH06 & CH09 & CH10: BuyerOrderDetails places lavender reminder under Purchased Items while CompletionPin stays first in aside", () => {
  const details = read("src/components/orders/BuyerOrderDetails.tsx");
  const idxPin = details.indexOf("<CompletionPin");
  const idxItems = details.indexOf("<OrderItems");
  const idxReminder = details.indexOf("Before confirming collection");
  assert.ok(idxPin > -1 && idxItems > -1 && idxReminder > -1);
  assert.ok(idxPin < idxItems && idxItems < idxReminder);
  assert.match(details, /#F0EDF7/);
  assert.match(details, /Meet your seller at a safe campus location\./);
  assert.match(details, /Inspect the item and ensure it matches the listing\./);
  assert.match(
    details,
    /Only share your pickup PIN after receiving and checking your\s+item\./
  );
  assert.match(
    details,
    /If there is a problem with your purchase, use the available\s+dispute\s+or\s+support options\./
  );
});
