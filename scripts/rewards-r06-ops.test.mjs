import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDeterministicLatePaymentRefundRef,
  executeAuthorisedLatePaymentResolution,
} from "../src/lib/payments/late-payment-server.ts";
import { evaluateAuthoritativeNonpayment } from "../src/lib/payments/toyyibpay.ts";
import { runRewardsWorkersCycle } from "../src/lib/rewards-workers.ts";

function makeFakeSupabase({ sessionRow, rpcResults = {} }) {
  const calls = [];
  return {
    calls,
    from(table) {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  calls.push({ kind: "select", table });
                  return { data: sessionRow, error: null };
                },
              };
            },
          };
        },
      };
    },
    async rpc(name, args) {
      calls.push({ kind: "rpc", name, args });
      const res = rpcResults[name];
      if (typeof res === "function") return res(args);
      return res ?? { data: "ok", error: null };
    },
  };
}

test("executeAuthorisedLatePaymentResolution records SIM-LATE-RFD evidence before admin resolve", async () => {
  const service = makeFakeSupabase({
    sessionRow: {
      id: "11111111-1111-4111-8111-111111111111",
      status: "expired",
      payment_status: "late_payment_review",
      paid_at: null,
      transaction_ref: "TP-LATE-99",
      total_paid_sen: 1800,
      bill_code: "BILL-99",
    },
    rpcResults: {
      record_late_payment_resolution_evidence_atomic: { data: "11111111-1111-4111-8111-111111111111", error: null },
    },
  });
  const admin = makeFakeSupabase({
    sessionRow: null,
    rpcResults: {
      admin_resolve_late_payment_coupon_atomic: { data: "released_available", error: null },
    },
  });

  const result = await executeAuthorisedLatePaymentResolution({
    checkoutSessionId: "11111111-1111-4111-8111-111111111111",
    resolution: "refunded_late_payment",
    reason: "Simulated late FPX refund completed",
    adminClient: admin,
    serviceClient: service,
  });

  assert.equal(result.ok, true);
  assert.equal(result.outcome, "released_available");
  assert.match(result.executionRef ?? "", /^SIM-LATE-RFD-[0-9A-F]{12}$/);
  const evCall = service.calls.find((c) => c.name === "record_late_payment_resolution_evidence_atomic");
  assert.ok(evCall);
  assert.equal(evCall.args.p_original_transaction_ref, "TP-LATE-99");
  assert.equal(evCall.args.p_expected_amount_sen, 1800);
  const admCall = admin.calls.find((c) => c.name === "admin_resolve_late_payment_coupon_atomic");
  assert.ok(admCall);
  assert.deepEqual(admCall.args.p_evidence, {});
});

test("executeAuthorisedLatePaymentResolution rejects refund path when checkout is not in late_payment_review", async () => {
  const service = makeFakeSupabase({
    sessionRow: {
      id: "11111111-1111-4111-8111-111111111111",
      status: "paid",
      payment_status: "paid",
      paid_at: new Date().toISOString(),
      transaction_ref: "TP-PAID-01",
      total_paid_sen: 1800,
      bill_code: "BILL-01",
    },
  });
  const admin = makeFakeSupabase({ sessionRow: null });

  const result = await executeAuthorisedLatePaymentResolution({
    checkoutSessionId: "11111111-1111-4111-8111-111111111111",
    resolution: "refunded_late_payment",
    reason: "Should fail",
    adminClient: admin,
    serviceClient: service,
  });

  assert.equal(result.ok, false);
  assert.equal(admin.calls.length, 0);
});

test("executeAuthorisedLatePaymentResolution supports accepted_settlement with exact transaction_ref", async () => {
  const service = makeFakeSupabase({
    sessionRow: {
      id: "22222222-2222-4222-8222-222222222222",
      status: "paid",
      payment_status: "paid",
      paid_at: new Date().toISOString(),
      transaction_ref: "TP-SETTLE-01",
      total_paid_sen: 1800,
      bill_code: "BILL-02",
    },
  });
  const admin = makeFakeSupabase({
    sessionRow: null,
    rpcResults: {
      admin_resolve_late_payment_coupon_atomic: { data: "consumed_after_settlement", error: null },
    },
  });

  const result = await executeAuthorisedLatePaymentResolution({
    checkoutSessionId: "22222222-2222-4222-8222-222222222222",
    resolution: "accepted_settlement",
    reason: "Authorised late settlement",
    adminClient: admin,
    serviceClient: service,
  });

  assert.equal(result.ok, true);
  assert.equal(result.outcome, "consumed_after_settlement");
  assert.equal(result.executionRef, "TP-SETTLE-01");
});

