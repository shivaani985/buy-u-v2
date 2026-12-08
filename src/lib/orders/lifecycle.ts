import { formatMytDateTime } from "../financials/policy.ts";

export interface OrderStatusBadge {
  label: string;
  toneClass: string;
}

export interface OrderTimelineStep {
  key: "placed" | "paid" | "in_progress" | "completed";
  label: string;
  done: boolean;
  active: boolean;
  timestamp: string | null;
}

export const ORDER_STATUS_TABS = [
  { key: "all", label: "All" },
  { key: "to-pay", label: "To Pay" },
  { key: "in-progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
  { key: "refund-dispute", label: "Refund & Dispute" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export type OrderTab = (typeof ORDER_STATUS_TABS)[number]["key"];
export type OrderTypeFilter = "all" | "products" | "services";

export const LATE_PAYMENT_GUIDANCE =
  "Your payment requires further verification. Please do not make another payment while your transaction is under review.";

export function getOrderPresentation(input: {
  status: string;
  paymentStatus?: string | null;
  paymentDeadline?: string | null;
  hasFinancialIssue?: boolean;
  refundStatus?: string | null;
  isService?: boolean;
  completionMethod?: string | null;
}, now: number) {
  const { paymentStatus, paymentDeadline, hasFinancialIssue, refundStatus, isService } = input;
  let status = input.status;
  if (status === "pending_payment" && paymentDeadline && Date.parse(paymentDeadline) <= now) {
    status = "expired";
  }
  const tab: Exclude<OrderTab, "all"> =
    paymentStatus === "late_payment_review" || hasFinancialIssue || isBlockingRefundStatus(refundStatus) || status === "disputed" || status === "refunded"
      ? "refund-dispute"
      : status === "pending_payment" ? "to-pay"
      : status === "paid" || status === "handed_over" ? "in-progress"
      : status === "completed" ? "completed"
      : "cancelled";
  const badge = getOrderStatusBadge(status, paymentStatus, isService);
  if (status === "completed" && input.completionMethod === "admin_resolve") badge.label = "Completed by Admin Resolution";
  if (paymentStatus !== "late_payment_review" && status !== "refunded" && tab === "refund-dispute") {
    if (isBlockingRefundStatus(refundStatus)) {
      badge.label = refundStatus === "failed" || refundStatus === "reconciliation_required" ? "Refund under review"
        : "Refund pending";
      badge.toneClass = "bg-amber-50 text-amber-900 border-amber-200";
    } else if (hasFinancialIssue) {
      badge.label = "Disputed";
    }
  }
  return { status, tab, badge };
}

export function isBlockingRefundStatus(status?: string | null) {
  return ["pending_execution", "processing", "failed", "reconciliation_required"].includes(status ?? "");
}

/**
 * Authoritative eligibility rule for buyer-initiated unpaid order cancellation
 * under To Pay (shared across order cards, details views, and server actions).
 */
export function isUnpaidOrderCancellable(
  input: {
    status: string;
    paymentStatus?: string | null;
    paymentDeadline?: string | null;
    paidAt?: string | null;
    hasFinancialIssue?: boolean;
    refundStatus?: string | null;
  },
  now: number
): boolean {
  if (input.paidAt) return false;
  if (input.paymentStatus === "paid" || input.paymentStatus === "late_payment_review") {
    return false;
  }
  if (input.hasFinancialIssue || isBlockingRefundStatus(input.refundStatus)) {
    return false;
  }
  const { status, tab } = getOrderPresentation(
    {
      status: input.status,
      paymentStatus: input.paymentStatus,
      // A local deadline does not resolve a held payment.
      hasFinancialIssue: input.hasFinancialIssue,
      refundStatus: input.refundStatus,
    },
    now
  );
  return tab === "to-pay" && status === "pending_payment";
}

export function normalizePickupPinInput(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

export function isValidPickupPinFormat(pin: string): boolean {
  return /^\d{6}$/.test(pin.trim());
}

/**
 * Returns the authoritative purchased `pickup_window_start` ISO timestamp for
 * Pre-order Food orders (strictly from immutable `order_items` snapshots).
 * Returns `null` for ordinary products, Packaged Food, and services.
 */
export function getPreorderCollectionStart(
  items: ReadonlyArray<{
    isFood?: boolean | null;
    availabilityMode?: string | null;
    pickupWindowStart?: string | null;
  }>
): string | null {
  let latestMs: number | null = null;
  let latestIso: string | null = null;
  for (const item of items) {
    if (
      item.isFood !== true ||
      item.availabilityMode !== "pre_order" ||
      !item.pickupWindowStart
    ) {
      continue;
    }
    const ms = Date.parse(item.pickupWindowStart);
    if (Number.isNaN(ms)) continue;
    if (latestMs === null || ms > latestMs) {
      latestMs = ms;
      latestIso = new Date(ms).toISOString();
    }
  }
  return latestIso;
}

export function isBeforePreorderCollectionStart(
  collectionStartIso: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!collectionStartIso) return false;
  const startMs = Date.parse(collectionStartIso);
  if (Number.isNaN(startMs)) return false;
  return nowMs < startMs;
}

export function formatCollectionNotStartedMessage(
  collectionStartIso: string | null | undefined
): string {
  const formatted = formatMytDateTime(collectionStartIso);
  return formatted
    ? `Collection has not started yet. Available from ${formatted}.`
    : "Collection has not started yet.";
}

export function getOrderStatusBadge(
  status: string,
  paymentStatus?: string | null,
  isService = false
): OrderStatusBadge {
  if (paymentStatus === "late_payment_review") {
    return {
      label: "Payment under review",
      toneClass: "bg-[#FEF3E6] text-[#B54708] border-[#F6D6B0]",
    };
  }
  switch (status.toLowerCase()) {
    case "completed":
      return {
        label: "Completed",
        toneClass: "bg-[#ECFDF3] text-[#027A48] border-[#ABEFC6]",
      };
    case "handed_over":
      return {
        label: "Awaiting Receipt Confirmation",
        toneClass: "bg-[#F3EEFA] text-[#4E2A84] border-[#DCD0F0]",
      };
    case "paid":
      return {
        label: isService ? "Awaiting Service" : "Awaiting Collection",
        toneClass: "bg-[#E6F6F6] text-[#008285] border-[#B8E3E4]",
      };
    case "pending_payment":
      return {
        label: "Awaiting Payment",
        toneClass: "bg-[#F3EEFA] text-[#4E2A84] border-[#DCD0F0]",
      };
    case "expired":
      return {
        label: "Payment Expired",
        toneClass: "bg-[#F6F5F9] text-[#6B6779] border-[#E6E3EE]",
      };
    case "disputed":
      return {
        label: "Disputed",
        toneClass: "bg-[#FEF2F2] text-[#B42318] border-[#F9C6C2]",
      };
    case "refunded":
      return {
        label: "Refunded",
        toneClass: "bg-[#F6F5F9] text-[#6B6779] border-[#E6E3EE]",
      };
    case "cancelled":
    case "canceled":
      return {
        label: "Cancelled",
        toneClass: "bg-[#F6F5F9] text-[#6B6779] border-[#E6E3EE]",
      };
    default:
      return {
        label: status.replace(/_/g, " "),
        toneClass: "bg-[#F6F5F9] text-[#6B6779] border-[#E6E3EE]",
      };
  }
}

export interface OrderTimelineSnapshot {
  status: string;
  createdAt: string;
  paidAt: string | null;
  completedAt: string | null;
  paymentDeadline: string | null;
}

export function getOrderTimelineSteps(
  snapshot: OrderTimelineSnapshot,
  snapshotAt: number,
  paymentStatus?: string | null,
): OrderTimelineStep[] {
  const { status, createdAt, paidAt, completedAt, paymentDeadline } = snapshot;
  const reviewing = paymentStatus === "late_payment_review";
  const awaitingPayment = status === "pending_payment"
    && (!paymentDeadline || Date.parse(paymentDeadline) > snapshotAt);
  const paid = Boolean(paidAt);
  const completed = Boolean(completedAt);
  return [
    { key: "placed", label: "Placed", done: true, active: !reviewing && awaitingPayment, timestamp: createdAt },
    { key: "paid", label: "Paid", done: paid, active: false, timestamp: paidAt },
    { key: "in_progress", label: "In Progress", done: paid, active: !reviewing && (status === "paid" || status === "handed_over"), timestamp: paidAt },
    { key: "completed", label: "Completed", done: completed, active: !reviewing && status === "completed", timestamp: completedAt },
  ];
}

export function shouldShowSafeCollectionReminder(input: {
  isServiceOrder: boolean;
  items: Array<{ isService: boolean }>;
  status: string;
  paymentVerified: boolean;
  reviewing: boolean;
  blocked: boolean;
  refundStatus?: string | null;
  refundType?: string | null;
}): boolean {
  if (input.isServiceOrder || !input.items.some((item) => !item.isService)) {
    return false;
  }
  if (!input.paymentVerified || input.reviewing || input.blocked) {
    return false;
  }
  if (input.refundStatus === "succeeded" && input.refundType === "full") {
    return false;
  }
  return input.status === "paid" || input.status === "handed_over";
}
