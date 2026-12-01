import {
  getProtectionExpiresAt,
  isAuthoritativeOrderPaymentVerified,
  isEligibleForWithdrawalRelease,
} from "../financials/policy.ts";

export type SalesRange = "7d" | "30d" | "all";

export interface RawSellerOrder {
  id: string;
  order_code: string;
  buyer_id?: string | null;
  checkout_session_id?: string | null;
  subtotal_sen: number;
  commission_sen: number;
  seller_net_sen: number;
  total_paid_sen: number;
  status: string;
  paid_at: string | null;
  completed_at: string | null;
  protection_expires_at?: string | null;
  dispute_settled_at?: string | null;
  created_at: string;
}

export interface RawCheckoutSession {
  id: string;
  buyer_id?: string | null;
  status: string;
  payment_status: string;
  paid_at: string | null;
}

export interface RawOrderItem {
  order_id: string;
  title_snapshot: string;
  quantity: number;
}

export interface RawPayment {
  order_id: string;
  status: string;
  verified_at: string | null;
}

export interface RawPayoutRequest {
  id: string;
  amount_sen: number;
  status: string;
  processed_at: string | null;
  created_at: string;
}

export interface RawOrderDispute {
  order_id: string;
  status: string;
  refund_amount_sen: number | null;
  refund_execution_status?: string | null;
}

export interface SellerTransactionItem {
  id: string;
  orderCode: string;
  itemTitle: string;
  amountSen: number;
  statusLabel: string;
  statusTone: "live" | "pending" | "paid_out" | "muted" | "danger";
  timestamp: string;
}

export interface SalesChartPoint {
  label: string;
  isoDate: string;
  amountSen: number;
}

export interface RawOrderRefund {
  order_id: string;
  refund_amount_sen: number;
  commission_reversal_sen: number;
  seller_deduction_sen: number;
  status: string;
}

export interface RawFinancialAdjustment {
  order_id: string;
  kind: string;
  amount_sen: number;
}

export interface RawPayoutAllocation {
  payout_request_id: string;
  order_id: string;
  allocated_sen: number;
  status: string;
}

export interface SellerFinancialSummary {
  available: boolean;
  unavailableReason?: string;
  asOf?: string;
  range: SalesRange;
  totalSalesSen: number;
  executedRefundsSen: number;
  netSalesSen: number;
  pendingSettlementSen: number;
  protectionReserveSen: number;
  nextProtectionReleaseAt: string | null;
  nextProtectionReleaseAmountSen: number;
  protectionDeadlineUnavailable: boolean;
  frozenDisputeSen: number;
  availableForPayoutSen: number;
  reservedWithdrawalsSen: number;
  totalPaidOutSen: number;
  outstandingEarningsSen: number;
  failedWithdrawalCount: number;
  commissionTotalSen: number;
  commissionReversalSen: number;
  netCommissionSen: number;
  verifiedOrderCount: number;
  transactions: SellerTransactionItem[];
  chartPoints: SalesChartPoint[];
}

const IN_PROGRESS_SETTLEMENT_STATUSES = new Set([
  "paid",
  "handed_over",
  "disputed",
]);

const COMPLETED_STATUSES = new Set(["completed"]);

const EXCLUDED_CANCELLED_STATUSES = new Set([
  "cancelled",
  "canceled",
  "refunded",
  "expired",
  "failed",
  "pending_payment",
]);

const UNPAID_OR_CANCELLED_STATUSES = new Set([
  "cancelled",
  "canceled",
  "expired",
  "failed",
  "pending_payment",
]);

// Actual hosted payout_requests statuses: pending, processing, paid, failed, rejected, reconciliation_required
const RESERVED_PAYOUT_STATUSES = new Set([
  "pending",
  "processing",
  "reconciliation_required",
]);

const PAID_OUT_STATUSES = new Set(["paid"]);

export function parseSalesRange(raw: string | undefined): SalesRange {
  if (raw === "30d" || raw === "all") return raw;
  return "7d";
}

