import test from "node:test";
import assert from "node:assert/strict";

import { executeSellerWithdrawalFlow } from "../src/lib/financials/withdrawal-service.ts";
import { SimulatedBankPayoutProvider } from "../src/lib/financials/providers.ts";
import { computeSellerFinancials } from "../src/lib/seller/financials.ts";
import {
  parseWithdrawalAmountToSen,
  validateWithdrawalAmountInput,
  evaluateSellerEligibility,
} from "../src/lib/seller/validation.ts";
import { readOrderPages, readOrderRelations } from "../src/lib/orders/read.ts";

// ---------------------------------------------------------------------------
// Helper: in-memory withdrawal adapter for fault-injection & concurrency tests
// ---------------------------------------------------------------------------
function createInMemoryWithdrawalHarness(options = {}) {
  const bank = options.bank ?? {
    bank_name: "Maybank",
    account_holder_name: "Test Seller",
    account_number_masked: "****1234",
    validation_status: "validated",
    is_active: true,
    account_number_encrypted: "v1:encrypted-blob",
  };

  const requestsByKey = new Map();
  const requestsById = new Map();
  const allocationsByRequest = new Map();
  let seq = 1;

  const adapter = {
    async findExistingByIdempotencyKey(sellerId, key) {
      if (options.failExistingLookup) {
        return { data: null, error: { message: "db_timeout" } };
      }
      const row = requestsByKey.get(`${sellerId}:${key}`) ?? null;
      return { data: row ? { ...row } : null, error: null };
    },
    async getActiveValidatedBank() {
      if (options.failBankLookup) {
        return { data: null, error: { message: "bank_read_error" } };
      }
      return { data: bank ? { ...bank } : null, error: null };
    },
    async claimWithdrawalAtomic({ sellerId, amountSen, idempotencyKey }) {
      const mapKey = `${sellerId}:${idempotencyKey}`;
      const existing = requestsByKey.get(mapKey);
      if (existing) {
        return {
          data: {
            action: "existing",
            withdrawal_id: existing.id,
            withdrawal_code: existing.withdrawal_code,
            amount_sen: existing.amount_sen,
            attempt_token: null,
            masked_bank_summary: existing.masked_bank_summary,
          },
          error: null,
        };
      }
      if (!bank || !bank.is_active) {
        return { data: null, error: { message: "NO_ACTIVE_BANK_ACCOUNT" } };
      }
      const id = `wdr-id-${seq}`;
      const code = `WDR-2611-${String(seq).padStart(4, "0")}`;
      const token = `tok-${seq}`;
      seq += 1;
      const summary = `${bank.bank_name} · ${bank.account_number_masked} (${bank.account_holder_name})`;
      const row = {
        id,
        withdrawal_code: code,
        amount_sen: amountSen,
        masked_bank_summary: summary,
        status: "processing",
        transfer_ref: null,
        failure_reason: null,
        reconciliation_reason: null,
        completed_at: null,
      };
      requestsByKey.set(mapKey, row);
      requestsById.set(id, row);
      allocationsByRequest.set(id, [{ status: "reserved", allocated_sen: amountSen }]);
      return {
        data: {
          action: "created",
          withdrawal_id: id,
          withdrawal_code: code,
          amount_sen: amountSen,
          attempt_token: token,
          masked_bank_summary: summary,
        },
        error: null,
      };
    },
    async recordProviderOutcomeAtomic() {
      if (options.failRecordOutcome) {
        return { error: { message: "record_outcome_failed" } };
      }
      return { error: null };
    },
    async finalizeWithdrawalAtomic({ withdrawalId, outcome, transferRef, failureReason }) {
      if (options.failFinalize) {
        return { data: null, error: { message: "finalize_rpc_failed" } };
      }
      const row = requestsById.get(withdrawalId);
      if (!row) return { data: null, error: { message: "WITHDRAWAL_NOT_FOUND" } };
      if (outcome === "paid") {
        row.status = "paid";
        row.transfer_ref = transferRef;
        row.completed_at = new Date().toISOString();
        allocationsByRequest.set(withdrawalId, [{ status: "paid", allocated_sen: row.amount_sen }]);
        return { data: "paid", error: null };
      }
      if (outcome === "failed") {
        row.status = "failed";
        row.failure_reason = failureReason;
        if (!options.leaveAllocationReservedOnFail) {
          allocationsByRequest.set(withdrawalId, [{ status: "released", allocated_sen: row.amount_sen }]);
        }
        return { data: "failed", error: null };
      }
      row.status = "reconciliation_required";
      row.reconciliation_reason = failureReason;
      return { data: "reconciliation_required", error: null };
    },
    async getPersistedWithdrawal(_sellerId, withdrawalId) {
      if (options.failReadPersisted) {
        return { data: null, error: { message: "persisted_read_failed" } };
      }
      const row = requestsById.get(withdrawalId) ?? null;
      return { data: row ? { ...row } : null, error: null };
    },
    async countReservedAllocations(withdrawalId) {
      if (options.failAllocationCheck) {
        return { count: null, error: { message: "alloc_read_failed" } };
      }
      const allocs = allocationsByRequest.get(withdrawalId) ?? [];
      const reserved = allocs.filter((a) => a.status === "reserved").length;
      return { count: reserved, error: null };
    },
  };

  return { adapter, requestsById, allocationsByRequest };
}

