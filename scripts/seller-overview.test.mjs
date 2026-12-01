import assert from "node:assert/strict";
import { getOrderPresentation } from "../src/lib/orders/lifecycle.ts";

const NOW = Date.parse("2026-11-28T09:00:00Z");

const sampleOrders = [
  { id: "o1", status: "paid", paymentStatus: "paid" },
  { id: "o2", status: "handed_over", paymentStatus: "paid" },
  { id: "o3", status: "paid", paymentStatus: "paid", hasFinancialIssue: true },
  { id: "o4", status: "paid", paymentStatus: "late_payment_review" },
  { id: "o5", status: "paid", paymentStatus: "paid", refundStatus: "pending_execution" },
  { id: "o6", status: "completed", paymentStatus: "paid" },
  { id: "o7", status: "pending_payment", paymentStatus: "pending" },
  { id: "o8", status: "disputed", paymentStatus: "paid" },
  { id: "o9", status: "refunded", paymentStatus: "paid" },
  { id: "o10", status: "cancelled", paymentStatus: "failed" },
];

const inProgressIds = sampleOrders
  .filter((o) => getOrderPresentation(o, NOW).tab === "in-progress")
  .map((o) => o.id);

assert.deepEqual(
  inProgressIds,
  ["o1", "o2"],
  "Effective In Progress grouping must only include clean paid/handed_over orders"
);

console.log("PASS: seller-overview.test.mjs (effective In Progress grouping verified)");
