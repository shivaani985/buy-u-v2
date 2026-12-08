import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCouponRefundSplit,
  calculateRefundBreakdown,
} from "../src/lib/financials/policy.ts";
import { computePlatformFinancialReconciliation } from "../src/lib/financials/reconciliation.ts";
import {
  buildToyyibPayCreateBillPayload,
  evaluateAuthoritativeNonpayment,
  evaluateToyyibPayVerification,
} from "../src/lib/payments/toyyibpay.ts";
import { allocateLargestRemainderSen } from "../src/lib/rewards.ts";

test("R05 refund split matches frozen partial, full, and 100% discount examples", () => {
  // RM20 gross, RM3 subsidy (RM17 buyer), RM10 partial refund -> RM8.50 buyer + RM1.50 subsidy
  const partial = calculateRefundBreakdown({
    subtotalSen: 2000,
    discountSen: 300,
    originalCommissionSen: 40,
    refundAmountSen: 1000,
  });
  assert.equal(partial.buyerRefundSen, 850);
  assert.equal(partial.subsidyRecoverySen, 150);
  assert.equal(partial.retainedSubtotalSen, 1000);
  assert.equal(partial.adjustedCommissionSen, 20);
  assert.equal(partial.commissionReversalSen, 20);
  assert.equal(partial.sellerDeductionSen, 980);
  assert.equal(partial.adjustedSellerNetSen, 980);

  // Full refund recovers exact buyer-funded & subsidy
  const full = calculateCouponRefundSplit({
    subtotalSen: 2000,
    discountSen: 300,
    grossRefundSen: 2000,
  });
  assert.deepEqual(full, { buyerRefundSen: 1700, subsidyRecoverySen: 300 });

  // 100% merchandise discount (RM5 gross, RM5 coupon) -> buyer cash refund = 0, subsidy recovery = 500
  const fullSubsidy = calculateCouponRefundSplit({
    subtotalSen: 500,
    discountSen: 500,
    grossRefundSen: 500,
  });
  assert.deepEqual(fullSubsidy, { buyerRefundSen: 0, subsidyRecoverySen: 500 });

  // Ordinary full-price order -> zero subsidy recovery
  const ordinary = calculateCouponRefundSplit({
    subtotalSen: 1500,
    discountSen: 0,
    grossRefundSen: 500,
  });
  assert.deepEqual(ordinary, { buyerRefundSen: 500, subsidyRecoverySen: 0 });
});

test("R05 largest-remainder allocation is deterministic with order_id ASC tie-breaking", () => {
  // RM1.00 (100 sen) across 3 equal eligible orders -> 34, 33, 33 in ascending ID order
  const alloc = allocateLargestRemainderSen(100, [
    { id: "ord-c", weightSen: 1000 },
    { id: "ord-a", weightSen: 1000 },
    { id: "ord-b", weightSen: 1000 },
    { id: "ord-ineligible", weightSen: 0 },
  ]);
  assert.equal(alloc.get("ord-a"), 34);
  assert.equal(alloc.get("ord-b"), 33);
  assert.equal(alloc.get("ord-c"), 33);
  assert.equal(alloc.get("ord-ineligible"), 0);
});

