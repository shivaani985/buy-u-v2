import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { foodAvailability, readFoodForm } from "../src/lib/food.ts";
import { mapAtomicUpdateError } from "../src/lib/seller/listing-edit.ts";
import { evaluateToyyibPayVerification } from "../src/lib/payments/toyyibpay.ts";

function readyForm(values) {
  const form = new FormData();
  Object.entries(values).forEach(([key, value]) => form.set(key, value));
  return form;
}

const now = Date.parse("2026-11-26T00:00:00Z");
const preorder = {
  availabilityMode: "pre_order",
  preorderCloseAt: "2026-11-27T02:00:00Z",
  pickupWindowStart: "2026-11-27T04:00:00Z",
  pickupWindowEnd: "2026-11-27T06:00:00Z",
};

test("Packaged Food requires acknowledgment on publish and clears unused terms", () => {
  const form = readyForm({ availabilityMode: "ready", preorderCloseAt: "2026-11-27T10:00" });
  assert.ok(readFoodForm(form, true, true, now).error);
  assert.equal(readFoodForm(form, true, false, now).error, null);
  form.set("packagedFoodAcknowledged", "on");
  const { payload, error } = readFoodForm(form, true, true, now);
  assert.equal(error, null);
  assert.equal(payload.packaged_food_acknowledged, true);
  assert.equal(payload.preorder_close_at, null);
});

test("Pre-order schedules validate against MYT and reject impossible dates and past cutoff", () => {
  const base = {
    availabilityMode: "pre_order", preorderCloseAt: "2026-11-27T10:00",
    collectionDate: "2026-11-27", collectionStart: "12:00", collectionEnd: "14:00",
  };
  const { payload, error } = readFoodForm(readyForm(base), true, true, now);
  assert.equal(error, null);
  assert.equal(payload.preorder_close_at, "2026-11-27T02:00:00.000Z");
  assert.equal(payload.pickup_window_end, "2026-11-27T06:00:00.000Z");

  assert.equal(
    readFoodForm(readyForm(base), true, true, Date.parse(preorder.preorderCloseAt)).error,
    "Please select a future pre-order deadline."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, collectionStart: "10:00" }), true, true, now).error,
    "The pre-order deadline must be before the collection start time."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, collectionStart: "09:30" }), true, true, now).error,
    "The pre-order deadline must be before the collection start time."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, collectionEnd: "12:00" }), true, true, now).error,
    "The collection end time must be later than the start time."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, collectionEnd: "11:00" }), true, true, now).error,
    "The collection end time must be later than the start time."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, collectionDate: "2026-11-31" }), true, true, now).error,
    "Please complete all required pre-order and collection dates and times."
  );
  assert.equal(
    readFoodForm(readyForm({ ...base, preorderCloseAt: "" }), true, true, now).error,
    "Please complete all required pre-order and collection dates and times."
  );
  // Locked past cutoff stays valid on edit when window ordering remains valid
  assert.equal(
    readFoodForm(readyForm(base), true, true, Date.parse(preorder.preorderCloseAt), true).error,
    null
  );
});

test("Pending reservations differ from paid exhaustion and release cannot reopen a closed event", () => {
  assert.equal(foodAvailability(preorder, 30, 30, now), "Temporarily Unavailable");
  assert.equal(foodAvailability(preorder, 30, 29, now), "Pre-order Open");
  assert.equal(foodAvailability({ ...preorder, closedAt: "2026-11-26T00:00:00Z" }, 30, 0, now), "Pre-order Closed");
  assert.equal(foodAvailability(preorder, 0, 0, now), "Temporarily Unavailable");
  assert.equal(foodAvailability({ ...preorder, closedAt: new Date(now).toISOString() }, 0, 0, now), "Sold Out");
  assert.equal(foodAvailability(preorder, 30, 0, Date.parse(preorder.preorderCloseAt)), "Pre-order Closed");
});

test("late verified payments go to review even when ToyyibPay includes a plausible payment date", () => {
  const input = {
    source: "verified_server_transaction", nowMs: now, expectedBillCode: "bill123",
    order: { orderCode: "CHK-1", status: "pending_payment", totalPaidSen: 600, paidAt: null,
      paymentDeadlineIso: new Date(now - 1000).toISOString(), existingTransactionRef: null },
    transaction: { billCode: "bill123", billExternalReferenceNo: "CHK-1", billpaymentStatus: "1",
      billpaymentAmount: "6.00", billpaymentInvoiceNo: "invoice123", billPaymentDate: "26-11-2026 07:59:00" },
  };
  assert.equal(evaluateToyyibPayVerification(input).action, "late_payment_reconciliation");
  assert.equal(evaluateToyyibPayVerification({ ...input, source: "raw_webhook" }).action, "await_verification");
  for (const fields of [{ billCode: "mismatch" }, { billExternalReferenceNo: "mismatch" },
    { billpaymentInvoiceNo: "" }, { billpaymentAmount: "6.01" }]) {
    assert.equal(evaluateToyyibPayVerification({ ...input, transaction: { ...input.transaction, ...fields } }).action, "reject");
  }
});

test("both SQL rollback verifiers embed their standalone migration and force deferred constraints", () => {
  for (const file of ["phase-10f-food-listings", "phase-10f-hardening"]) {
    const read = (suffix) => readFileSync(new URL(`../docs/sql/${file}${suffix}.sql`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
    const migrationBody = read("").match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)?.[1];
    const verifier = read(".verify");
    assert.ok(migrationBody);
    assert.equal(migrationBody, verifier.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)?.[1]);
    assert.match(verifier, /SET CONSTRAINTS ALL IMMEDIATE;\s*ROLLBACK;\s*$/);
  }
});

test("FOOD_ORDER_CUTOFF_INVALID maps to specific user-friendly messages on create and edit", () => {
  assert.equal(
    mapAtomicUpdateError("FOOD_ORDER_CUTOFF_INVALID", {
      preorderCloseAt: "2026-11-25T10:00:00Z",
      pickupWindowStart: "2026-11-27T04:00:00Z",
      now,
    }),
    "Please select a future pre-order deadline."
  );
  assert.equal(
    mapAtomicUpdateError("FOOD_ORDER_CUTOFF_INVALID", {
      preorderCloseAt: "2026-11-27T05:00:00Z",
      pickupWindowStart: "2026-11-27T04:00:00Z",
      now,
    }),
    "The pre-order deadline must be before the collection start time."
  );
  assert.equal(
    mapAtomicUpdateError("PAYOUT_ACCOUNT_REQUIRED"),
    "Please set up your bank payout account in Seller Withdrawals before publishing a listing."
  );
  assert.equal(
    mapAtomicUpdateError("FOOD_ORDER_CUTOFF_INVALID"),
    "Please select a future pre-order deadline before the collection start time."
  );
  const actions = readFileSync(new URL("../src/app/seller/actions.ts", import.meta.url), "utf8");
  assert.equal(
    (actions.match(/mapAtomicUpdateError\(/g) ?? []).length,
    4
  );
});
