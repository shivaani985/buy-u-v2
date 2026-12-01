import { Check, ExternalLink, ShieldAlert } from "lucide-react";
import type { OrderDisputeSummaryView } from "@/lib/disputes/data";
import {
  getDisputeReasonLabel,
  getDisputeRefundStatus,
  getDisputeStatusBadge,
  isCurrentDisputeSettlement,
  formatDisputeDate as formatTs,
} from "@/lib/disputes/validation";
import { formatCurrencySen } from "@/lib/format";

interface DisputeDetailCardProps {
  dispute: OrderDisputeSummaryView;
  settledAt?: string | null;
  isService?: boolean;
  showSellerFinancials?: boolean;
}

export function DisputeDetailCard({ dispute, isService = false, settledAt, showSellerFinancials = false }: DisputeDetailCardProps) {
  const badge = getDisputeStatusBadge(dispute.status);
  const { refund, resolutionType } = dispute;
  const response = dispute.reporterRole === "seller" ? dispute.buyerResponse : dispute.sellerResponse;
  const respondedAt = dispute.reporterRole === "seller" ? dispute.buyerRespondedAt : dispute.sellerRespondedAt;
  const responseEvidence = dispute.reporterRole === "seller" ? dispute.buyerEvidence : dispute.sellerEvidence;
  const released = resolutionType === "release_to_seller";
  const refundLabel = resolutionType === "full_refund" ? "Full Refund" : "Partial Refund";
  const refundStatus = getDisputeRefundStatus(dispute.refundExecutionStatus, refund, dispute.refundAmountSen);
  const refundCompleted = refundStatus === "completed";
  const currentSettlement = (released || refundCompleted) &&
    isCurrentDisputeSettlement(resolutionType, dispute.resolvedAt, refund?.completedAt, settledAt);

  const steps = [
    { label: "Opened", current: dispute.status === "open", done: true, ts: formatTs(dispute.createdAt) },
    {
      label: "Under Review",
      current: dispute.status === "under_review",
      done: dispute.status === "under_review" || dispute.status === "resolved",
      ts: formatTs(dispute.underReviewAt),
    },
    {
      label: "Resolved",
      current: dispute.status === "resolved",
      done: dispute.status === "resolved",
      ts: formatTs(dispute.resolvedAt),
    },
  ];

  return (
    <div className="border-t border-[#F4D5D3] bg-[#FFFDFD] px-5 py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 font-extrabold text-[#14121A]">
          <ShieldAlert className="h-4 w-4 text-[#B42318]" aria-hidden="true" />
          <span>Dispute {dispute.disputeCode}</span>
          <span className="font-semibold text-[#6B6779]">
            &middot; {dispute.customReason ? `Other (${dispute.customReason})` : (isService
              ? getDisputeReasonLabel(dispute.reasonCode, true) : dispute.reason) ?? dispute.reason}
          </span>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.toneClass}`}
        >
          {badge.label}
        </span>
      </div>

      {/* 3-step dispute timeline */}
      <ol className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#ECEAF3] bg-[#FAF9FC] p-2.5">
        {steps.map((s, idx) => (
          <li key={s.label} aria-current={s.current ? "step" : undefined} className="flex items-start gap-1.5">
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${
                s.done
                  ? "bg-[#4E2A84] text-white"
                  : "border border-[#D7D2E5] bg-white text-[#8B869B]"
              }`}
              aria-hidden="true"
            >
              {s.done ? <Check className="h-2.5 w-2.5" /> : idx + 1}
            </span>
            <div className="min-w-0">
              <p
                className={`text-[11px] font-bold ${
                  s.done ? "text-[#14121A]" : "text-[#6B6779]"
                }`}
              >
                {s.label}
              </p>
              {s.ts ? (
                <p className="break-words text-[10px] text-[#6B6779]">{s.ts}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>

      {/* Buyer Complaint */}
      {dispute.description ? (
        <div className="mt-3 rounded-xl border border-[#ECEAF3] bg-white p-3">
          <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#6B6779]">
            {dispute.reporterRole === "seller" ? "Seller report" : "Buyer report"}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[#14121A]">
            {dispute.description}
          </p>
          {dispute.reportEvidence.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {dispute.reportEvidence.map((ev, i) => (
                <a
                  key={ev.path}
                  href={ev.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E6E3EE] bg-[#FAF9FC] px-2.5 py-1 text-[11px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
                >
                  <span>Photo {i + 1}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Seller Response */}
      {response ? (
        <div className="mt-2.5 rounded-xl border border-[#D6EEEE] bg-[#F4FAFA] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#006A6D]">
              {dispute.reporterRole === "seller" ? "Buyer response" : "Seller response"}
            </p>
            {respondedAt ? (
              <span className="text-[10.5px] text-[#6B6779]">
                {formatTs(respondedAt)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[#14121A]">
            {response}
          </p>
          {responseEvidence.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {responseEvidence.map((ev, i) => (
                <a
                  key={ev.path}
                  href={ev.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#B8E3E4] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#006A6D] hover:border-[#008285]"
                >
                  <span>Photo {i + 1}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Admin Resolution */}
      {dispute.status === "resolved" ? (
        <div className="mt-2.5 rounded-xl border border-[#DCD0F0] bg-[#F7F3FD] p-3 text-[#3E2468]">
          <div className="flex flex-wrap justify-between gap-1.5">
            <h3 className="text-xs font-extrabold text-[#4E2A84]">Buy-U Admin Resolution</h3>
            {dispute.resolvedAt && <time dateTime={dispute.resolvedAt}>{formatTs(dispute.resolvedAt)} MYT</time>}
          </div>
          {released ? <>
            <p className="mt-1 font-bold">Payment Released to Seller</p>
            <p>{currentSettlement
              ? "This dispute is resolved and the applicable earnings hold has ended."
              : "No refund was issued under this decision. Earnings from this order follow the settlement rules in effect when the decision was recorded."}</p>
          </> : resolutionType === "full_refund" || resolutionType === "partial_refund" ? <>
            <p className="mt-1 font-bold">{refundCompleted ? `${refundLabel} Completed` : refundStatus}</p>
            {dispute.refundAmountSen !== null && <p>{refundLabel} approved · {formatCurrencySen(dispute.refundAmountSen)}</p>}
            {refundCompleted && <>
              <p>Buyer refund · {refund?.amountSen == null ? "Unavailable" : formatCurrencySen(refund.amountSen)}</p>
              {showSellerFinancials && <>
                <p>Commission reversal · {refund?.commissionReversalSen == null ? "Unavailable" : formatCurrencySen(refund.commissionReversalSen)}</p>
                <p>Seller deduction · {refund?.sellerDeductionSen == null ? "Unavailable" : formatCurrencySen(refund.sellerDeductionSen)}</p>
              </>}
              {refund?.completedAt && <p>Executed <time dateTime={refund.completedAt}>{formatTs(refund.completedAt)} MYT</time></p>}
              {dispute.refundReference && <p className="break-words">Simulated refund reference {dispute.refundReference}</p>}
            </>}
          </> : null}
          <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{dispute.resolutionExplanation ?? "No additional resolution explanation was recorded."}</p>
          {currentSettlement && <p className="mt-2 font-semibold">Protection Ended by Admin Resolution · {formatTs(settledAt)} MYT</p>}
        </div>
      ) : null}
    </div>
  );
}