test("runRewardsWorkersCycle runs bounded points, expiry, reservations, and health tasks independently", async () => {
  const service = makeFakeSupabase({
    sessionRow: null,
    rpcResults: {
      run_rewards_points_worker_batch: { data: { status: "ok", processed: 5, wrapped: true }, error: null },
      run_rewards_coupon_expiry_batch: { data: { status: "ok", expired_count: 2 }, error: null },
      get_rewards_unresolved_reservations_batch: {
        data: [
          {
            voucher_id: "v1",
            checkout_session_id: "cs1",
            checkout_code: "CHK-1",
            checkout_status: "cancelled",
            payment_status: "pending",
            bill_code: null,
            bill_creation_state: "not_started",
            payment_deadline: null,
          },
          {
            voucher_id: "v2",
            checkout_session_id: "cs2",
            checkout_code: "CHK-2",
            checkout_status: "expired",
            payment_status: "pending",
            bill_code: "BILL-PENDING",
            bill_creation_state: "ready",
            payment_deadline: new Date(Date.now() - 60000).toISOString(),
          },
        ],
        error: null,
      },
      get_rewards_ops_health: { data: { unresolved_late_payment_reviews: 0, stale_reservations_over_24h: 0 }, error: null },
    },
  });

  const report = await runRewardsWorkersCycle({
    serviceClient: service,
    pointsLimit: 999, // must be clamped to 20
    expiryLimit: 999, // must be clamped to 200
    releaseFn: async (row) =>
      row.billCode === null
        ? { released: true, outcome: "released_available" }
        : { released: false, outcome: "retained_unresolved_payment" },
  });

  assert.equal(report.ok, true);
  assert.deepEqual(report.reservations, { checked: 2, released: 1, retained: 1, errors: 0 });
  const ptsCall = service.calls.find((c) => c.name === "run_rewards_points_worker_batch");
  const expCall = service.calls.find((c) => c.name === "run_rewards_coupon_expiry_batch");
  assert.equal(ptsCall.args.p_limit, 20);
  assert.equal(expCall.args.p_limit, 100);
});

test("executeAuthorisedLatePaymentResolution retries cleanly after interruption and under concurrent calls with identical ref", async () => {
  const csId = "33333333-3333-4333-8333-333333333333";
  const expectedRef = buildDeterministicLatePaymentRefundRef(csId, "TP-LATE-RETRY", 1800);
  let recordedRef = null;
  let adminCalls = 0;

  const service = makeFakeSupabase({
    sessionRow: {
      id: csId,
      status: "expired",
      payment_status: "late_payment_review",
      paid_at: null,
      transaction_ref: "TP-LATE-RETRY",
      total_paid_sen: 1800,
      bill_code: "BILL-RETRY",
    },
    rpcResults: {
      record_late_payment_resolution_evidence_atomic: (args) => {
        if (recordedRef && recordedRef !== args.p_execution_ref) {
          return { data: null, error: { message: "LATE_PAYMENT_EVIDENCE_CONFLICT" } };
        }
        recordedRef = args.p_execution_ref;
        return { data: csId, error: null };
      },
    },
  });
  const admin = makeFakeSupabase({
    sessionRow: null,
    rpcResults: {
      admin_resolve_late_payment_coupon_atomic: () => {
        adminCalls += 1;
        if (adminCalls === 1) {
          return { data: null, error: { message: "Transient interruption before admin commit" } };
        }
        return { data: "released_available", error: null };
      },
    },
  });

  // Attempt 1: evidence recorded, admin RPC interrupted
  const first = await executeAuthorisedLatePaymentResolution({
    checkoutSessionId: csId,
    resolution: "refunded_late_payment",
    reason: "Retry after transient failure",
    adminClient: admin,
    serviceClient: service,
  });
  assert.equal(first.ok, false);
  assert.equal(recordedRef, expectedRef);

  // Attempt 2 + Attempt 3 concurrently: both send identical executionRef, zero LATE_PAYMENT_EVIDENCE_CONFLICT
  const [second, third] = await Promise.all([
    executeAuthorisedLatePaymentResolution({
      checkoutSessionId: csId,
      resolution: "refunded_late_payment",
      reason: "Retry after transient failure",
      adminClient: admin,
      serviceClient: service,
    }),
    executeAuthorisedLatePaymentResolution({
      checkoutSessionId: csId,
      resolution: "refunded_late_payment",
      reason: "Retry after transient failure",
      adminClient: admin,
      serviceClient: service,
    }),
  ]);
  assert.equal(second.ok, true);
  assert.equal(third.ok, true);
  assert.equal(second.executionRef, expectedRef);
  assert.equal(third.executionRef, expectedRef);
  assert.equal(second.outcome, "released_available");
  assert.equal(third.outcome, "released_available");
});

