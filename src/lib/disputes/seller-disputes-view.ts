import type { SellerDisputeItemView, DisputeEvidenceLink } from "./data.ts";
import {
  getDisputeRefundStatus,
  getSellerDisputeEarningsDisplay,
  isCurrentDisputeSettlement,
  type DisputeStatus,
} from "./validation.ts";

export type DisputeStatusFilterKey = "all" | DisputeStatus;
export type DisputeReporterFilterKey = "all" | "buyer" | "seller";
export type DisputeSortKey = "newest" | "oldest";

export interface DisputeStatusCounts {
  all: number;
  open: number;
  under_review: number;
  resolved: number;
}

export function computeDisputeStatusCounts(
  disputes: ReadonlyArray<Pick<SellerDisputeItemView, "status">>
): DisputeStatusCounts {
  const counts: DisputeStatusCounts = {
    all: disputes.length,
    open: 0,
    under_review: 0,
    resolved: 0,
  };
  for (const d of disputes) {
    if (d.status === "open") counts.open += 1;
    else if (d.status === "under_review") counts.under_review += 1;
    else if (d.status === "resolved") counts.resolved += 1;
  }
  return counts;
}

export function filterAndSortSellerDisputes(
  disputes: SellerDisputeItemView[],
  options: {
    status: DisputeStatusFilterKey;
    reporter: DisputeReporterFilterKey;
    query: string;
    sort: DisputeSortKey;
  }
): SellerDisputeItemView[] {
  const q = options.query.trim().toLowerCase();
  const filtered = disputes.filter((d) => {
    if (options.status !== "all" && d.status !== options.status) return false;
    if (options.reporter !== "all" && d.reporterRole !== options.reporter) {
      return false;
    }
    if (q) {
      const itemTitles = d.items.map((it) => it.title).join(" ");
      const haystack =
        `${d.disputeCode} ${d.orderCode} #${d.orderCode} ${d.buyerName} ${itemTitles}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const ta = Date.parse(a.createdAt);
    const tb = Date.parse(b.createdAt);
    const safeTa = Number.isFinite(ta) ? ta : 0;
    const safeTb = Number.isFinite(tb) ? tb : 0;
    const diff = options.sort === "oldest" ? safeTa - safeTb : safeTb - safeTa;
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export function paginateSellerDisputes<T>(items: T[], page: number, pageSize = 6) {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = items.slice(startIndex, startIndex + pageSize);
  const startItem = totalItems === 0 ? 0 : startIndex + 1;
  const endItem = Math.min(startIndex + pageSize, totalItems);
  return { pageItems, currentPage, totalPages, totalItems, startItem, endItem };
}

export interface SubmittedEvidenceGroup {
  roleLabel: string;
  submittedAt: string | null;
  items: DisputeEvidenceLink[];
}

/**
 * Counts distinct submitted case evidence attachments (deduped by private storage path).
 * Never includes unsubmitted/staged uploads.
 */
export function getSubmittedEvidenceSummary(dispute: SellerDisputeItemView): {
  totalCount: number;
  groups: SubmittedEvidenceGroup[];
} {
  const groups: SubmittedEvidenceGroup[] = [];
  const seen = new Set<string>();

  const collect = (
    roleLabel: string,
    submittedAt: string | null,
    links: DisputeEvidenceLink[]
  ) => {
    const unique: DisputeEvidenceLink[] = [];
    for (const ev of links) {
      if (!ev.path || seen.has(ev.path)) continue;
      seen.add(ev.path);
      unique.push(ev);
    }
    if (unique.length > 0) {
      groups.push({ roleLabel, submittedAt, items: unique });
    }
  };

  collect(
    dispute.reporterRole === "seller" ? "Seller Report" : "Buyer Report",
    dispute.createdAt,
    dispute.reportEvidence
  );

  if (dispute.reporterRole === "seller") {
    collect("Buyer Response", dispute.buyerRespondedAt, dispute.buyerEvidence);
  } else {
    collect("Seller Response", dispute.sellerRespondedAt, dispute.sellerEvidence);
  }

  return { totalCount: seen.size, groups };
}

export interface SellerDisputeFinancialProjection {
  earningsDisplay: ReturnType<typeof getSellerDisputeEarningsDisplay>;
  settlementLabel: string;
  settlementToneClass: string;
  isRefundDecision: boolean;
  refundCompleted: boolean;
  refundStatusLabel: string | null;
  currentSettlement: boolean;
  originalSubtotalSen: number;
  originalCommissionSen: number | null;
  originalSellerNetSen: number;
  approvedRefundSen: number | null;
  executedBuyerRefundSen: number | null;
  commissionReversalSen: number | null;
  sellerDeductionSen: number | null;
  adjustedCommissionSen: number | null;
  adjustedSellerNetSen: number | null;
}

/**
 * Authoritative financial projection built strictly on SH06-A helpers.
 * Never falls back to subtracting buyer refund from seller earnings.
 */
export function buildSellerDisputeFinancialProjection(
  dispute: SellerDisputeItemView,
  serverNow: number
): SellerDisputeFinancialProjection {
  const earningsDisplay = getSellerDisputeEarningsDisplay(dispute, serverNow);
  const rt = (dispute.resolutionType ?? "").toLowerCase();
  const isRefundDecision = rt === "full_refund" || rt === "partial_refund";
  const refundStatus = isRefundDecision
    ? getDisputeRefundStatus(
        dispute.refundExecutionStatus,
        dispute.refund,
        dispute.refundAmountSen
      )
    : null;
  const refundCompleted = refundStatus === "completed";
  const released = rt === "release_to_seller";
  const currentSettlement =
    (released || refundCompleted) &&
    isCurrentDisputeSettlement(
      dispute.resolutionType,
      dispute.resolvedAt,
      dispute.refund?.completedAt,
      dispute.disputeSettledAt
    );

  // Separate financial settlement badge label (never conflated with admin case status)
  let settlementLabel = earningsDisplay.label;
  let settlementToneClass = "bg-[#F0EEF3] text-[#4A4656]";

  if (dispute.status === "open" || dispute.status === "under_review") {
    settlementLabel = "Earnings Frozen";
    settlementToneClass = "bg-[#FEF2F2] text-[#B42318]";
  } else if (isRefundDecision) {
    if (refundCompleted) {
      settlementLabel =
        rt === "full_refund"
          ? "Full Refund Completed"
          : "Partial Refund Completed";
      settlementToneClass =
        rt === "full_refund"
          ? "bg-[#F0EEF3] text-[#4A4656]"
          : "bg-[#ECFDF3] text-[#027A48]";
    } else if (refundStatus === "Refund Approved — Pending Execution") {
      settlementLabel = "Refund Approved — Pending Execution";
      settlementToneClass = "bg-[#FEF3E6] text-[#B54708]";
    } else if (refundStatus === "Refund Processing") {
      settlementLabel = "Refund Processing";
      settlementToneClass = "bg-[#E4F0FC] text-[#14538A]";
    } else if (refundStatus === "Refund Execution Failed") {
      settlementLabel = "Refund Execution Failed";
      settlementToneClass = "bg-[#FEF2F2] text-[#B42318]";
    } else if (refundStatus === "Refund Under Reconciliation") {
      settlementLabel = "Refund Under Reconciliation";
      settlementToneClass = "bg-[#FEF3E6] text-[#B54708]";
    } else {
      settlementLabel = "Unavailable";
      settlementToneClass = "bg-[#F0EEF3] text-[#4A4656]";
    }
  } else if (released && dispute.status === "resolved") {
    if (earningsDisplay.label === "Earnings Hold Ended") {
      settlementLabel = "Payment Released to Seller";
      settlementToneClass = "bg-[#ECFDF3] text-[#027A48]";
    } else if (earningsDisplay.label === "Pending Settlement") {
      settlementLabel = "Pending Settlement";
      settlementToneClass = "bg-[#FEF3E6] text-[#B54708]";
    } else if (earningsDisplay.label === "In Buyer Protection") {
      settlementLabel = "In Buyer Protection";
      settlementToneClass = "bg-[#EDE5F6] text-[#4E2A84]";
    } else {
      settlementLabel = earningsDisplay.label;
      settlementToneClass = "bg-[#F0EEF3] text-[#4A4656]";
    }
  } else if (earningsDisplay.label === "Earnings Unavailable") {
    settlementLabel = "Unavailable";
    settlementToneClass = "bg-[#F0EEF3] text-[#4A4656]";
  }

  const originalCommissionSen =
    typeof dispute.commissionSen === "number" ? dispute.commissionSen : null;
  const executedBuyerRefundSen = refundCompleted
    ? (dispute.refund?.amountSen ?? null)
    : null;
  const commissionReversalSen = refundCompleted
    ? (dispute.refund?.commissionReversalSen ?? null)
    : null;
  const sellerDeductionSen = refundCompleted
    ? (dispute.refund?.sellerDeductionSen ?? null)
    : null;

  const adjustedCommissionSen =
    originalCommissionSen !== null
      ? refundCompleted
        ? commissionReversalSen !== null
          ? Math.max(0, originalCommissionSen - commissionReversalSen)
          : null
        : originalCommissionSen
      : null;

  return {
    earningsDisplay,
    settlementLabel,
    settlementToneClass,
    isRefundDecision,
    refundCompleted,
    refundStatusLabel: refundStatus,
    currentSettlement,
    originalSubtotalSen: dispute.subtotalSen,
    originalCommissionSen,
    originalSellerNetSen: dispute.sellerNetSen,
    approvedRefundSen: isRefundDecision ? dispute.refundAmountSen : null,
    executedBuyerRefundSen,
    commissionReversalSen,
    sellerDeductionSen,
    adjustedCommissionSen,
    adjustedSellerNetSen: earningsDisplay.amountSen,
  };
}