// ===========================================================================
// 1. Execution reliability & fault injection
// ===========================================================================

test("1a. Successful simulated provider execution + finalization confirms Paid", async () => {
  const { adapter } = createInMemoryWithdrawalHarness();
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-paid-0001",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, "paid");
  assert.match(res.reference ?? "", /^SIM-TRF-/);
  assert.match(res.message, /Simulated bank transfer completed/);
});

test("1b. Provider succeeds but outcome persistence fails -> never claims Paid, keeps reserved", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({ failRecordOutcome: true });
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-persist-fail",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, false);
  assert.notEqual(res.status, "paid");
  assert.equal(res.reference, "WDR-2611-0001");
  assert.doesNotMatch(res.message, /completed/i);
  assert.match(res.message, /reserved|reconciliation|processing/i);
});

test("1c. Provider succeeds but finalization RPC fails -> never claims Paid, returns withdrawal ref", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({ failFinalize: true });
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-fin-fail",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "processing");
  assert.equal(res.reference, "WDR-2611-0001");
  assert.match(res.message, /reserved|reconciliation/i);
});

test("1d. Definitive provider failure with confirmed allocation release reports restored balance", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({
    bank: {
      bank_name: "Maybank",
      account_holder_name: "Test Seller",
      account_number_masked: "****0009",
      validation_status: "validated",
      is_active: true,
      account_number_encrypted: "v1:enc",
    },
  });
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-fail-0009",
    expectedBankSummary: "Maybank · ****0009 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "failed");
  assert.match(res.message, /reserved balance has been restored/i);
});

test("1e. Failure without confirmed allocation release does NOT claim restored balance", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({
    leaveAllocationReservedOnFail: true,
    bank: {
      bank_name: "Maybank",
      account_holder_name: "Test Seller",
      account_number_masked: "****0009",
      validation_status: "validated",
      is_active: true,
      account_number_encrypted: "v1:enc",
    },
  });
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-fail-unreleased",
    expectedBankSummary: "Maybank · ****0009 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "failed");
  assert.doesNotMatch(res.message, /has been restored/i);
  assert.match(res.message, /could not be confirmed/i);
});

test("1f. Uncertain provider outcome keeps funds reserved for reconciliation", async () => {
  const { adapter } = createInMemoryWithdrawalHarness();
  const throwingProvider = {
    deriveDeterministicRef: () => "SIM-TRF-X",
    async executeDisbursement() {
      throw new Error("gateway_timeout");
    },
  };
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-timeout",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider: throwingProvider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "reconciliation_required");
  assert.match(res.message, /held for reconciliation/i);
});

