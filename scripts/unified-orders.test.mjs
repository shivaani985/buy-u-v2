import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateBuyerDisputeEligibility } from "../src/lib/disputes/validation.ts";
import { isEligibleForWithdrawalRelease } from "../src/lib/financials/policy.ts";
import {
  formatCollectionNotStartedMessage,
  getPreorderCollectionStart,
  isBeforePreorderCollectionStart,
  isUnpaidOrderCancellable,
} from "../src/lib/orders/lifecycle.ts";
import { readOrderPages, readOrderRelations } from "../src/lib/orders/read.ts";
import { withOrderListQuery } from "../src/lib/orders/navigation.ts";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("Phase 10O verification embeds the exact standalone migration body in one rollback transaction", () => {
  const migration = read("docs/sql/phase-10o-unified-order-completion.sql");
  const verification = read("docs/sql/phase-10o-unified-order-completion.verify.sql");
  const standalone = migration.match(/^BEGIN;\n\n([\s\S]+)\n\nCOMMIT;\n?$/)?.[1];
  const embedded = verification.match(/-- BEGIN EXACT STANDALONE MIGRATION BODY\n([\s\S]+)\n-- END EXACT STANDALONE MIGRATION BODY/)?.[1];
  assert.ok(standalone && embedded);
  assert.equal(embedded, standalone);
  assert.equal((verification.match(/^BEGIN;$/gm) ?? []).length, 1);
  assert.doesNotMatch(verification, /^COMMIT;/m);
  assert.match(verification, /\nROLLBACK;\n?$/);
});

test("stored seven-day deadlines remain authoritative for disputes and withdrawals", () => {
  const completedAt = "2026-11-08T03:00:00Z";
  const protectionExpiresAt = "2026-11-15T03:00:00Z";
  const before = Date.parse(protectionExpiresAt) - 1;
  const at = Date.parse(protectionExpiresAt);
  const order = { status: "completed", paidAt: completedAt, completedAt, protectionExpiresAt, hasActiveDispute: false };
  assert.equal(evaluateBuyerDisputeEligibility({ ...order, nowMs: before }).eligible, true);
  assert.equal(evaluateBuyerDisputeEligibility({ ...order, nowMs: at }).eligible, false);
  assert.equal(isEligibleForWithdrawalRelease(completedAt, before, protectionExpiresAt), false);
  assert.equal(isEligibleForWithdrawalRelease(completedAt, at, protectionExpiresAt), true);
});

test("order detail navigation preserves only supported list controls", () => {
  assert.equal(withOrderListQuery("/orders", {
    status: "to-pay", type: "services", q: "A & B", sort: "oldest", review: "1", url: "https://example.test",
  }), "/orders?status=to-pay&type=services&q=A+%26+B&sort=oldest");
  assert.equal(withOrderListQuery("/orders", { status: ["completed", "cancelled"] }), "/orders");
});

