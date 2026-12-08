import { fetchAllStrict } from "@/lib/admin/pagination";
import {
  computePlatformFinancialReconciliation,
  resolvePaymentDisplayAmounts,
  type PaymentVerificationDisplayState,
  type PlatformFinancialOverview,
  type ReconCheckoutSession,
  type ReconDispute,
  type ReconOrder,
  type ReconPayment,
  type ReconPayout,
  type ReconRefund,
} from "@/lib/financials/reconciliation";
import { getServerServiceClient } from "@/lib/supabase/service";
import type { AuthSessionSummary } from "@/types/marketplace";

export interface AdminRefundRow {
  id: string;
  refundCode: string;
  disputeId: string;
  orderId: string;
  orderCode: string;
  refundType: string;
  refundAmountSen: number;
  buyerRefundSen: number;
  subsidyRecoverySen: number;
  commissionReversalSen: number;
  sellerDeductionSen: number;
  status: string;
  refundRef: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type ConfirmedAdminRefund = Pick<AdminRefundRow, "refundRef" | "completedAt"> & {
  status: "succeeded";
};

export interface AdminWithdrawalRow {
  id: string;
  withdrawalCode: string;
  sellerId: string;
  sellerName: string;
  amountSen: number;
  maskedBankSummary: string;
  status: string;
  transferRef: string | null;
  failureReason: string | null;
  reconciliationReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AdminPaymentRow {
  id: string;
  source: "unified_checkout" | "legacy_order";
  referenceCode: string;
  subtotalSen: number;
  fpxFeeSen: number;
  checkoutTotalSen: number;
  amountPaidSen: number | null;
  verificationState: PaymentVerificationDisplayState;
  totalPaidSen: number;
  status: string;
  paymentStatus: string;
  transactionRef: string | null;
  timestamp: string;
}

export interface AdminFinancialDashboardData {
  overview: PlatformFinancialOverview;
  refunds: AdminRefundRow[];
  withdrawals: AdminWithdrawalRow[];
  checkouts: ReconCheckoutSession[];
  payments: AdminPaymentRow[];
  error?: string;
}

export async function getAdminFinancialsData(
  session: AuthSessionSummary
): Promise<AdminFinancialDashboardData | null> {
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return null;
  }

  const service = getServerServiceClient();
  if (!service) return null;