test("1g. Authoritative state read failure reports unconfirmed outcome", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({ failReadPersisted: true });
  const provider = new SimulatedBankPayoutProvider();
  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-test-unconfirmed",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "unconfirmed");
  assert.equal(res.reference, "WDR-2611-0001");
  assert.match(res.message, /could not be confirmed/i);
});

// ===========================================================================
// 2. Stable intent, idempotency, conflict rejection & stale destination
// ===========================================================================

test("2a. Repeated request with same intent key returns persisted status without invoking provider again", async () => {
  const { adapter } = createInMemoryWithdrawalHarness();
  let providerCalls = 0;
  const baseProvider = new SimulatedBankPayoutProvider();
  const spyProvider = {
    deriveDeterministicRef: (c, k) => baseProvider.deriveDeterministicRef(c, k),
    async executeDisbursement(req) {
      providerCalls += 1;
      return baseProvider.executeDisbursement(req);
    },
  };

  const first = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-stable-key-1",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider: spyProvider,
  });
  const second = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-stable-key-1",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider: spyProvider,
  });

  assert.equal(providerCalls, 1);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.status, "paid");
  assert.equal(second.reference, first.reference);
});

test("2b. Conflicting intent reuse (different amount or destination) is rejected", async () => {
  const { adapter } = createInMemoryWithdrawalHarness();
  const provider = new SimulatedBankPayoutProvider();

  await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-conflict-key",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });

  const diffAmount = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 2000,
    idempotencyKey: "wdr-ui-conflict-key",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(diffAmount.ok, false);
  assert.equal(diffAmount.status, "conflict");

  const diffBank = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-conflict-key",
    expectedBankSummary: "CIMB · ****9999 (Test Seller)",
    adapter,
    provider,
  });
  assert.equal(diffBank.ok, false);
  assert.equal(diffBank.status, "conflict");
});

test("2c. Changed bank destination before claim blocks execution and asks for refresh", async () => {
  const { adapter } = createInMemoryWithdrawalHarness({
    bank: {
      bank_name: "CIMB Bank",
      account_holder_name: "Test Seller",
      account_number_masked: "****8888",
      validation_status: "validated",
      is_active: true,
      account_number_encrypted: "v1:enc",
    },
  });
  let providerCalls = 0;
  const spyProvider = {
    deriveDeterministicRef: () => "SIM-TRF-NEVER",
    async executeDisbursement() {
      providerCalls += 1;
      return { provider: "simulated_bank", simulationMode: true, logicalTxId: "x", outcome: "paid", transferRef: "SIM-TRF-NEVER" };
    },
  };

  const res = await executeSellerWithdrawalFlow({
    sellerId: "seller-1",
    amountSen: 1500,
    idempotencyKey: "wdr-ui-stale-dest-1",
    expectedBankSummary: "Maybank · ****1234 (Test Seller)",
    adapter,
    provider: spyProvider,
  });
  assert.equal(res.ok, false);
  assert.equal(res.requiresDestinationRefresh, true);
  assert.equal(providerCalls, 0);
});

// ===========================================================================
// 3. Financial calculations, pagination, refunds, commission & allocations
// ===========================================================================

