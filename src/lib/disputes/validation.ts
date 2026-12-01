import {
  BUYER_PROTECTION_HOURS,
  getProtectionExpiresAt,
  isEligibleForWithdrawalRelease,
  isWithinBuyerProtectionWindow,
} from "../financials/policy.ts";

export type DisputeReasonCode =
  | "not_received"
  | "not_as_described"
  | "damaged"
  | "wrong_item"
  | "missing_item"
  | "food_quality"
  | "seller_unresponsive"
  | "buyer_no_show"
  | "buyer_pin_refusal"
  | "buyer_unresponsive"
  | "buyer_service_refusal"
  | "abuse"
  | "fraud"
  | "other";

export type DisputeStatus = "open" | "under_review" | "resolved";

export type DisputeResolutionType =
  | "release_to_seller"
  | "full_refund"
  | "partial_refund";

export type RefundExecutionStatus =
  | "not_applicable"
  | "pending_execution"
  | "executed"
  | "failed";

export const DISPUTE_EVIDENCE_BUCKET = "dispute-evidence";
export const MAX_DISPUTE_EVIDENCE_FILES = 5;
export const MAX_DISPUTE_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const COMPLETED_ORDER_DISPUTE_WINDOW_HOURS = BUYER_PROTECTION_HOURS;

export const ALLOWED_DISPUTE_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const DISPUTE_REASONS: Array<{
  code: DisputeReasonCode;
  label: string;
}> = [
  { code: "not_received", label: "Item not received" },
  { code: "not_as_described", label: "Item not as described" },
  { code: "damaged", label: "Damaged or defective item" },
  { code: "wrong_item", label: "Wrong item received" },
  { code: "missing_item", label: "Missing item or quantity" },
  { code: "food_quality", label: "Food quality or safety issue" },
  { code: "seller_unresponsive", label: "Seller unresponsive" },
  { code: "buyer_no_show", label: "Buyer did not collect the order" },
  { code: "buyer_pin_refusal", label: "Buyer refuses to provide completion PIN" },
  { code: "buyer_unresponsive", label: "Buyer unresponsive" },
  { code: "buyer_service_refusal", label: "Buyer refuses to confirm service delivery" },
  { code: "abuse", label: "Abusive or inappropriate behaviour" },
  { code: "fraud", label: "Suspected fraudulent behaviour" },
  { code: "other", label: "Other (please specify)" },
];

const SERVICE_DISPUTE_REASON_LABELS: Partial<Record<DisputeReasonCode, string>> = {
  not_received: "Service not delivered or incomplete",
  not_as_described: "Service not as agreed",
  damaged: "Poor quality or defective deliverable",
  wrong_item: "Wrong service delivered",
  missing_item: "Service not delivered or incomplete",
};

export function getDisputeReasonLabel(code: string | null, isService: boolean): string | undefined {
  if (code === null || !isValidDisputeReasonCode(code)) return undefined;
  return (isService ? SERVICE_DISPUTE_REASON_LABELS[code] : undefined)
    ?? DISPUTE_REASONS.find((reason) => reason.code === code)?.label;
}

export type DisputeRole = "buyer" | "seller";

export function getReportReasons(role: DisputeRole, order: {
  status: string;
  isServiceOrder: boolean;
  items: ReadonlyArray<{
    isFood?: boolean; availabilityMode?: string | null;
    pickupWindowStart: string | null; pickupWindowEnd?: string | null;
  }>;
}, now: number) {
  const preorder = order.items.filter((item) => item.isFood && item.availabilityMode === "pre_order");
  const paid = order.status === "paid";
  const collectionReached = (field: "pickupWindowStart" | "pickupWindowEnd") =>
    preorder.every((item) => item.pickupWindowStart && item.pickupWindowEnd && Date.parse(item[field] ?? "") <= now);
  const common: DisputeReasonCode[] = ["abuse", "fraud", "other"];
  const codes: DisputeReasonCode[] = role === "buyer"
    ? [...(collectionReached("pickupWindowEnd") ? ["not_received" as const] : []), "not_as_described", "damaged", "wrong_item",
       ...(order.items.some((item) => item.isFood) ? ["food_quality" as const] : []), "seller_unresponsive", ...common]
    : [
       ...(!order.isServiceOrder && paid && collectionReached("pickupWindowEnd") ? ["buyer_no_show" as const] : []),
       ...(paid && collectionReached("pickupWindowStart") ? ["buyer_pin_refusal" as const] : []),
       "buyer_unresponsive",
       ...(order.isServiceOrder && (paid || order.status === "handed_over") ? ["buyer_service_refusal" as const] : []),
       ...common,
     ];
  return codes.map((code) => ({
    code,
    label: code === "wrong_item" && !order.isServiceOrder
      ? "Incorrect or incomplete order" : getDisputeReasonLabel(code, order.isServiceOrder),
  }));
}

