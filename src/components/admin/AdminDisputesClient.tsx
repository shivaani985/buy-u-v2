"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Search,
  ShieldAlert,
  Store,
  User,
} from "lucide-react";
import {
  adminMarkDisputeUnderReviewAction,
  adminResolveDisputeAction,
} from "@/app/disputes/actions";
import { DisputeDetailCard } from "@/components/disputes/DisputeDetailCard";
import { ServiceOrderDetailsBlock } from "@/components/orders/ServiceOrderDetailsBlock";
import type { AdminDisputeItemView, AdminDisputeResolution } from "@/lib/disputes/data";
import {
  getResolutionExplanationLength,
  isValidResolutionExplanation,
  type DisputeResolutionType,
  type DisputeStatus,
} from "@/lib/disputes/validation";
import { calculateRefundBreakdown } from "@/lib/financials/policy";
import { formatCurrencySen, formatShortDate } from "@/lib/format";

interface AdminDisputesClientProps {
  disputes: AdminDisputeItemView[];
  initialDispute?: string;
}

type FilterKey = "all" | DisputeStatus;

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "under_review", label: "Under Review" },
  { key: "resolved", label: "Resolved" },
];

function parsePartialRefund(value: string, subtotal: number) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const cents = Math.round(Number(value) * 100);
  return cents > 0 && cents < subtotal ? cents : null;
}