function getCutoffMs(range: SalesRange, nowMs: number): number | null {
  if (range === "all") return null;
  const days = range === "30d" ? 30 : 7;
  return nowMs - days * 24 * 60 * 60 * 1000;
}

function mapTransactionStatus(
  orderStatus: string,
  paymentVerified: boolean
): { label: string; tone: SellerTransactionItem["statusTone"] } {
  const s = orderStatus.toLowerCase();
  if (COMPLETED_STATUSES.has(s)) {
    return { label: "Completed", tone: "live" };
  }
  if (s === "handed_over") {
    return { label: "Awaiting Receipt Confirmation", tone: "pending" };
  }
  if (s === "paid") {
    return { label: "Paid — In Progress", tone: "pending" };
  }
  if (s === "disputed") {
    return { label: "Disputed", tone: "danger" };
  }
  if (s === "refunded") {
    return { label: "Refunded", tone: "muted" };
  }
  if (s === "expired") {
    return { label: "Payment Expired", tone: "muted" };
  }
  if (s === "cancelled" || s === "canceled") {
    return { label: "Cancelled", tone: "muted" };
  }
  if (s === "pending_payment" && !paymentVerified) {
    return { label: "Awaiting Payment", tone: "muted" };
  }
  return { label: orderStatus, tone: "muted" };
}

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

function toMytShiftedDate(date: Date): Date {
  return new Date(date.getTime() + MYT_OFFSET_MS);
}