export function getResolutionExplanationLength(value: string): number {
  return [...value.trim()].length;
}

export function isValidResolutionExplanation(value: string): boolean {
  const length = getResolutionExplanationLength(value);
  return length >= 20 && length <= 2000;
}

export function getDisputeRefundStatus(executionStatus: string | null, refund: {
  status: string;
  amountSen?: number | null;
} | null, approvedAmountSen?: number | null) {
  if (executionStatus === "executed" && refund?.status === "succeeded" &&
      (approvedAmountSen == null || refund.amountSen == null || approvedAmountSen === refund.amountSen)) return "completed";
  if (executionStatus === "failed" && refund?.status === "failed") return "Refund Execution Failed";
  if (executionStatus === "pending_execution" || executionStatus === "failed") {
    if (refund?.status === "reconciliation_required") return "Refund Under Reconciliation";
    if (refund?.status === "processing") return "Refund Processing";
    if (executionStatus === "pending_execution" && refund?.status === "pending_execution") return "Refund Approved — Pending Execution";
  }
  return "Refund Status Unavailable";
}

export function isCurrentDisputeSettlement(resolutionType: string | null, resolvedAt: string | null,
  refundCompletedAt: string | null | undefined, settledAt: string | null | undefined) {
  const time = resolutionType === "release_to_seller" ? resolvedAt : refundCompletedAt;
  return Boolean(time && settledAt && Date.parse(time) === Date.parse(settledAt));
}

const disputeDate = new Intl.DateTimeFormat("en-MY", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  timeZone: "Asia/Kuala_Lumpur",
});

export function formatDisputeDate(iso: string | null | undefined): string | null {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? disputeDate.format(time) : null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test((value ?? "").trim());
}

export function isValidDisputeReasonCode(
  code: string
): code is DisputeReasonCode {
  return DISPUTE_REASONS.some((r) => r.code === code);
}

export function validateDisputeEvidenceFileMeta(meta: {
  type: string;
  size: number;
}): { ok: boolean; error?: string; ext?: string } {
  const mime = (meta.type ?? "").toLowerCase();
  if (!ALLOWED_DISPUTE_IMAGE_MIMES.has(mime)) {
    return {
      ok: false,
      error: "Only JPG, PNG, and WebP images are supported as dispute evidence.",
    };
  }
  if (!Number.isFinite(meta.size) || meta.size <= 0) {
    return { ok: false, error: "Image file is empty." };
  }
  if (meta.size > MAX_DISPUTE_EVIDENCE_BYTES) {
    return {
      ok: false,
      error: "Each evidence image must be 5 MB or smaller.",
    };
  }
  const ext =
    mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  return { ok: true, ext };
}

export function isDisputeEvidencePathOwned(
  path: string,
  ownerUid: string,
  orderId: string
): boolean {
  const clean = (path ?? "").trim();
  if (!clean || clean.includes("..") || !isValidUuid(ownerUid) || !isValidUuid(orderId)) {
    return false;
  }
  const re = new RegExp(`^${ownerUid}/${orderId}/[A-Za-z0-9._-]+$`);
  return re.test(clean);
}

export function isDisputeEvidencePathAuthorized(
  path: string,
  orderId: string,
  participantIds: string[]
): boolean {
  return participantIds.some((uid) =>
    isDisputeEvidencePathOwned(path, uid, orderId)
  );
}

export function buildPrivateDisputeEvidenceUrl(
  orderId: string,
  path: string
): string {
  return `/api/disputes/evidence?orderId=${encodeURIComponent(
    orderId
  )}&path=${encodeURIComponent(path)}`;
}

export function evaluateBuyerDisputeEligibility(input: {
  status: string;
  paidAt: string | null;
  completedAt: string | null;
  protectionExpiresAt?: string | null;
  disputeSettledAt?: string | null;
  hasActiveDispute: boolean;
  hasPendingRefundExecution?: boolean;
  nowMs?: number;
}): { eligible: boolean; reason?: string } {
  const s = (input.status ?? "").toLowerCase();
  if (input.disputeSettledAt) return { eligible: false, reason: "This order has been finally settled." };
  if (input.hasActiveDispute || s === "disputed") {
    return { eligible: false, reason: "An active dispute is already open." };
  }
  if (input.hasPendingRefundExecution) {
    return {
      eligible: false,
      reason: "A refund decision is already pending execution for this order.",
    };
  }
  if (!input.paidAt) {
    return {
      eligible: false,
      reason: "Only verified paid orders can be disputed.",
    };
  }
  if (s === "paid" || s === "handed_over") {
    return { eligible: true };
  }
  if (s === "completed") {
    if (!input.completedAt) {
      return {
        eligible: false,
        reason: "Completed timestamp missing for protection window check.",
      };
    }
    const nowMs = input.nowMs ?? Date.now();
    if (!isWithinBuyerProtectionWindow(input.completedAt, nowMs, input.protectionExpiresAt)) {
      return {
        eligible: false,
        reason: "The buyer protection window has ended.",
      };
    }
    return { eligible: true };
  }
  return {
    eligible: false,
    reason: "This order status is not eligible for a dispute.",
  };
}