// UI: ADMIN DISPUTE RESOLUTION — Dispute evidence review and refund/release resolution controls (/admin/disputes)
export function AdminDisputesClient({ disputes, initialDispute }: AdminDisputesClientProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState(initialDispute ?? "");
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [explanationsById, setExplanationsById] = useState<Record<string, string>>({});
  const [completionById, setCompletionById] = useState<Record<string, boolean>>({});
  const [fulfilmentById, setFulfilmentById] = useState<Record<string, boolean>>({});
  const [resTypeById, setResTypeById] = useState<
    Record<string, DisputeResolutionType>
  >({});
  const [partialRmById, setPartialRmById] = useState<Record<string, string>>(
    {}
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savedReviews, setSavedReviews] = useState<Record<string, { status: "under_review"; underReviewAt: string | null }>>({});
  const [savedResolutions, setSavedResolutions] = useState<Record<string, AdminDisputeResolution>>({});
  const [feedbackById, setFeedbackById] = useState<
    Record<string, { type: "success" | "error"; text: string }>
  >({});

  const currentDisputes = useMemo(() => disputes.map((d) =>
    d.status === "resolved" ? d : { ...d, ...(d.status === "open" ? savedReviews[d.id] : undefined), ...savedResolutions[d.id] }
  ), [disputes, savedReviews, savedResolutions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return currentDisputes.filter((d) => {
      if (filter !== "all" && d.status !== filter) return false;
      if (!q) return true;
      return (
        d.id.toLowerCase() === q ||
        d.disputeCode.toLowerCase().includes(q) ||
        d.orderCode.toLowerCase().includes(q) ||
        d.buyerName.toLowerCase().includes(q) ||
        d.sellerName.toLowerCase().includes(q)
      );
    });
  }, [currentDisputes, filter, query]);

  const targetLower = (initialDispute ?? "").trim().toLowerCase();
  useEffect(() => {
    if (!initialDispute) return;
    document
      .querySelector<HTMLElement>('[data-dispute-target="true"]')
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [initialDispute]);

  async function handleUnderReview(d: AdminDisputeItemView) {
    if (busyId || d.status !== "open") return;
    setBusyId(`rev:${d.id}`);
    try {
      const res = await adminMarkDisputeUnderReviewAction({
        disputeId: d.id,
        adminNotes: notesById[d.id] ?? d.adminNotes ?? undefined,
      });
      const review = res.review;
      if (review) setSavedReviews((current) => ({ ...current, [d.id]: review }));
      setFeedbackById((prev) => ({
        ...prev,
        [d.id]: { type: res.ok ? "success" : "error", text: res.message },
      }));
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolve(d: AdminDisputeItemView) {
    if (busyId || d.status !== "under_review") return;
    const resolutionType = resTypeById[d.id] ?? "release_to_seller";
    const resolutionExplanation = explanationsById[d.id] ?? "";
    const refundAmountSen = resolutionType === "partial_refund" ? parsePartialRefund(partialRmById[d.id] ?? "", d.subtotalSen) : null;
    const needsCompletion = resolutionType !== "full_refund" && !d.completedAt;
    if (needsCompletion && !completionById[d.id]) return;
    if (!isValidResolutionExplanation(resolutionExplanation) || (resolutionType === "partial_refund" && refundAmountSen === null)) return;

    setBusyId(`res:${d.id}`);
    try {
      const res = await adminResolveDisputeAction({
        disputeId: d.id,
        resolutionType,
        resolutionExplanation,
        refundAmountSen,
        authorizeCompletion: needsCompletion && completionById[d.id],
        fulfilmentVerified: needsCompletion && fulfilmentById[d.id],
        adminNotes: notesById[d.id] ?? d.adminNotes ?? undefined,
      });
      const resolution = res.resolution;
      if (resolution) setSavedResolutions((current) => ({ ...current, [d.id]: resolution }));
      setFeedbackById((prev) => ({
        ...prev,
        [d.id]: { type: res.ok ? "success" : "error", text: res.message },
      }));
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E6E3EE] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            const count =
              f.key === "all"
                ? currentDisputes.length
                : currentDisputes.filter((d) => d.status === f.key).length;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "bg-[#4E2A84] text-white"
                    : "border border-[#E6E3EE] bg-[#FAF9FC] text-[#4A4656] hover:border-[#4E2A84]"
                }`}
              >
                <span>{f.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-extrabold ${
                    active ? "bg-white/20 text-white" : "bg-white text-[#6B6779]"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B869B]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search DSP ref, order, buyer, seller..."
            aria-label="Search disputes"
            className="w-full rounded-xl border border-[#E6E3EE] bg-[#FAF9FC] py-2 pl-9 pr-3 text-xs text-[#14121A] focus:border-[#4E2A84] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#E6E3EE] bg-white px-6 py-10 text-center text-xs text-[#6B6779]">
          <ShieldAlert className="mx-auto mb-2 h-6 w-6 text-[#4E2A84]" />
          No disputes match this filter.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((d) => {
            const isResolved = d.status === "resolved";
            const isUnderReview = d.status === "under_review";
            const notes = notesById[d.id] ?? d.adminNotes ?? "";
            const resType = resTypeById[d.id] ?? "release_to_seller";
            const explanation = explanationsById[d.id] ?? "";
            const partialRefund = parsePartialRefund(partialRmById[d.id] ?? "", d.subtotalSen);
            const needsCompletion = resType !== "full_refund" && !d.completedAt;
            const canResolve = isValidResolutionExplanation(explanation)
              && (resType !== "partial_refund" || partialRefund !== null)
              && (!needsCompletion || completionById[d.id]);
            const fb = feedbackById[d.id];

            const isTargeted =
              Boolean(targetLower) &&
              (d.id.toLowerCase() === targetLower || d.disputeCode.toLowerCase() === targetLower);

            return (
              <section
                key={d.id}
                id={`dispute-${d.id}`}
                data-dispute-target={isTargeted ? "true" : undefined}
                className={`scroll-mt-24 overflow-hidden rounded-2xl border bg-white ${
                  isTargeted ? "border-[#4E2A84] ring-2 ring-[#4E2A84]/25" : "border-[#E6E3EE]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEAF3] px-5 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-[#14121A]">
                      {d.disputeCode}
                    </span>
                    <span className="text-[#C7C3D4]">&middot;</span>
                    <span className="font-bold text-[#4E2A84]">
                      #{d.orderCode}
                    </span>
                      <span className="inline-flex items-center rounded-full bg-[#F3ECFC] px-2 py-0.5 text-[10.5px] font-bold text-[#4E2A84]">
                        {d.orderType}
                      </span>
                    <span className="capitalize">{d.previousOrderStatus?.replaceAll("_", " ") ?? "Unknown"} → {d.orderStatus === "completed" && d.completionMethod === "admin_resolve" ? "Completed by Admin Resolution" : d.orderStatus.replaceAll("_", " ")}</span>
                    <span className="text-[#C7C3D4]">&middot;</span>
                    <span className="inline-flex items-center gap-1 text-[#4A4656]">
                      <User className="h-3.5 w-3.5 text-[#4E2A84]" />
                      <span>Buyer: {d.buyerName} ({d.reporterRole === "buyer" ? "reporter" : "reported party"})</span>
                    </span>
                    <span className="text-[#C7C3D4]">&middot;</span>
                    <span className="inline-flex items-center gap-1 text-[#4A4656]">
                      <Store className="h-3.5 w-3.5 text-[#008285]" />
                      <span>Seller: {d.sellerName} ({d.reporterRole === "seller" ? "reporter" : "reported party"})</span>
                    </span>
                  </div>
                  <span className="font-bold text-[#14121A]">
                    Subtotal {formatCurrencySen(d.subtotalSen)} &middot;{" "}
                    {formatShortDate(d.createdAt)}
                  </span>
                </div>

                <DisputeDetailCard dispute={d} isService={d.isServiceOrder} settledAt={d.disputeSettledAt} />
                <ServiceOrderDetailsBlock
                  orderId={d.orderId}
                  items={d.items}
                  compact
                />

                {/* Internal Admin Notes & Resolution Controls */}
                <div className="space-y-3 border-t border-[#ECEAF3] bg-[#FAF9FC] px-5 py-4 text-xs">
                  <div>
                    <label
                      htmlFor={`admin-notes-${d.id}`}
                      className="block text-[11px] font-extrabold uppercase tracking-wide text-[#4E2A84]"
                    >
                      Internal Admin Notes (optional, admins only)
                    </label>
                    <textarea
                      id={`admin-notes-${d.id}`}
                      rows={2}
                      disabled={isResolved}
                      value={notes}
                      onChange={(e) =>
                        setNotesById((prev) => ({
                          ...prev,
                          [d.id]: e.target.value,
                        }))
                      }
                      placeholder="Internal review notes..."
                      className="mt-1 w-full rounded-xl border border-[#E6E3EE] bg-white px-3 py-2 text-xs text-[#14121A] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F3F2F7]"
                    />
                  </div>

                  {d.status === "open" && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[#4A4656]">Start the review to record a resolution.</p>
                      <button type="button" disabled={busyId !== null} onClick={() => handleUnderReview(d)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#4E2A84] bg-white px-3.5 py-2 font-bold text-[#4E2A84] hover:bg-[#F3EEFA] disabled:opacity-50">
                        {busyId === `rev:${d.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                        Mark Under Review
                      </button>
                    </div>
                  )}

                  {isUnderReview && <div>
                    <label htmlFor={`resolution-explanation-${d.id}`} className="block font-bold text-[#14121A]">Resolution Explanation (required)</label>
                    <textarea id={`resolution-explanation-${d.id}`} rows={4} required value={explanation}
                      disabled={busyId !== null} aria-describedby={`resolution-explanation-help-${d.id}`}
                      placeholder="Explain your decision based on the complaint, seller response and supporting evidence..."
                      onChange={(event) => setExplanationsById((current) => ({ ...current, [d.id]: event.target.value }))}
                      className="mt-1 w-full rounded-xl border border-[#E6E3EE] bg-white px-3 py-2 text-xs text-[#14121A] focus:border-[#4E2A84] focus:outline-none" />
                    <p id={`resolution-explanation-help-${d.id}`} className="mt-1 flex flex-wrap justify-between gap-1 text-[#6B6779]">
                      <span>This explanation will be visible to both buyer and seller.</span>
                      <span>{getResolutionExplanationLength(explanation).toLocaleString("en-MY")} characters (20–2,000)</span>
                    </p>
                  </div>}

                  {isUnderReview ? (
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <label
                            htmlFor={`res-type-${d.id}`}
                            className="block text-[11px] font-bold text-[#14121A]"
                          >
                            Resolution Decision
                          </label>
                          <select
                            id={`res-type-${d.id}`}
                            value={resType}
                            onChange={(e) =>
                              setResTypeById((prev) => ({
                                ...prev,
                                [d.id]: e.target.value as DisputeResolutionType,
                              }))
                            }
                            className="mt-1 rounded-xl border border-[#E6E3EE] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
                          >
                            <option value="release_to_seller">
                              Release to Seller
                            </option>
                            <option value="full_refund">
                              Full Refund ({formatCurrencySen(d.subtotalSen)})
                            </option>
                            <option value="partial_refund">Partial Refund</option>
                          </select>
                        </div>

                        {resType === "partial_refund" ? (
                          <div>
                            <label
                              htmlFor={`partial-rm-${d.id}`}
                              className="block text-[11px] font-bold text-[#14121A]"
                            >
                              Refund (RM)
                            </label>
                            <input
                              id={`partial-rm-${d.id}`}
                              type="number"
                              step="0.01"
                              min="0.01"
                              max={((d.subtotalSen - 1) / 100).toFixed(2)}
                              value={partialRmById[d.id] ?? ""}
                              onChange={(e) =>
                                setPartialRmById((prev) => ({
                                  ...prev,
                                  [d.id]: e.target.value,
                                }))
                              }
                              placeholder="e.g. 5.00"
                              className="mt-1 w-28 rounded-xl border border-[#E6E3EE] bg-white px-3 py-2 text-xs font-semibold text-[#14121A]"
                            />
                          </div>
                        ) : null}
                      </div>

                      {(() => {
                        const previewGross =
                          resType === "full_refund"
                            ? d.subtotalSen
                            : resType === "partial_refund"
                              ? partialRefund
                              : null;
                        if (!previewGross || previewGross <= 0) return null;
                        const origComm =
                          typeof d.commissionSen === "number"
                            ? d.commissionSen
                            : Math.round(d.subtotalSen * 0.02);
                        const bd = calculateRefundBreakdown({
                          subtotalSen: d.subtotalSen,
                          discountSen: d.discountSen ?? 0,
                          originalCommissionSen: origComm,
                          refundAmountSen: previewGross,
                        });
                        return (
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-3 text-[11px] tabular-nums sm:grid-cols-3">
                            <div>
                              <dt className="text-[#4A4656]">Gross Refund</dt>
                              <dd className="font-bold text-[#14121A]">{formatCurrencySen(bd.refundAmountSen)}</dd>
                            </div>
                            <div>
                              <dt className="text-[#4A4656]">Buyer Cash Refund</dt>
                              <dd className="font-bold text-[#027A48]">{formatCurrencySen(bd.buyerRefundSen)}</dd>
                            </div>
                            <div>
                              <dt className="text-[#4A4656]">Subsidy Recovery</dt>
                              <dd className="font-bold text-[#4E2A84]">{formatCurrencySen(bd.subsidyRecoverySen)}</dd>
                            </div>
                            <div>
                              <dt className="text-[#4A4656]">Commission Reversal</dt>
                              <dd className="font-semibold text-[#14121A]">{formatCurrencySen(bd.commissionReversalSen)}</dd>
                            </div>
                            <div>
                              <dt className="text-[#4A4656]">Seller Deduction</dt>
                              <dd className="font-semibold text-[#B42318]">{formatCurrencySen(bd.sellerDeductionSen)}</dd>
                            </div>
                            {bd.buyerRefundSen === 0 && bd.subsidyRecoverySen > 0 ? (
                              <div className="col-span-full text-[11px] font-semibold text-[#4E2A84]">
                                Zero buyer cash refund — settles via internal subsidy recovery without external payment payout.
                              </div>
                            ) : null}
                          </dl>
                        );
                      })()}

                      {needsCompletion && <fieldset className="space-y-2 text-xs">
                        <label className="flex items-start gap-2">
                          <input type="checkbox" checked={completionById[d.id] ?? false}
                            onChange={(event) => setCompletionById((prev) => ({ ...prev, [d.id]: event.target.checked }))} />
                          I authorize final settlement and administrative completion.
                        </label>
                        <label className="flex items-start gap-2">
                          <input type="checkbox" checked={fulfilmentById[d.id] ?? false}
                            onChange={(event) => setFulfilmentById((prev) => ({ ...prev, [d.id]: event.target.checked }))} />
                          I independently verified actual collection or delivery and recorded the evidence in my explanation.
                        </label>
                      </fieldset>}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId !== null || !canResolve}
                          onClick={() => handleResolve(d)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#008285] px-4 py-2 text-xs font-bold text-white hover:bg-[#006B6E] disabled:opacity-50"
                        >
                          {busyId === `res:${d.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          <span>Record Resolution</span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {isUnderReview ? (
                    <p className="text-[11px] font-semibold text-[#4A4656]">
                      {resType === "release_to_seller"
                        ? "Eligible earnings become available for withdrawal when you record the decision."
                        : `${resType === "full_refund" ? `Full refund of ${formatCurrencySen(d.subtotalSen)}.` : partialRefund === null ? "Enter the partial refund amount." : `Partial refund of ${formatCurrencySen(partialRefund)}.`} Earnings stay frozen until verified refund success.`}
                    </p>
                  ) : null}

                  {fb ? (
                    <p
                      role={fb.type === "success" ? "status" : "alert"}
                      className={`flex items-center gap-1.5 font-semibold ${
                        fb.type === "success"
                          ? "text-[#006A6D]"
                          : "text-[#B42318]"
                      }`}
                    >
                      {fb.type === "success" ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5" />
                      )}
                      <span>{fb.text}</span>
                    </p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