function toDayKey(date: Date): string {
  const myt = toMytShiftedDate(date);
  const y = myt.getUTCFullYear();
  const m = String(myt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(myt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function buildUnavailableSummary(
  range: SalesRange,
  now: Date,
  reason: string
): SellerFinancialSummary {
  return {
    available: false,
    unavailableReason: reason,
    asOf: now.toISOString(),
    range,
    totalSalesSen: 0,
    executedRefundsSen: 0,
    netSalesSen: 0,
    pendingSettlementSen: 0,
    protectionReserveSen: 0,
    nextProtectionReleaseAt: null,
    nextProtectionReleaseAmountSen: 0,
    protectionDeadlineUnavailable: false,
    frozenDisputeSen: 0,
    availableForPayoutSen: 0,
    reservedWithdrawalsSen: 0,
    totalPaidOutSen: 0,
    outstandingEarningsSen: 0,
    failedWithdrawalCount: 0,
    commissionTotalSen: 0,
    commissionReversalSen: 0,
    netCommissionSen: 0,
    verifiedOrderCount: 0,
    transactions: [],
    chartPoints: [],
  };
}

/**
 * Computes verified seller financial KPIs, chart points, and transaction rows
 * strictly from real database records. Never treats unpaid/pending_payment orders
 * as money held by Buy-U.
 */
export function computeSellerFinancials(input: {
  orders: RawSellerOrder[];
  orderItems: RawOrderItem[];
  payments: RawPayment[];
  checkoutSessions?: RawCheckoutSession[];
  payoutRequests: RawPayoutRequest[];
  payoutAllocations?: RawPayoutAllocation[];
  financialAdjustments?: RawFinancialAdjustment[];
  disputes: RawOrderDispute[];
  refunds?: RawOrderRefund[];
  range: SalesRange;
  now?: Date;
}): SellerFinancialSummary {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const cutoffMs = getCutoffMs(input.range, nowMs);

  const paymentByOrder = new Map<string, RawPayment>();
  for (const p of input.payments) {
    paymentByOrder.set(p.order_id, p);
  }

  const checkoutById = new Map<string, RawCheckoutSession>();
  for (const cs of input.checkoutSessions ?? []) {
    checkoutById.set(cs.id, cs);
  }

  const itemTitleByOrder = new Map<string, string>();
  for (const item of input.orderItems) {
    if (!itemTitleByOrder.has(item.order_id)) {
      itemTitleByOrder.set(
        item.order_id,
        item.quantity > 1
          ? `${item.title_snapshot} (×${item.quantity})`
          : item.title_snapshot
      );
    }
  }

  const refundByOrder = new Map<
    string,
    { product: number; commRev: number; sellerDeduct: number }
  >();
  const blockingRefundOrders = new Set<string>();
  const BLOCKING_REFUND_STATUSES = new Set([
    "pending_execution",
    "processing",
    "failed",
    "reconciliation_required",
  ]);
  for (const r of input.refunds ?? []) {
    const rs = (r.status ?? "").toLowerCase();
    if (rs === "succeeded") {
      const cur = refundByOrder.get(r.order_id) ?? {
        product: 0,
        commRev: 0,
        sellerDeduct: 0,
      };
      cur.product += r.refund_amount_sen ?? 0;
      cur.commRev += r.commission_reversal_sen ?? 0;
      cur.sellerDeduct += r.seller_deduction_sen ?? 0;
      refundByOrder.set(r.order_id, cur);
    } else if (BLOCKING_REFUND_STATUSES.has(rs)) {
      blockingRefundOrders.add(r.order_id);
    }
  }

  // Authoritative posted financial adjustments (when supplied)
  const adjustmentByOrder = new Map<
    string,
    { buyerRefund: number; commRev: number; sellerDeduct: number }
  >();
  if (input.financialAdjustments !== undefined) {
    for (const fa of input.financialAdjustments) {
      const kind = (fa.kind ?? "").toLowerCase();
      const cur = adjustmentByOrder.get(fa.order_id) ?? {
        buyerRefund: 0,
        commRev: 0,
        sellerDeduct: 0,
      };
      if (kind === "seller_earnings_deduction") {
        cur.sellerDeduct += fa.amount_sen ?? 0;
      } else if (kind === "commission_reversal") {
        cur.commRev += fa.amount_sen ?? 0;
      } else if (kind === "buyer_refund") {
        cur.buyerRefund += fa.amount_sen ?? 0;
      }
      adjustmentByOrder.set(fa.order_id, cur);
    }

    // Validate consistency whenever both succeeded refunds and posted adjustments exist
    const allAdjustedOrderIds = new Set([
      ...refundByOrder.keys(),
      ...adjustmentByOrder.keys(),
    ]);
    for (const orderId of allAdjustedOrderIds) {
      const ref = refundByOrder.get(orderId);
      const adj = adjustmentByOrder.get(orderId);
      if (ref && adj) {
        if (
          ref.sellerDeduct !== adj.sellerDeduct ||
          (adj.commRev > 0 && ref.commRev !== adj.commRev) ||
          (adj.buyerRefund > 0 && ref.product !== adj.buyerRefund)
        ) {
          return buildUnavailableSummary(
            input.range,
            now,
            "Refund records and posted financial adjustments do not match."
          );
        }
      } else if (!ref && adj && adj.sellerDeduct > 0) {
        refundByOrder.set(orderId, {
          product: adj.buyerRefund,
          commRev: adj.commRev,
          sellerDeduct: adj.sellerDeduct,
        });
      }
    }
  }

  const frozenDisputeOrders = new Set<string>();
  const ACTIVE_DISPUTE_STATUSES = new Set(["open", "under_review"]);
  for (const d of input.disputes) {
    const ds = (d.status ?? "").toLowerCase();
    const execStatus = (d.refund_execution_status ?? "").toLowerCase();
    if (
      execStatus === "pending_execution" ||
      execStatus === "failed" ||
      ACTIVE_DISPUTE_STATUSES.has(ds)
    ) {
      frozenDisputeOrders.add(d.order_id);
    } else if (
      ds === "resolved" &&
      (d.refund_amount_sen ?? 0) > 0 &&
      (execStatus === "executed" || execStatus === "") &&
      !refundByOrder.has(d.order_id)
    ) {
      // Never subtract buyer refund directly from seller earnings when seller deduction is missing
      return buildUnavailableSummary(
        input.range,
        now,
        "Missing authoritative seller refund deduction record."
      );
    }
  }

  let totalPaidOutSen = 0;
  let reservedWithdrawalsSen = 0;
  let failedWithdrawalCount = 0;
  const payoutRequestById = new Map<string, RawPayoutRequest>();
  for (const pr of input.payoutRequests) {
    payoutRequestById.set(pr.id, pr);
    const s = (pr.status ?? "").toLowerCase();
    if (PAID_OUT_STATUSES.has(s)) {
      totalPaidOutSen += pr.amount_sen ?? 0;
    } else if (RESERVED_PAYOUT_STATUSES.has(s)) {
      reservedWithdrawalsSen += pr.amount_sen ?? 0;
    } else if (s === "failed") {
      failedWithdrawalCount += 1;
    }
  }

  // Allocation-backed per-order tracking & reconciliation against payout requests
  const allocatedByOrder = new Map<string, number>();
  const useAllocations = input.payoutAllocations !== undefined;
  if (useAllocations) {
    let reservedAllocTotal = 0;
    let paidAllocTotal = 0;
    const allocByRequest = new Map<string, { reserved: number; paid: number }>();

    for (const pa of input.payoutAllocations ?? []) {
      const s = (pa.status ?? "").toLowerCase();
      const amt = pa.allocated_sen ?? 0;
      if (s === "reserved") {
        reservedAllocTotal += amt;
        allocatedByOrder.set(pa.order_id, (allocatedByOrder.get(pa.order_id) ?? 0) + amt);
        const cur = allocByRequest.get(pa.payout_request_id) ?? { reserved: 0, paid: 0 };
        cur.reserved += amt;
        allocByRequest.set(pa.payout_request_id, cur);
      } else if (s === "paid") {
        paidAllocTotal += amt;
        allocatedByOrder.set(pa.order_id, (allocatedByOrder.get(pa.order_id) ?? 0) + amt);
        const cur = allocByRequest.get(pa.payout_request_id) ?? { reserved: 0, paid: 0 };
        cur.paid += amt;
        allocByRequest.set(pa.payout_request_id, cur);
      }
      // Released allocations are intentionally excluded from reserved/paid totals
    }

    if (
      reservedAllocTotal !== reservedWithdrawalsSen ||
      paidAllocTotal !== totalPaidOutSen
    ) {
      return buildUnavailableSummary(
        input.range,
        now,
        "Withdrawal requests and order payout allocations do not reconcile."
      );
    }

    for (const pr of input.payoutRequests) {
      const s = (pr.status ?? "").toLowerCase();
      const rec = allocByRequest.get(pr.id) ?? { reserved: 0, paid: 0 };
      if (RESERVED_PAYOUT_STATUSES.has(s)) {
        if (rec.reserved !== (pr.amount_sen ?? 0) || rec.paid !== 0) {
          return buildUnavailableSummary(
            input.range,
            now,
            "Reserved withdrawal request does not match its order allocations."
          );
        }
      } else if (PAID_OUT_STATUSES.has(s)) {
        if (rec.paid !== (pr.amount_sen ?? 0) || rec.reserved !== 0) {
          return buildUnavailableSummary(
            input.range,
            now,
            "Paid withdrawal request does not match its order allocations."
          );
        }
      } else if (s === "failed" || s === "rejected") {
        if (rec.reserved !== 0 || rec.paid !== 0) {
          return buildUnavailableSummary(
            input.range,
            now,
            "Failed or rejected withdrawal still has active order allocations."
          );
        }
      }
    }
  }

  let totalSalesSen = 0;
  let executedRefundsSen = 0;
  let commissionTotalSen = 0;
  let commissionReversalSen = 0;
  let pendingSettlementSen = 0;
  let protectionReserveSen = 0;
  let nextProtectionReleaseMs: number | null = null;
  let nextProtectionReleaseAmountSen = 0;
  let protectionDeadlineUnavailable = false;
  let frozenDisputeSen = 0;
  let maturedCompletedNetSen = 0;
  let allocatedAvailableForPayoutSen = 0;
  let matchedOrderAllocTotal = 0;
  let expectedActiveAllocTotal = 0;
  if (useAllocations) {
    for (const amt of allocatedByOrder.values()) {
      expectedActiveAllocTotal += amt;
    }
  }
  let verifiedOrderCount = 0;

  // Prepare 7-day buckets ending at `now` in Asia/Kuala_Lumpur (UTC+8)
  const dayBuckets = new Map<string, SalesChartPoint>();
  const chartDays = 7;
  for (let offset = chartDays - 1; offset >= 0; offset--) {
    const d = new Date(nowMs - offset * 24 * 60 * 60 * 1000);
    const key = toDayKey(d);
    const myt = toMytShiftedDate(d);
    dayBuckets.set(key, {
      isoDate: key,
      label: WEEKDAY_LABELS[myt.getUTCDay()] ?? key.slice(5),
      amountSen: 0,
    });
  }

  const transactions: SellerTransactionItem[] = [];
  const seenOrderIds = new Set<string>();

  for (const order of input.orders) {
    if (seenOrderIds.has(order.id)) continue;
    seenOrderIds.add(order.id);

    const statusLower = (order.status ?? "").toLowerCase();
    const payment = paymentByOrder.get(order.id);
    const checkoutSession = order.checkout_session_id
      ? checkoutById.get(order.checkout_session_id) ?? null
      : null;
    // P0.6: Authoritative payment proof (never rely on paid_at alone when payment records are evaluated)
    const hasAuthoritativeSources =
      input.checkoutSessions !== undefined ||
      Boolean(order.checkout_session_id) ||
      input.payments.length > 0;
    const paymentVerified = hasAuthoritativeSources
      ? isAuthoritativeOrderPaymentVerified({
          order,
          checkoutSession,
          legacyPayment: payment ?? null,
        })
      : Boolean(order.paid_at);

    const adj = refundByOrder.get(order.id);
    const refundedProductSen = adj?.product ?? 0;
    const refundedSellerSen = adj?.sellerDeduct ?? 0;
    const refundedCommSen = adj?.commRev ?? 0;

    const grossSen = Math.max(0, (order.subtotal_sen ?? 0) - refundedProductSen);
    const netSen = Math.max(0, (order.seller_net_sen ?? 0) - refundedSellerSen);
    const effectiveTs = order.paid_at ?? order.created_at;
    const effectiveMs = Date.parse(effectiveTs);
    const inRange =
      cutoffMs === null || (!Number.isNaN(effectiveMs) && effectiveMs >= cutoffMs);

    const isPaidCohortOrder =
      paymentVerified && !UNPAID_OR_CANCELLED_STATUSES.has(statusLower);
    const isVerifiedSale =
      paymentVerified && !EXCLUDED_CANCELLED_STATUSES.has(statusLower);
    const isFrozenDispute =
      statusLower === "disputed" ||
      frozenDisputeOrders.has(order.id) ||
      blockingRefundOrders.has(order.id);

    // Matching paid-order cohort for original commission and commission reversals (includes fully refunded orders)
    if (isPaidCohortOrder && inRange) {
      commissionTotalSen += order.commission_sen ?? 0;
      if (refundedProductSen > 0 || refundedCommSen > 0) {
        executedRefundsSen += refundedProductSen;
        commissionReversalSen += refundedCommSen;
      }
    }

    if (isVerifiedSale) {
      // Range-scoped Total Sales
      if (inRange) {
        totalSalesSen += grossSen;
        verifiedOrderCount += 1;
      }

      // Mutually exclusive all-time balance buckets with authoritative protection deadline
      if (isFrozenDispute) {
        frozenDisputeSen += netSen;
      } else if (IN_PROGRESS_SETTLEMENT_STATUSES.has(statusLower)) {
        pendingSettlementSen += netSen;
      } else if (COMPLETED_STATUSES.has(statusLower)) {
        const hasValidCompletedAt = Boolean(
          order.completed_at && !Number.isNaN(Date.parse(order.completed_at))
        );
        if (
          hasValidCompletedAt &&
          isEligibleForWithdrawalRelease(
            order.completed_at,
            nowMs,
            order.protection_expires_at,
            order.dispute_settled_at
          )
        ) {
          maturedCompletedNetSen += netSen;
          if (useAllocations) {
            const orderAlloc = allocatedByOrder.get(order.id) ?? 0;
            if (orderAlloc > netSen) {
              return buildUnavailableSummary(
                input.range,
                now,
                "Order payout allocations exceed adjusted order earnings."
              );
            }
            allocatedAvailableForPayoutSen += netSen - orderAlloc;
            matchedOrderAllocTotal += orderAlloc;
          }
        } else {
          protectionReserveSen += netSen;
          if (netSen > 0) {
            const expIso = hasValidCompletedAt
              ? getProtectionExpiresAt(
                  order.completed_at,
                  order.protection_expires_at,
                  order.dispute_settled_at
                )
              : null;
            const expMs = expIso ? Date.parse(expIso) : Number.NaN;
            if (!expIso || Number.isNaN(expMs)) {
              protectionDeadlineUnavailable = true;
            } else if (
              nextProtectionReleaseMs === null ||
              expMs < nextProtectionReleaseMs
            ) {
              nextProtectionReleaseMs = expMs;
              nextProtectionReleaseAmountSen = netSen;
            } else if (expMs === nextProtectionReleaseMs) {
              nextProtectionReleaseAmountSen += netSen;
            }
          }
        }
      }

      // Weekly Sales Chart bucket
      if (!Number.isNaN(effectiveMs)) {
        const key = toDayKey(new Date(effectiveMs));
        const bucket = dayBuckets.get(key);
        if (bucket) {
          bucket.amountSen += grossSen;
        }
      }
    }

    const mapped = mapTransactionStatus(statusLower, paymentVerified);
    transactions.push({
      id: order.id,
      orderCode: order.order_code,
      itemTitle: itemTitleByOrder.get(order.id) ?? "Campus Order",
      amountSen: order.subtotal_sen ?? 0,
      statusLabel: mapped.label,
      statusTone: mapped.tone,
      timestamp: effectiveTs,
    });
  }

  if (useAllocations && matchedOrderAllocTotal !== expectedActiveAllocTotal) {
    return buildUnavailableSummary(
      input.range,
      now,
      "Payout allocations reference missing or ineligible orders."
    );
  }

  const availableForPayoutSen = useAllocations
    ? allocatedAvailableForPayoutSen
    : Math.max(0, maturedCompletedNetSen - reservedWithdrawalsSen - totalPaidOutSen);

  const outstandingEarningsSen =
    pendingSettlementSen +
    protectionReserveSen +
    frozenDisputeSen +
    availableForPayoutSen +
    reservedWithdrawalsSen;

  return {
    available: true,
    asOf: now.toISOString(),
    range: input.range,
    totalSalesSen,
    executedRefundsSen,
    netSalesSen: totalSalesSen,
    pendingSettlementSen,
    protectionReserveSen,
    nextProtectionReleaseAt:
      nextProtectionReleaseMs !== null
        ? new Date(nextProtectionReleaseMs).toISOString()
        : null,
    nextProtectionReleaseAmountSen,
    protectionDeadlineUnavailable,
    frozenDisputeSen,
    availableForPayoutSen,
    reservedWithdrawalsSen,
    totalPaidOutSen,
    outstandingEarningsSen,
    failedWithdrawalCount,
    commissionTotalSen,
    commissionReversalSen,
    netCommissionSen: Math.max(0, commissionTotalSen - commissionReversalSen),
    verifiedOrderCount,
    transactions: transactions.slice(0, 6),
    chartPoints: Array.from(dayBuckets.values()),
  };
}