test("R05 ToyyibPay payload, status 4 pending, and authoritative nonpayment rules", () => {
  // RM5 merchandise - RM5 coupon + RM1 FPX = RM1 (100 sen)
  const payload = buildToyyibPayCreateBillPayload({
    secretKey: "sec",
    categoryCode: "cat",
    orderCode: "CHK-2612-AAA111",
    itemCount: 1,
    subtotalSen: 500,
    discountSen: 500,
    fpxFeeSen: 100,
    totalPaidSen: 100,
    buyerName: "Test Buyer",
    buyerEmail: "buyer@iluv.ums.edu.my",
    returnUrl: "http://localhost:3000/orders/return",
    callbackUrl: "http://localhost:3000/api/payments/toyyibpay/callback",
    paymentDeadlineIso: "2026-12-03T12:00:00.000Z",
  });
  assert.equal(payload.billAmount, 100);

  // Status "4" must be treated as pending/unresolved
  const status4 = evaluateToyyibPayVerification({
    source: "verified_server_transaction",
    order: {
      orderCode: "CHK-2612-AAA111",
      status: "pending_payment",
      totalPaidSen: 100,
      paymentDeadlineIso: "2026-12-03T12:00:00.000Z",
      paidAt: null,
    },
    expectedBillCode: "bill123",
    transaction: {
      billCode: "bill123",
      billExternalReferenceNo: "CHK-2612-AAA111",
      billpaymentStatus: "4",
      billpaymentAmount: "1.00",
      billpaymentInvoiceNo: "INV-4",
    },
    nowMs: Date.parse("2026-12-03T11:50:00.000Z"),
  });
  assert.equal(status4.action, "await_verification");

  // Authoritative nonpayment: status "3" without bill finality is NOT conclusive
  assert.equal(
    evaluateAuthoritativeNonpayment({
      billCode: "bill123",
      expectedOrderCode: "CHK-1",
      billFinalityConfirmed: false,
      unfilteredTransactionsChecked: true,
      transactions: [
        {
          billCode: "bill123",
          billExternalReferenceNo: "CHK-1",
          billpaymentStatus: "3",
          billpaymentAmount: "18.00",
          billpaymentInvoiceNo: "INV-3",
        },
      ],
    }).conclusive,
    false
  );

  // Authoritative nonpayment: status "4" with bill finality is NOT conclusive
  assert.equal(
    evaluateAuthoritativeNonpayment({
      billCode: "bill123",
      expectedOrderCode: "CHK-1",
      billFinalityConfirmed: true,
      unfilteredTransactionsChecked: true,
      transactions: [
        {
          billCode: "bill123",
          billExternalReferenceNo: "CHK-1",
          billpaymentStatus: "4",
          billpaymentAmount: "18.00",
          billpaymentInvoiceNo: "INV-4",
        },
      ],
    }).conclusive,
    false
  );

  // Authoritative nonpayment: bill finality + unfiltered check + only failed "3" -> conclusive
  assert.equal(
    evaluateAuthoritativeNonpayment({
      billCode: "bill123",
      expectedOrderCode: "CHK-1",
      billFinalityConfirmed: true,
      unfilteredTransactionsChecked: true,
      transactions: [
        {
          billCode: "bill123",
          billExternalReferenceNo: "CHK-1",
          billpaymentStatus: "3",
          billpaymentAmount: "18.00",
          billpaymentInvoiceNo: "INV-3",
        },
      ],
    }).conclusive,
    true
  );
});

test("R05 platform financial reconciliation handles coupon subsidies and recoveries cleanly", () => {
  const overview = computePlatformFinancialReconciliation({
    checkoutSessions: [
      {
        id: "cs-1",
        checkout_code: "CHK-1",
        combined_subtotal_sen: 2000,
        discount_sen: 300,
        fpx_fee_sen: 100,
        total_paid_sen: 1800,
        status: "paid",
        payment_status: "paid",
        transaction_ref: "TX-1",
        paid_at: "2026-12-02T10:00:00Z",
      },
    ],
    legacyPayments: [],
    orders: [
      {
        id: "ord-1",
        order_code: "BU-1",
        checkout_session_id: "cs-1",
        seller_id: "seller-1",
        subtotal_sen: 2000,
        fpx_fee_sen: 0,
        commission_sen: 40,
        seller_net_sen: 1960,
        status: "completed",
        paid_at: "2026-12-02T10:00:00Z",
        completed_at: "2026-12-02T11:00:00Z",
      },
    ],
    disputes: [],
    refunds: [
      {
        id: "rfd-1",
        order_id: "ord-1",
        refund_amount_sen: 1000,
        buyer_refund_sen: 850,
        subsidy_recovery_sen: 150,
        commission_reversal_sen: 20,
        seller_deduction_sen: 980,
        status: "succeeded",
        refund_ref: "SIM-RFD-1",
      },
    ],
    payouts: [],
    nowMs: Date.parse("2026-12-02T12:00:00Z"),
  });

  assert.equal(overview.totalVerifiedCollectionsSen, 1800);
  assert.equal(overview.grossCouponSubsidySen, 300);
  assert.equal(overview.recoveredSubsidySen, 150);
  assert.equal(overview.netCouponSubsidySen, 150);
  assert.equal(overview.executedBuyerRefundsSen, 850);
  assert.equal(
    overview.checks.every((c) => c.status === "PASS"),
    true
  );
});