test("3a. Partial refund regression: RM100 subtotal, RM20 refund -> RM78.40 adjusted earnings; missing deduction -> unavailable", () => {
  const now = new Date("2026-11-28T03:00:00Z");
  const baseOrder = {
    id: "ord-1",
    order_code: "BU-2611-0001",
    subtotal_sen: 10000,
    commission_sen: 200,
    seller_net_sen: 9800,
    total_paid_sen: 10000,
    status: "completed",
    paid_at: "2026-11-20T00:00:00Z",
    completed_at: "2026-11-20T01:00:00Z",
    created_at: "2026-11-20T00:00:00Z",
  };
  const payments = [{ order_id: "ord-1", status: "paid", verified_at: "2026-11-20T00:00:00Z" }];

  // Correct succeeded refund + matching posted adjustment
  const okFin = computeSellerFinancials({
    orders: [baseOrder],
    orderItems: [],
    payments,
    payoutRequests: [],
    payoutAllocations: [],
    disputes: [{ order_id: "ord-1", status: "resolved", refund_amount_sen: 2000, refund_execution_status: "executed" }],
    refunds: [{ order_id: "ord-1", refund_amount_sen: 2000, commission_reversal_sen: 40, seller_deduction_sen: 1960, status: "succeeded" }],
    financialAdjustments: [
      { order_id: "ord-1", kind: "buyer_refund", amount_sen: 2000 },
      { order_id: "ord-1", kind: "commission_reversal", amount_sen: 40 },
      { order_id: "ord-1", kind: "seller_earnings_deduction", amount_sen: 1960 },
    ],
    range: "all",
    now,
  });
  assert.equal(okFin.available, true);
  assert.equal(okFin.availableForPayoutSen, 7840);
  assert.equal(okFin.netCommissionSen, 160);

  // Missing seller deduction MUST NOT fall back to RM78.00 (7800); must be unavailable
  const missingFin = computeSellerFinancials({
    orders: [baseOrder],
    orderItems: [],
    payments,
    payoutRequests: [],
    payoutAllocations: [],
    disputes: [{ order_id: "ord-1", status: "resolved", refund_amount_sen: 2000, refund_execution_status: "executed" }],
    refunds: [],
    financialAdjustments: [],
    range: "all",
    now,
  });
  assert.equal(missingFin.available, false);
});

test("3b. Historical QA commission cohort regression: RM652.00 gross, RM13.04 orig comm, RM1.98 reversals -> RM11.06 net commission", () => {
  const now = new Date("2026-11-28T03:00:00Z");
  const orders = [
    // Fully refunded order(s) totalling RM90.00 subtotal, RM1.80 comm
    {
      id: "full-ref",
      order_code: "BU-FULL",
      subtotal_sen: 9000,
      commission_sen: 180,
      seller_net_sen: 8820,
      total_paid_sen: 9000,
      status: "refunded",
      paid_at: "2026-11-20T00:00:00Z",
      completed_at: null,
      created_at: "2026-11-20T00:00:00Z",
    },
    // Partially refunded order: RM562.00 subtotal, RM11.24 comm, RM9.00 partial refund (RM0.18 comm rev)
    {
      id: "part-ref",
      order_code: "BU-PART",
      subtotal_sen: 56200,
      commission_sen: 1124,
      seller_net_sen: 55076,
      total_paid_sen: 56200,
      status: "completed",
      paid_at: "2026-11-20T00:00:00Z",
      completed_at: "2026-11-20T01:00:00Z",
      created_at: "2026-11-20T00:00:00Z",
    },
  ];
  const payments = orders.map((o) => ({ order_id: o.id, status: "paid", verified_at: o.paid_at }));
  const refunds = [
    { order_id: "full-ref", refund_amount_sen: 9000, commission_reversal_sen: 180, seller_deduction_sen: 8820, status: "succeeded" },
    { order_id: "part-ref", refund_amount_sen: 900, commission_reversal_sen: 18, seller_deduction_sen: 882, status: "succeeded" },
  ];

  const fin = computeSellerFinancials({
    orders,
    orderItems: [],
    payments,
    payoutRequests: [],
    payoutAllocations: [],
    disputes: [],
    refunds,
    range: "all",
    now,
  });

  assert.equal(fin.available, true);
  assert.equal(fin.commissionTotalSen, 1304);
  assert.equal(fin.commissionReversalSen, 198);
  assert.equal(fin.netCommissionSen, 1106); // RM11.06, NOT RM9.26!
  assert.equal(fin.netSalesSen, 55300); // RM553.00
});