test("plain PINs are fetched only through the acknowledged buyer operation", () => {
  const actions = read("src/app/orders/actions.ts");
  for (const file of ["src/lib/orders/data.ts", "src/lib/orders/seller-data.ts", "src/app/orders/return/page.tsx"]) {
    assert.doesNotMatch(read(file).replace(/^\s*\*.*$/gm, ""), /get_buyer_order_pickup_pins|reveal_order_completion_pin|\bpickup_pin\b|\bpickupPin\b/);
  }
  assert.match(actions, /acknowledged !== true/);
  assert.match(actions, /rpc\("reveal_order_completion_pin"/);
  assert.match(actions, /p_acknowledged: true/);
});

test("payment resumes verify reusable bills and temporary gateway failures receive a retryable callback response", () => {
  const library = read("src/lib/payments/toyyibpay-server.ts");
  const checkout = read("src/components/checkout/CheckoutClient.tsx");
  const callback = read("src/app/api/payments/toyyibpay/callback/route.ts");
  assert.equal((library.match(/await getBillResumeError\(claim\.bill_code/g) ?? []).length, 2);
  assert.match(library, /result\.outcome === "late_payment_reconciliation"/);
  assert.doesNotMatch(checkout, /href=\{readyCheckout\.billUrl\}/);
  assert.match(callback, /status: 503/);
});

test("order data reads preserve every page and bound relation filter size", async () => {
  const orders = Array.from({ length: 501 }, (_, index) => index);
  const pages = await readOrderPages(async (first, last) => ({ data: orders.slice(first, last + 1), error: null }));
  assert.deepEqual(pages.data, orders);

  const ids = Array.from({ length: 121 }, (_, index) => String(index));
  const batchSizes = [];
  const related = await readOrderRelations(ids, async (batch) => {
    batchSizes.push(batch.length);
    return { data: batch, error: null };
  });
  assert.deepEqual(batchSizes, [60, 60, 1]);
  assert.deepEqual(related.data, ids);
});

test("unpaid order cancellation eligibility covers To Pay only and SQL verifier preserves parity", () => {
  const now = Date.parse("2026-11-27T02:00:00Z");
  const activeDeadline = "2026-11-27T02:15:00Z";
  assert.equal(
    isUnpaidOrderCancellable({ status: "pending_payment", paymentDeadline: activeDeadline }, now),
    true
  );
  assert.equal(isUnpaidOrderCancellable({ status: "pending_payment", paymentDeadline: "2026-11-27T02:00:00Z" }, now), true);
  for (const blockedCase of [
    { status: "pending_payment", paymentDeadline: activeDeadline, paidAt: "2026-11-27T01:59:00Z" },
    { status: "pending_payment", paymentDeadline: activeDeadline, paymentStatus: "late_payment_review" },
    { status: "pending_payment", paymentDeadline: activeDeadline, hasFinancialIssue: true },
    { status: "pending_payment", paymentDeadline: activeDeadline, refundStatus: "pending_execution" },
    { status: "paid", paymentDeadline: activeDeadline },
    { status: "completed", paymentDeadline: activeDeadline },
    { status: "disputed", paymentDeadline: activeDeadline },
    { status: "cancelled", paymentDeadline: activeDeadline },
    { status: "expired", paymentDeadline: activeDeadline },
  ]) {
    assert.equal(isUnpaidOrderCancellable(blockedCase, now), false);
  }

  const migration = read("docs/sql/phase-10-unpaid-order-cancellation.sql");
  const verification = read("docs/sql/phase-10-unpaid-order-cancellation.verify.sql");
  const standalone = migration.match(/\nBEGIN;\n\n([\s\S]+)\n\nCOMMIT;\n?$/)?.[1];
  const embedded = verification.match(
    /-- 1\. EXACT EMBEDDED MIGRATION BODY \(docs\/sql\/phase-10-unpaid-order-cancellation\.sql\)\n-- =============================================================================\n\n([\s\S]+?)\n\n-- =============================================================================\n-- 2\. ROLLBACK VERIFICATION TESTS/
  )?.[1];
  assert.ok(standalone && embedded);
  assert.equal(embedded, standalone);
  assert.match(verification, /\nSET CONSTRAINTS ALL IMMEDIATE;\nROLLBACK;\n?$/);
  assert.match(migration, /DROP FUNCTION IF EXISTS public\.cancel_unpaid_order_or_checkout_atomic\(uuid, uuid\);/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.cancel_unpaid_order_or_checkout_atomic\(uuid, uuid, uuid, text\) FROM PUBLIC, anon, authenticated;/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.cancel_unpaid_order_or_checkout_atomic\(uuid, uuid, uuid, text\) TO service_role;/);
  assert.match(verification, /array_length\(v_child_orders, 1\) <> 4/);
  assert.match(verification, /v_cancel\.cancelled_count <> 4/);

  const actions = read("src/app/orders/actions.ts");
  assert.match(actions, /verifyAndReconcileBillPayment/);
  assert.match(actions, /service\.rpc\(\s*"cancel_unpaid_order_or_checkout_atomic"/);
  assert.doesNotMatch(actions, /supabase\.rpc\(\s*"cancel_unpaid_order_or_checkout_atomic"/);
  assert.match(actions, /p_buyer_id:\s*buyerId/);
  assert.match(actions, /p_expected_bill_code:\s*billCode/);
  assert.match(actions, /BILL_STATE_AMBIGUOUS/);
  assert.match(actions, /BILL_STATE_CHANGED/);
  const controls = read("src/components/orders/OrderControls.tsx");
  assert.match(controls, /Cancel Order/);
  assert.match(controls, /role="dialog"/);
});

test("FOD03: Pre-order Food blocks PIN reveal and completion before purchased pickup_window_start", () => {
  const start = "2026-11-28T04:00:00.000Z"; // 28 Nov 2026, 12:00 pm MYT
  assert.equal(
    getPreorderCollectionStart([
      { isFood: true, availabilityMode: "pre_order", pickupWindowStart: start },
    ]),
    start
  );
  // Packaged Food, ordinary product, and service are unaffected
  assert.equal(
    getPreorderCollectionStart([
      { isFood: true, availabilityMode: "ready", pickupWindowStart: start },
      { isFood: false, availabilityMode: "ready", pickupWindowStart: null },
      { isFood: false, availabilityMode: "pre_order", pickupWindowStart: start },
    ]),
    null
  );

  // Strictly before start -> blocked; at exact start or after end -> allowed
  const startMs = Date.parse(start);
  assert.equal(isBeforePreorderCollectionStart(start, startMs - 1), true);
  assert.equal(isBeforePreorderCollectionStart(start, startMs), false);
  assert.equal(isBeforePreorderCollectionStart(start, startMs + 5 * 60 * 60 * 1000), false);
  assert.equal(isBeforePreorderCollectionStart(null, startMs - 1), false);

  const msg = formatCollectionNotStartedMessage(start);
  assert.match(msg, /^Collection has not started yet\. Available from .+ MYT\.$/);

  const migration = read("docs/sql/phase-10f-preorder-early-completion-guard.sql");
  const verification = read("docs/sql/phase-10f-preorder-early-completion-guard.verify.sql");
  const standalone = migration.match(/\nBEGIN;\n\n([\s\S]+)\n\nCOMMIT;\n?$/)?.[1];
  const embedded = verification.match(
    /-- 1\. EXACT EMBEDDED MIGRATION BODY \(docs\/sql\/phase-10f-preorder-early-completion-guard\.sql\)\n-- =============================================================================\n\n([\s\S]+?)\n\n-- =============================================================================\n-- 2\. ROLLBACK VERIFICATION TESTS/
  )?.[1];
  assert.ok(standalone && embedded);
  assert.equal(embedded, standalone);
  assert.match(verification, /\nSET CONSTRAINTS ALL IMMEDIATE;\nROLLBACK;\n?$/);

  const actions = read("src/app/orders/actions.ts");
  assert.match(actions, /readOrderPreorderCollectionStart/);
  assert.match(actions, /COLLECTION_NOT_STARTED/);
  assert.match(read("src/components/orders/CompletionPin.tsx"), /isBeforePreorderCollectionStart/);
  assert.match(read("src/components/orders/SellerCompleteOrder.tsx"), /isBeforePreorderCollectionStart/);
});