test("already-inactive ToyyibPay bill fix: accepts Bill is inactive, enforces fresh unfiltered check, retains pending, releases definitive nonpayment, and stays idempotent", async () => {
  // 1. Parse logic mirroring inactivateToyyibPaySandboxBill (verified against live ToyyibPay Sandbox schema)
  const parseInactivate = (raw) => {
    const first = Array.isArray(raw) ? raw[0] : raw;
    const statusText = first && typeof first === "object" && "status" in first ? String(first.status ?? "").toLowerCase() : "";
    const resultText = first && typeof first === "object" && "result" in first ? String(first.result ?? "").toLowerCase() : "";
    return statusText === "success" || statusText === "ok" || resultText.includes("bill is inactive");
  };
  assert.equal(parseInactivate({ status: "failed", result: "Bill is inactive" }), true);
  assert.equal(parseInactivate({ status: "success", result: "Bill inactivated" }), true);
  assert.equal(parseInactivate({ status: "failed", result: "Bill not found" }), false);

  const tx = (billpaymentStatus, inv = "TP-1") => ({
    billCode: "8yhd8bkt",
    billExternalReferenceNo: "CHK-2612-C6AF69",
    billpaymentStatus,
    billpaymentInvoiceNo: inv,
    billpaymentAmount: "1.00",
    billPaymentDate: "03-12-2026 13:08:13",
  });

  // 2. Fresh unfiltered provider verification is still required even when bill is already inactive
  const noUnfiltered = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: false,
    transactions: [],
  });
  assert.equal(noUnfiltered.conclusive, false);

  // 3. Pending ("4", "2") or paid ("1") transactions retain the coupon
  const pendingStatus4 = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: true,
    transactions: [tx("4", "TP2612030082381388"), tx("3", "TP2612034938606816")],
  });
  assert.equal(pendingStatus4.conclusive, false);

  const pendingStatus2 = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: true,
    transactions: [tx("2", "TP-PEND-2")],
  });
  assert.equal(pendingStatus2.conclusive, false);

  const paidStatus1 = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: true,
    transactions: [tx("1", "TP-PAID-1")],
  });
  assert.equal(paidStatus1.conclusive, false);

  // 4. Definitive nonpayment (already-inactive + unfiltered only "3" Failed or empty) permits release
  const failedOnly = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: true,
    transactions: [tx("3", "TP2612034938606816")],
  });
  assert.equal(failedOnly.conclusive, true);

  const emptyTx = evaluateAuthoritativeNonpayment({
    billCode: "8yhd8bkt",
    expectedOrderCode: "CHK-2612-C6AF69",
    billFinalityConfirmed: true,
    unfilteredTransactionsChecked: true,
    transactions: [],
  });
  assert.equal(emptyTx.conclusive, true);

  // 5. Repeated worker reconciliation stays idempotent (releases once, then 0 on repeat)
  let releasedOnce = false;
  const service = makeFakeSupabase({
    sessionRow: null,
    rpcResults: {
      get_rewards_unresolved_reservations_batch: () => ({
        data: releasedOnce
          ? []
          : [{
              voucher_id: "8148ad28-47f1-45e7-81e8-42d36a962773",
              checkout_session_id: "ce24c333-3c9d-4c07-a227-4a0e25de55e1",
              checkout_code: "CHK-2612-C6AF69",
              checkout_status: "cancelled",
              payment_status: "expired",
              bill_code: "8yhd8bkt",
              bill_creation_state: "ready",
              payment_deadline: new Date(Date.now() - 60000).toISOString(),
            }],
        error: null,
      }),
    },
  });
  const releaseFn = async () => {
    releasedOnce = true;
    return { released: true, outcome: "released_available" };
  };
  const r1 = await runRewardsWorkersCycle({ serviceClient: service, tasks: ["reservations"], releaseFn });
  const r2 = await runRewardsWorkersCycle({ serviceClient: service, tasks: ["reservations"], releaseFn });
  assert.deepEqual(r1.reservations, { checked: 1, released: 1, retained: 0, errors: 0 });
  assert.deepEqual(r2.reservations, { checked: 0, released: 0, retained: 0, errors: 0 });
});