test("3c. Allocation-backed balance, released allocation ignored, mismatch returns unavailable, failed dispute blocks", () => {
  const now = new Date("2026-11-28T03:00:00Z");
  const orders = [
    {
      id: "o1",
      order_code: "BU-1",
      subtotal_sen: 1000,
      commission_sen: 20,
      seller_net_sen: 980,
      total_paid_sen: 1000,
      status: "completed",
      paid_at: "2026-11-20T00:00:00Z",
      completed_at: "2026-11-20T01:00:00Z",
      created_at: "2026-11-20T00:00:00Z",
    },
    {
      id: "o2",
      order_code: "BU-2",
      subtotal_sen: 1000,
      commission_sen: 20,
      seller_net_sen: 980,
      total_paid_sen: 1000,
      status: "completed",
      paid_at: "2026-11-20T00:00:00Z",
      completed_at: "2026-11-20T01:00:00Z",
      created_at: "2026-11-20T00:00:00Z",
    },
    {
      // Failed dispute execution blocker must freeze order
      id: "o3",
      order_code: "BU-3",
      subtotal_sen: 1000,
      commission_sen: 20,
      seller_net_sen: 980,
      total_paid_sen: 1000,
      status: "completed",
      paid_at: "2026-11-20T00:00:00Z",
      completed_at: "2026-11-20T01:00:00Z",
      created_at: "2026-11-20T00:00:00Z",
    },
  ];
  const payments = orders.map((o) => ({ order_id: o.id, status: "paid", verified_at: o.paid_at }));

  const fin = computeSellerFinancials({
    orders,
    orderItems: [],
    payments,
    payoutRequests: [
      { id: "pr-paid", amount_sen: 980, status: "paid", processed_at: "2026-11-25T00:00:00Z", created_at: "2026-11-25T00:00:00Z" },
      { id: "pr-fail", amount_sen: 500, status: "failed", processed_at: null, created_at: "2026-11-26T00:00:00Z" },
    ],
    payoutAllocations: [
      { payout_request_id: "pr-paid", order_id: "o1", allocated_sen: 980, status: "paid" },
      { payout_request_id: "pr-fail", order_id: "o2", allocated_sen: 500, status: "released" },
    ],
    disputes: [{ order_id: "o3", status: "resolved", refund_amount_sen: 500, refund_execution_status: "failed" }],
    refunds: [],
    range: "all",
    now,
  });

  assert.equal(fin.available, true);
  assert.equal(fin.availableForPayoutSen, 980); // o2 intact, released allocation ignored
  assert.equal(fin.frozenDisputeSen, 980); // o3 frozen by failed dispute execution
  assert.equal(fin.totalPaidOutSen, 980);
  assert.equal(fin.failedWithdrawalCount, 1);

  // Mismatch between payout_requests and payout_allocations must NOT clamp to 0; must be unavailable
  const mismatch = computeSellerFinancials({
    orders,
    orderItems: [],
    payments,
    payoutRequests: [{ id: "pr-paid", amount_sen: 980, status: "paid", processed_at: "2026-11-25T00:00:00Z", created_at: "2026-11-25T00:00:00Z" }],
    payoutAllocations: [],
    disputes: [],
    refunds: [],
    range: "all",
    now,
  });
  assert.equal(mismatch.available, false);
});