  const [csRes, payRes, ordRes, dispRes, refRes, wdrRes] = await Promise.all([
    fetchAllStrict<ReconCheckoutSession & { created_at?: string }>((from, to) =>
      service
        .from("checkout_sessions")
        .select(
          "id,checkout_code,combined_subtotal_sen,discount_sen,fpx_fee_sen,total_paid_sen,status,payment_status,transaction_ref,paid_at,created_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<ReconPayment & { created_at?: string }>((from, to) =>
      service
        .from("payments")
        .select("id,order_id,amount_sen,status,transaction_ref,verified_at,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<ReconOrder>((from, to) =>
      service
        .from("orders")
        .select(
          "id,order_code,checkout_session_id,seller_id,subtotal_sen,fpx_fee_sen,commission_sen,seller_net_sen,status,paid_at,completed_at,protection_expires_at,dispute_settled_at"
        )
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchAllStrict<ReconDispute>((from, to) =>
      service
        .from("order_disputes")
        .select("order_id,status,refund_execution_status")
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchAllStrict<{
      id: string;
      refund_code: string;
      dispute_id: string;
      order_id: string;
      refund_type: string;
      refund_amount_sen: number;
      buyer_refund_sen?: number | null;
      subsidy_recovery_sen?: number | null;
      commission_reversal_sen: number;
      seller_deduction_sen: number;
      status: string;
      refund_ref: string | null;
      failure_reason: string | null;
      created_at: string;
      completed_at: string | null;
    }>((from, to) =>
      service
        .from("order_refunds")
        .select(
          "id,refund_code,dispute_id,order_id,refund_type,refund_amount_sen,buyer_refund_sen,subsidy_recovery_sen,commission_reversal_sen,seller_deduction_sen,status,refund_ref,failure_reason,created_at,completed_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<{
      id: string;
      withdrawal_code: string | null;
      seller_id: string;
      amount_sen: number;
      masked_bank_summary: string | null;
      status: string;
      transfer_ref: string | null;
      failure_reason: string | null;
      reconciliation_reason: string | null;
      processing_started_at: string | null;
      created_at: string;
      completed_at: string | null;
    }>((from, to) =>
      service
        .from("payout_requests")
        .select(
          "id,withdrawal_code,seller_id,amount_sen,masked_bank_summary,status,transfer_ref,failure_reason,reconciliation_reason,processing_started_at,created_at,completed_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
  ]);

  const firstError =
    csRes.error ||
    payRes.error ||
    ordRes.error ||
    dispRes.error ||
    refRes.error ||
    wdrRes.error;

  if (firstError) {
    return {
      overview: computePlatformFinancialReconciliation({
        checkoutSessions: [],
        legacyPayments: [],
        orders: [],
        disputes: [],
        refunds: [],
        payouts: [],
      }),
      refunds: [],
      withdrawals: [],
      checkouts: [],
      payments: [],
      error: "Financial ledger data could not be loaded completely. Refresh and try again.",
    };
  }

  const checkouts = csRes.data;
  const legacyPayments = payRes.data;
  const orders = ordRes.data;
  const disputes = dispRes.data;
  const rawRefunds = refRes.data;
  const rawPayouts = wdrRes.data;

  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const sellerIds = Array.from(new Set(rawPayouts.map((w) => w.seller_id)));
  const sellerNameMap = new Map<string, string>();
  if (sellerIds.length > 0) {
    const { data: sellerProfiles } = await service
      .from("profiles")
      .select("id,display_name,full_name")
      .in("id", sellerIds);
    for (const p of (sellerProfiles ?? []) as Array<{
      id: string;
      display_name: string | null;
      full_name: string | null;
    }>) {
      sellerNameMap.set(
        p.id,
        p.display_name?.trim() || p.full_name?.trim() || "UMSKAL Seller"
      );
    }
  }

  const overview = computePlatformFinancialReconciliation({
    checkoutSessions: checkouts,
    legacyPayments,
    orders,
    disputes,
    refunds: rawRefunds as ReconRefund[],
    payouts: rawPayouts as ReconPayout[],
  });

  // Merge unified checkout sessions + standalone legacy order payments without double counting
  const payments: AdminPaymentRow[] = checkouts.map((cs) => {
    const resolved = resolvePaymentDisplayAmounts({
      source: "unified_checkout",
      checkoutTotalSen: cs.total_paid_sen,
      status: cs.status,
      paymentStatus: cs.payment_status,
      paidAt: cs.paid_at,
    });
    return {
      id: `cs:${cs.id}`,
      source: "unified_checkout",
      referenceCode: cs.checkout_code,
      subtotalSen: cs.combined_subtotal_sen,
      fpxFeeSen: cs.fpx_fee_sen,
      checkoutTotalSen: resolved.checkoutTotalSen,
      amountPaidSen: resolved.amountPaidSen,
      verificationState: resolved.verificationState,
      totalPaidSen: resolved.checkoutTotalSen,
      status: cs.status,
      paymentStatus: cs.payment_status,
      transactionRef: cs.transaction_ref,
      timestamp: cs.paid_at || cs.created_at || "",
    };
  });

  for (const p of legacyPayments) {
    const ord = orderMap.get(p.order_id);
    if (!ord || ord.checkout_session_id) continue;
    const fpxFeeSen = Math.max(0, ord.fpx_fee_sen ?? p.amount_sen - ord.subtotal_sen);
    const resolved = resolvePaymentDisplayAmounts({
      source: "legacy_order",
      checkoutTotalSen: p.amount_sen,
      status: p.status,
      paymentStatus: p.status,
      verifiedAt: p.verified_at,
      orderPaidAt: ord.paid_at,
      orderCheckoutSessionId: ord.checkout_session_id,
    });
    payments.push({
      id: `pay:${p.id}`,
      source: "legacy_order",
      referenceCode: ord.order_code,
      subtotalSen: ord.subtotal_sen,
      fpxFeeSen,
      checkoutTotalSen: resolved.checkoutTotalSen,
      amountPaidSen: resolved.amountPaidSen,
      verificationState: resolved.verificationState,
      totalPaidSen: resolved.checkoutTotalSen,
      status: p.status,
      paymentStatus: p.status,
      transactionRef: p.transaction_ref,
      timestamp: p.verified_at || p.created_at || "",
    });
  }

  payments.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const refunds: AdminRefundRow[] = rawRefunds.map((r) => {
    const subsidyRecoverySen = Math.max(0, Math.round(r.subsidy_recovery_sen ?? 0));
    const buyerRefundSen =
      typeof r.buyer_refund_sen === "number"
        ? r.buyer_refund_sen
        : Math.max(0, r.refund_amount_sen - subsidyRecoverySen);
    return {
      id: r.id,
      refundCode: r.refund_code,
      disputeId: r.dispute_id,
      orderId: r.order_id,
      orderCode: orderMap.get(r.order_id)?.order_code ?? r.order_id.slice(0, 8),
      refundType: r.refund_type,
      refundAmountSen: r.refund_amount_sen,
      buyerRefundSen,
      subsidyRecoverySen,
      commissionReversalSen: r.commission_reversal_sen,
      sellerDeductionSen: r.seller_deduction_sen,
      status: r.status,
      refundRef: r.refund_ref,
      failureReason: r.failure_reason,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    };
  });

  const withdrawals: AdminWithdrawalRow[] = rawPayouts.map((w) => ({
    id: w.id,
    withdrawalCode: w.withdrawal_code || `WDR-${w.id.slice(0, 6).toUpperCase()}`,
    sellerId: w.seller_id,
    sellerName: sellerNameMap.get(w.seller_id) ?? "UMSKAL Seller",
    amountSen: w.amount_sen,
    maskedBankSummary: w.masked_bank_summary || "Masked Bank Account",
    status: w.status,
    transferRef: w.transfer_ref,
    failureReason: w.failure_reason,
    reconciliationReason: w.reconciliation_reason,
    createdAt: w.created_at,
    completedAt: w.completed_at,
  }));

  return { overview, refunds, withdrawals, checkouts, payments };
}