export function getDisputeStatusBadge(status: string): {
  label: string;
  toneClass: string;
} {
  switch ((status ?? "").toLowerCase()) {
    case "open":
      return {
        label: "Open",
        toneClass: "bg-[#FEF2F2] text-[#B42318] border-[#F9C6C2]",
      };
    case "under_review":
      return {
        label: "Under Review",
        toneClass: "bg-[#F3EEFA] text-[#4E2A84] border-[#DCD0F0]",
      };
    case "resolved":
      return {
        label: "Resolved",
        toneClass: "bg-[#E6F6F6] text-[#006A6D] border-[#B8E3E4]",
      };
    default:
      return {
        label: status,
        toneClass: "bg-[#F6F5F9] text-[#6B6779] border-[#E6E3EE]",
      };
  }
}

export function getDisputeResolutionSummary(input: {
  resolutionType: string | null;
  refundAmountSen: number | null;
  refundExecutionStatus: string | null;
}): string | null {
  const rt = (input.resolutionType ?? "").toLowerCase();
  if (!rt) return null;
  const rm = `RM ${(Math.max(0, input.refundAmountSen ?? 0) / 100).toFixed(2)}`;
  if (rt === "release_to_seller") {
    return "Released to Seller";
  }
  if (rt === "full_refund" || rt === "partial_refund") {
    const label = rt === "full_refund" ? "Full refund" : "Partial refund";
    if (input.refundExecutionStatus === "executed") return `${label} completed (${rm})`;
    const status = input.refundExecutionStatus === "failed" ? "execution failed" : "pending execution";
    return `${label} ${status} (${rm})`;
  }
  return rt;
}

export function getSellerDisputeEarningsDisplay(
  input: {
    status: string;
    orderStatus: string;
    sellerNetSen: number;
    resolutionType: string | null;
    refundAmountSen?: number | null;
    refundExecutionStatus: string | null;
    refund: { status: string; sellerDeductionSen?: number | null; amountSen?: number | null } | null;
    completedAt?: string | null;
    protectionExpiresAt?: string | null;
    disputeSettledAt?: string | null;
    adjustedNetSen?: number | null;
    allocatedSen?: number | null;
    paymentVerified?: boolean;
    hasActiveDispute?: boolean;
  },
  nowMs: number
) {
  const display = (label: string, amountSen: number | null, toneClass: string, availableSen: number | null = null) =>
    ({ label, amountSen, toneClass, availableSen });
  const base = input.sellerNetSen;
  const isRefund = input.resolutionType === "full_refund" || input.resolutionType === "partial_refund";
  const refundState = isRefund ? getDisputeRefundStatus(input.refundExecutionStatus, input.refund, input.refundAmountSen) : null;
  if (input.status === "open" || input.status === "under_review" ||
      (refundState !== null && refundState !== "completed") || input.hasActiveDispute) {
    return display("Earnings Frozen", refundState === "Refund Status Unavailable" ? null : base, "text-[#B42318]");
  }

  if (refundState === "completed" && input.resolutionType === "full_refund" && input.orderStatus === "refunded") {
    return display("Fully Refunded", 0, "text-[#6B6779]");
  }

  const unavailable = () => display("Earnings Unavailable", null, "text-[#6B6779]");
  if (input.status !== "resolved" || input.orderStatus === "refunded" ||
      (refundState === "completed" && input.resolutionType === "full_refund")) return unavailable();

  let adjusted = base;
  if (refundState === "completed") {
    const deduction = input.refund?.sellerDeductionSen;
    if (deduction == null || deduction < 0 || deduction > base) return unavailable();
    adjusted = base - deduction;
    if (input.adjustedNetSen !== undefined && input.adjustedNetSen !== adjusted) return unavailable();
  }

  if (input.orderStatus === "paid" || input.orderStatus === "handed_over") {
    return display("Pending Settlement", adjusted, "text-[#B45309]");
  }
  if (input.orderStatus !== "completed" ||
      !getProtectionExpiresAt(input.completedAt, input.protectionExpiresAt, input.disputeSettledAt)) return unavailable();
  if (!isEligibleForWithdrawalRelease(input.completedAt, nowMs, input.protectionExpiresAt, input.disputeSettledAt)) {
    return display("In Buyer Protection", adjusted, "text-[#4E2A84]");
  }

  const remaining = input.paymentVerified && input.adjustedNetSen === adjusted && input.allocatedSen != null
    ? Math.max(0, adjusted - input.allocatedSen) : null;
  return display("Earnings Hold Ended", adjusted, "text-[#047857]", remaining);
}