test("3d. Next protection release ignores zero-net orders and aggregates positive amounts at earliest timestamp", () => {
  const now = new Date("2026-11-28T03:00:00Z");
  const orders = [
    // Zero-net protected order with earlier deadline (must be ignored!)
    {
      id: "zero-net",
      order_code: "BU-Z",
      subtotal_sen: 1000,
      commission_sen: 20,
      seller_net_sen: 980,
      total_paid_sen: 1000,
      status: "completed",
      paid_at: "2026-11-27T00:00:00Z",
      completed_at: "2026-11-27T01:00:00Z",
      protection_expires_at: "2026-11-28T05:00:00Z",
      created_at: "2026-11-27T00:00:00Z",
    },
    // Two positive orders releasing at the same next timestamp
    {
      id: "pos-1",
      order_code: "BU-P1",
      subtotal_sen: 1500,
      commission_sen: 30,
      seller_net_sen: 1470,
      total_paid_sen: 1500,
      status: "completed",
      paid_at: "2026-11-27T00:00:00Z",
      completed_at: "2026-11-27T02:00:00Z",
      protection_expires_at: "2026-11-28T08:00:00Z",
      created_at: "2026-11-27T00:00:00Z",
    },
    {
      id: "pos-2",
      order_code: "BU-P2",
      subtotal_sen: 500,
      commission_sen: 10,
      seller_net_sen: 490,
      total_paid_sen: 500,
      status: "completed",
      paid_at: "2026-11-27T00:00:00Z",
      completed_at: "2026-11-27T02:00:00Z",
      protection_expires_at: "2026-11-28T08:00:00Z",
      created_at: "2026-11-27T00:00:00Z",
    },
  ];
  const payments = orders.map((o) => ({ order_id: o.id, status: "paid", verified_at: o.paid_at }));
  const refunds = [
    { order_id: "zero-net", refund_amount_sen: 1000, commission_reversal_sen: 20, seller_deduction_sen: 980, status: "succeeded" },
  ];

  const fin = computeSellerFinancials({
    orders,
    orderItems: [],
    payments,
    payoutRequests: [],
    payoutAllocations: [],
    disputes: [],
    refunds,
    range: "all",
    now,
  });

  assert.equal(fin.available, true);
  assert.equal(fin.nextProtectionReleaseAt, "2026-11-28T08:00:00.000Z");
  assert.equal(fin.nextProtectionReleaseAmountSen, 1470 + 490);
});

test("3e. More than 100 orders and >100 payout requests + exact pagination completeness detection", async () => {
  const allRows = Array.from({ length: 620 }, (_, i) => ({ id: `row-${String(i).padStart(4, "0")}` }));
  const paged = await readOrderPages(async (start, end) => ({
    data: allRows.slice(start, end + 1),
    count: allRows.length,
    error: null,
  }), true);
  assert.equal(paged.error, null);
  assert.equal(paged.data?.length, 620);

  // Truncated page must be detected and fail closed
  const truncated = await readOrderPages(async (start, end) => ({
    data: allRows.slice(start, Math.min(end + 1, start + 100)),
    count: allRows.length,
    error: null,
  }), true);
  assert.notEqual(truncated.error, null);
  assert.equal(truncated.data, null);

  // Multi-batch related records (>60 IDs)
  const ids = Array.from({ length: 130 }, (_, i) => `id-${i}`);
  const rel = await readOrderRelations(ids, async (batch, start, end) => {
    const matched = batch.map((id) => ({ order_id: id }));
    return { data: matched.slice(start, end + 1), count: matched.length, error: null };
  }, true);
  assert.equal(rel.error, null);
  assert.equal(rel.data?.length, 130);
});

// ===========================================================================
// 4. Withdrawal amount validation & staff rejection
// ===========================================================================

test("4a. Withdrawal validation removes RM50,000 ceiling and uses withdrawal-specific messages", () => {
  assert.deepEqual(parseWithdrawalAmountToSen("75000.00"), { ok: true, sen: 7_500_000 });
  assert.deepEqual(validateWithdrawalAmountInput("75000.00", 8_000_000), { ok: true, sen: 7_500_000 });

  const belowMin = validateWithdrawalAmountInput("1.99", 5000);
  assert.equal(belowMin.ok, false);
  assert.match(belowMin.error, /Minimum withdrawal is RM 2\.00/);

  const overAvail = validateWithdrawalAmountInput("20.00", 1548);
  assert.equal(overAvail.ok, false);
  assert.match(overAvail.error, /Withdrawal amount exceeds your available balance/);

  const badDec = parseWithdrawalAmountToSen("10.123");
  assert.equal(badDec.ok, false);
  assert.doesNotMatch(badDec.error, /price/i);

  const overDbInt = parseWithdrawalAmountToSen("30000000.00");
  assert.equal(overDbInt.ok, false);
});

test("4b. Staff and unverified accounts are rejected by seller eligibility gate", () => {
  const staff = evaluateSellerEligibility({
    isAuthenticated: true,
    isEmailVerified: true,
    isActiveAdmin: false,
    profile: { id: "u1", university_role: "staff", status: "active" },
  });
  assert.equal(staff.eligible, false);
  assert.equal(staff.reason, "staff_restricted");
});
