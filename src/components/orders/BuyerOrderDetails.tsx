"use client";

import { Fragment, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Landmark,
  Loader2,
  MapPin,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  X,
} from "lucide-react";
import {
  editVerifiedReviewAction,
  submitVerifiedReviewAction,
} from "@/app/marketplace-actions";
import { confirmOrderReceiptAction } from "@/app/orders/actions";
import { DisputeDetailCard } from "@/components/disputes/DisputeDetailCard";
import { OrderDisputeReport } from "@/components/disputes/OrderDisputeReport";
import { OrderDisputeResponse } from "@/components/disputes/OrderDisputeResponse";
import { CompletionPin } from "@/components/orders/CompletionPin";
import {
  OrderContact,
  PaymentControls,
} from "@/components/orders/OrderControls";
import {
  OrderAmounts,
  OrderDetailsLayout,
  OrderItems,
  OrderSection,
  orderButton,
} from "@/components/orders/OrderDisplay";
import { ServiceOrderDetailsBlock } from "@/components/orders/ServiceOrderDetailsBlock";
import {
  useOrderClock,
  useOrderRefresh,
} from "@/components/orders/useOrderClock";
import {
  ReviewDialog,
  type ReviewDialogItemOption,
} from "@/components/reviews/ReviewDialog";
import { ReviewGallery } from "@/components/reviews/ReviewGallery";
import { evaluateBuyerDisputeEligibility } from "@/lib/disputes/validation";
import { formatCurrencySen } from "@/lib/format";
import { REVIEW_STAR_COLOR } from "@/lib/reviews/validation";
import {
  getProtectionExpiresAt,
  formatMytDateTime,
} from "@/lib/financials/policy";
import { formatSenToRm } from "@/lib/format";
import type {
  BuyerOrderReviewView,
  BuyerOrderView,
} from "@/lib/orders/data";
import {
  getUnreviewedItems,
  isBuyerOrderBlocked,
} from "@/lib/orders/buyer-eligibility";
import {
  getOrderPresentation,
  getOrderTimelineSteps,
  getPreorderCollectionStart,
  isUnpaidOrderCancellable,
  LATE_PAYMENT_GUIDANCE,
  shouldShowSafeCollectionReminder,
} from "@/lib/orders/lifecycle";

function formatStepTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-MY", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(d);
}

function getInitials(name: string): string {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "BU"
  );
}

const STEP_ICONS = [ShoppingBag, CreditCard, PackageCheck, CheckCircle2] as const;

// UI: ORDER COLLECTION REMINDER & PICKUP PIN CARD — Buyer order details (/orders/[orderId])
export function BuyerOrderDetails({
  order,
  back,
  mode,
  serverNow,
  startReview,
}: {
  order: BuyerOrderView;
  back: string;
  mode: "unified" | "legacy" | "unavailable";
  serverNow: number;
  startReview: boolean;
  timeline?: ReactNode;
}) {
  const router = useRouter();
  const now = useOrderClock(serverNow);
  useOrderRefresh(
    ["paid", "handed_over", "pending_payment", "disputed"].includes(
      order.status
    )
  );
  const unreviewed = getUnreviewedItems(order);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmingOrder, setConfirmingOrder] =
    useState<BuyerOrderView | null>(null);
  const [reviewingOrder, setReviewingOrder] = useState<BuyerOrderView | null>(
    () => (startReview && unreviewed.length > 0 ? order : null)
  );
  const [editingReview, setEditingReview] =
    useState<BuyerOrderReviewView | null>(null);
  const [reviewFormError, setReviewFormError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(true);
  const [feedbackByKey, setFeedbackByKey] = useState<
    Record<string, { type: "info" | "error"; text: string }>
  >({});

  const effectiveStatus = cancelled ? "cancelled" : order.status;
  const key = `ord:${order.id}`;
  const feedback = feedbackByKey[key];
  const blocked = isBuyerOrderBlocked(order);
  const paymentStatus =
    order.checkout?.paymentStatus ?? order.latestPayment?.status ?? null;
  const reviewing = paymentStatus === "late_payment_review";
  const presentation = getOrderPresentation(
    {
      status: effectiveStatus,
      paymentStatus: reviewing ? "late_payment_review" : null,
      paymentDeadline: order.paymentDeadline,
      hasFinancialIssue: blocked,
      refundStatus: order.refund?.status,
      isService: order.isServiceOrder,
      completionMethod: order.completionMethod,
    },
    now
  );
  const canCancel = isUnpaidOrderCancellable(
    {
      status: effectiveStatus,
      paymentStatus: reviewing
        ? "late_payment_review"
        : order.paymentVerified
          ? "paid"
          : null,
      paymentDeadline: order.paymentDeadline,
      paidAt: order.paidAt,
      hasFinancialIssue: blocked,
      refundStatus: order.refund?.status,
    },
    now
  );
  const fulfilmentAvailable = !reviewing && order.paymentVerified;
  const canReveal = fulfilmentAvailable && order.status === "paid" && !blocked;
  const canConfirm =
    fulfilmentAvailable && order.status === "handed_over" && !blocked;
  const canReport =
    fulfilmentAvailable &&
    !blocked &&
    evaluateBuyerDisputeEligibility({
      status: order.status,
      paidAt: order.paidAt,
      completedAt: order.completedAt,
      protectionExpiresAt: order.protectionExpiresAt,
      disputeSettledAt: order.disputeSettledAt,
      hasActiveDispute: blocked,
      nowMs: now,
    }).eligible;
  const deadline = getProtectionExpiresAt(
    order.completedAt,
    order.protectionExpiresAt,
    order.disputeSettledAt
  );
  const protectionMs = deadline
    ? Math.max(0, Date.parse(deadline) - now)
    : null;
  const protectionHours =
    protectionMs === null ? 0 : Math.ceil(protectionMs / (60 * 60 * 1000));
  const transactionRef =
    order.checkout?.transactionRef ?? order.latestPayment?.transactionRef;
  const hasActiveDispute =
    order.dispute?.status === "open" ||
    order.dispute?.status === "under_review";

  const showLocation =
    fulfilmentAvailable &&
    (!order.isServiceOrder ||
      order.items.some(
        (item) =>
          item.serviceMode === "both" || item.serviceMode === "in_person"
      ));
  const pickupInstructionItems =
    fulfilmentAvailable && !order.isServiceOrder
      ? order.items.filter((item) => item.pickupNote || item.pickupWindowStart)
      : [];
  const showSafeCollectionReminder = shouldShowSafeCollectionReminder({
    isServiceOrder: order.isServiceOrder,
    items: order.items,
    status: effectiveStatus,
    paymentVerified: order.paymentVerified,
    reviewing,
    blocked,
    refundStatus: order.refund?.status,
    refundType: order.refund?.refundType,
  });

  const timelineSteps = getOrderTimelineSteps(
    { ...order, status: effectiveStatus },
    now,
    paymentStatus
  );

  function openNewReviewDialog(target: BuyerOrderView) {
    setReviewingOrder(target);
    setEditingReview(null);
    setReviewFormError(null);
  }

  function openEditReviewDialog(
    target: BuyerOrderView,
    review: BuyerOrderReviewView
  ) {
    setReviewingOrder(target);
    setEditingReview(review);
    setReviewFormError(null);
  }

  async function handleSubmitProductReview(payload: {
    listingId: string | null;
    rating: number;
    comment: string;
    isAnonymous: boolean;
    imagePaths: string[];
    videoPath: string | null;
  }) {
    if (!reviewingOrder) return;
    const targetOrder = reviewingOrder;
    setBusyKey(`rev:${targetOrder.id}`);
    setReviewFormError(null);
    try {
      const res = editingReview
        ? await editVerifiedReviewAction({
            reviewId: editingReview.id,
            rating: payload.rating,
            comment: payload.comment,
            isAnonymous: payload.isAnonymous,
            imagePaths: payload.imagePaths,
            videoPath: payload.videoPath,
          })
        : await submitVerifiedReviewAction({
            orderId: targetOrder.id,
            listingId:
              payload.listingId || targetOrder.items[0]?.listingId || null,
            rating: payload.rating,
            comment: payload.comment,
            isAnonymous: payload.isAnonymous,
            imagePaths: payload.imagePaths,
            videoPath: payload.videoPath,
          });
      if (!res.ok) {
        setReviewFormError(res.message);
        return;
      }
      setReviewingOrder(null);
      setEditingReview(null);
      setFeedbackByKey((prev) => ({
        ...prev,
        [`ord:${targetOrder.id}`]: { type: "info", text: res.message },
      }));
      router.refresh();
    } catch {
      setReviewFormError(
        "Network error while saving review. Please try again."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmReceipt(target: BuyerOrderView) {
    const k = `ord:${target.id}`;
    setBusyKey(`rcpt:${target.id}`);
    setFeedbackByKey((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });
    try {
      const res = await confirmOrderReceiptAction(target.id);
      setConfirmingOrder(null);
      setFeedbackByKey((prev) => ({
        ...prev,
        [k]: {
          type: res.ok ? "info" : "error",
          text: res.message,
        },
      }));
      if (res.ok) {
        router.refresh();
      }
    } catch {
      setConfirmingOrder(null);
      setFeedbackByKey((prev) => ({
        ...prev,
        [k]: {
          type: "error",
          text: "Network error while confirming receipt. Please try again.",
        },
      }));
    } finally {
      setBusyKey(null);
    }
  }

  const progressBar = (
    <nav
      aria-label="Order progress"
      className="rounded-2xl border border-[#E2E0EB] bg-white px-4 py-4 sm:px-6"
    >
      <ol className="grid grid-cols-2 gap-4 sm:flex sm:items-start sm:justify-between sm:gap-2">
        {timelineSteps.map((step, idx) => {
          const ts = formatStepTime(step.timestamp);
          const StepIcon = STEP_ICONS[idx] ?? CheckCircle2;
          const nextStep = timelineSteps[idx + 1];
          const connectorPassed = step.done && Boolean(nextStep?.done || nextStep?.active);

          return (
            <Fragment key={step.key}>
              <li
                aria-current={step.active ? "step" : undefined}
                className="flex items-start gap-2.5 sm:shrink-0 sm:flex-col sm:items-center sm:text-center"
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                    step.done
                      ? "bg-[#008285] text-white"
                      : step.active
                        ? "bg-[#4E2A84] text-white ring-4 ring-[#4E2A84]/15"
                        : "bg-[#ECE9F4] text-[#6B6779]"
                  }`}
                  aria-hidden="true"
                >
                  {step.done ? (
                    <Check className="h-4 w-4 stroke-[2.75]" />
                  ) : (
                    <StepIcon className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 sm:mt-1.5">
                  <p
                    className={`text-xs font-bold leading-tight sm:text-sm ${
                      step.done
                        ? "text-[#008285]"
                        : step.active
                          ? "text-[#14121A]"
                          : "text-[#6B6779]"
                    }`}
                  >
                    {step.label}
                  </p>
                  {ts ? (
                    <p className="mt-0.5 text-[11px] text-[#6B6779]">{ts}</p>
                  ) : null}
                </div>
              </li>

              {idx < timelineSteps.length - 1 ? (
                <li
                  aria-hidden="true"
                  className={`hidden h-[2.5px] flex-1 rounded-full sm:mt-[17px] sm:block ${
                    connectorPassed ? "bg-[#008285]" : "bg-[#D8D5E2]"
                  }`}
                />
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );

  return (
    <OrderDetailsLayout
      back={back}
      backLabel="Back to My Orders"
      code={order.orderCode}
      name={order.sellerName}
      sellerLogoUrl={order.sellerLogoUrl}
      date={order.createdAt}
      badge={presentation.badge}
      actions={
        fulfilmentAvailable ? (
          <OrderContact orderId={order.id} recipientId={order.sellerId} />
        ) : undefined
      }
      topSlot={progressBar}
      aside={
        <>
          {canReveal && mode !== "unavailable" ? (
            <CompletionPin
              key={order.id}
              orderId={order.id}
              mode={mode}
              collectionStart={getPreorderCollectionStart(order.items)}
              now={now}
            />
          ) : null}
          {canReveal && mode === "unavailable" ? (
            <OrderSection title="Order Completion PIN">
              <p className="text-sm text-[#4A4656]">
                Completion instructions are temporarily unavailable. Refresh to
                try again.
              </p>
            </OrderSection>
          ) : null}
          {canConfirm ? (
            <section className="min-w-0 overflow-hidden rounded-2xl border border-[#008285]/30 bg-white p-5 ring-1 ring-[#008285]/10">
              <h2 className="mb-2 text-base font-bold text-[#14121A]">
                Confirm Receipt
              </h2>
              <p className="mb-3 text-xs leading-relaxed text-[#4A4656] sm:text-sm">
                The seller verified your PIN{" "}
                {order.handedOverAt
                  ? `on ${formatMytDateTime(order.handedOverAt)}`
                  : "under the previous order flow"}
                . Confirm receipt to complete this order.
              </p>
              <button
                type="button"
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#008285] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#006B6E]"
                onClick={() => setConfirmingOrder(order)}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Confirm Receipt</span>
              </button>
            </section>
          ) : null}

          {/* Payment Summary Card */}
          <OrderSection title="Payment Summary">
            <OrderAmounts
              subtotal={order.subtotalSen}
              discount={order.discountSen}
              fpxFee={order.fpxFeeSen}
              total={Math.max(0, order.subtotalSen - order.discountSen + order.fpxFeeSen)}
            />

            <div className="mt-4 rounded-xl border border-[#E6E3EE] bg-[#F8F7FC] p-3.5 text-xs text-[#4A4656]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Landmark
                    className="h-4 w-4 shrink-0 text-[#4E2A84]"
                    aria-hidden="true"
                  />
                  <span className="font-bold text-[#14121A]">
                    ToyyibPay FPX (Sandbox)
                  </span>
                </div>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    order.paymentVerified
                      ? "bg-[#E8F6F6] text-[#008285]"
                      : "bg-[#F3F1F8] text-[#4A4656]"
                  }`}
                >
                  {order.paymentVerified ? "Verified" : presentation.badge.label}
                </span>
              </div>

              <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-[#6B6779]">
                {order.source === "offer" ? (
                  <p className="font-medium text-[#4E2A84]">
                    Includes the accepted offer price.
                  </p>
                ) : null}
                {transactionRef ? (
                  <p className="break-all">
                    Ref: <span className="font-mono text-[#4A4656]">{transactionRef}</span>
                  </p>
                ) : null}
                {order.checkout ? (
                  <p>
                    {order.checkout.combinedSubtotalSen > order.subtotalSen
                      ? "Shared checkout"
                      : "Checkout"}{" "}
                    <span className="font-mono font-semibold text-[#4A4656]">
                      #{order.checkout.checkoutCode}
                    </span>{" "}
                    totals {formatSenToRm(order.checkout.totalPaidSen)} (
                    {order.checkout.discountSen > 0
                      ? `includes -${formatSenToRm(order.checkout.discountSen)} coupon & `
                      : "includes "}
                    one {formatSenToRm(order.checkout.fpxFeeSen)} FPX fee).
                  </p>
                ) : null}
              </div>
            </div>

            {!order.paymentVerified &&
            !reviewing &&
            effectiveStatus !== "cancelled" &&
            ["pending_payment", "expired"].includes(presentation.status) ? (
              <div className="mt-4">
                <PaymentControls
                  checkoutId={order.checkoutSessionId ?? undefined}
                  orderId={order.checkoutSessionId ? undefined : order.id}
                  orderCode={order.checkout?.checkoutCode ?? order.orderCode}
                  deadline={order.paymentDeadline}
                  now={now}
                  canPay={effectiveStatus === "pending_payment"}
                  canCancel={canCancel}
                  isSharedCheckout={Boolean(
                    order.checkout &&
                      order.checkout.combinedSubtotalSen > order.subtotalSen
                  )}
                  underReview={false}
                  showStatus={Boolean(
                    !order.checkoutSessionId && order.latestPayment?.billCode
                  )}
                  onCancelled={(msg) => {
                    setCancelled(true);
                    setFeedbackByKey((prev) => ({
                      ...prev,
                      [key]: { type: "info", text: msg },
                    }));
                  }}
                />
              </div>
            ) : null}
          </OrderSection>

          {/* Buyer Protection Card */}
          {deadline || canReport || hasActiveDispute ? (
            <section className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white p-5">
              <div className="flex items-center gap-2">
                {hasActiveDispute ? (
                  <ShieldAlert
                    className="h-4 w-4 shrink-0 text-[#B42318]"
                    aria-hidden="true"
                  />
                ) : (
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      protectionMs && protectionMs > 0 && !order.disputeSettledAt
                        ? "text-[#008285]"
                        : "text-[#4E2A84]"
                    }`}
                    aria-hidden="true"
                  />
                )}
                <h2 className="text-base font-bold text-[#14121A]">
                  Buyer Protection
                </h2>
              </div>

              <div className="mt-2.5 text-xs leading-relaxed text-[#4A4656] sm:text-sm">
                {order.disputeSettledAt ? (
                  <>
                    <p className="font-bold text-[#14121A]">
                      Protection Ended by Admin Resolution
                    </p>
                    {deadline ? (
                      <p className="mt-0.5 text-xs text-[#6B6779]">
                        {formatMytDateTime(deadline)}
                      </p>
                    ) : null}
                  </>
                ) : hasActiveDispute ? (
                  <>
                    <p className="font-bold text-[#B42318]">
                      Protection Paused — Dispute Active
                    </p>
                    <p className="mt-0.5 text-xs text-[#6B6779]">
                      Seller payout is held while Buy-U Admin reviews this
                      dispute.
                    </p>
                  </>
                ) : deadline && protectionMs && protectionMs > 0 ? (
                  <>
                    <p className="font-bold text-[#008285]">
                      Protection Active &middot; {protectionHours}{" "}
                      {protectionHours === 1 ? "hour" : "hours"} remaining
                    </p>
                    <p className="mt-0.5 text-xs text-[#6B6779]">
                      Until {formatMytDateTime(deadline)}
                    </p>
                  </>
                ) : deadline ? (
                  <>
                    <p className="font-bold text-[#4A4656]">Protection Ended</p>
                    <p className="mt-0.5 text-xs text-[#6B6779]">
                      {formatMytDateTime(deadline)}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-bold text-[#14121A]">
                      72-Hour Buyer Protection
                    </p>
                    <p className="mt-0.5 text-xs text-[#6B6779]">
                      Your payment is protected during campus handover and for
                      72 hours after completion.
                    </p>
                  </>
                )}
              </div>

              {canReport || hasActiveDispute ? (
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <OrderDisputeReport
                    order={order}
                    role="buyer"
                    now={now}
                    eligible={canReport}
                  />
                  {hasActiveDispute ? (
                    <a href="#dispute" className={orderButton}>
                      View Dispute
                    </a>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      }
    >
      {/* Feedback & Late-Payment Banners */}
      {feedback ? (
        <p
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm font-semibold ${
            feedback.type === "error"
              ? "border-[#F5C2C0] bg-[#FEF2F2] text-[#B42318]"
              : "border-[#B8E6E6] bg-[#EFFBFB] text-[#008285]"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </p>
      ) : null}

      {reviewing ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950"
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>{LATE_PAYMENT_GUIDANCE}</span>
        </p>
      ) : null}

      {/* Merged Purchased Items + Campus Collection / Service Details Card */}
      <section className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5DFF2] bg-[#F4F0FA] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {order.sellerLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={order.sellerLogoUrl}
                alt={order.sellerName}
                className="h-8 w-8 shrink-0 rounded-full border border-white bg-white object-cover shadow-xs"
              />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E5DFF2] bg-white text-[11px] font-extrabold text-[#4E2A84]">
                {getInitials(order.sellerName)}
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#14121A]">
                {order.isServiceOrder ? "Purchased Service" : "Purchased Items"}
              </h2>
              <p className="truncate text-xs font-medium text-[#4A4656]">
                {order.sellerName}
              </p>
            </div>
          </div>

          {showLocation ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5DFF2] bg-white px-3 py-1 text-xs font-semibold text-[#4E2A84]">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{order.collectionAreaName}</span>
            </span>
          ) : null}
        </header>

        <div className="px-5">
          <OrderItems
            items={order.items}
            itemAction={(item) => (
              <OrderContact
                orderId={order.id}
                orderItemId={item.id}
                recipientId={order.sellerId}
              />
            )}
          />
        </div>

        {/* Service Details (when service order & paid) */}
        {fulfilmentAvailable && order.isServiceOrder ? (
          <div className="border-t border-[#ECEAF3] bg-[#FAF9FD] px-5 py-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#6B6779]">
              Service Details
            </h3>
            <ServiceOrderDetailsBlock
              orderId={order.id}
              items={order.items}
              compact
            />
          </div>
        ) : null}

        {/* Extra Pickup Instructions / Windows (when present on product/food orders) */}
        {pickupInstructionItems.length > 0 ? (
          <div className="space-y-2 border-t border-[#ECEAF3] bg-[#FAF9FD] px-5 py-3.5 text-xs text-[#4A4656]">
            <p className="font-bold uppercase tracking-wider text-[#6B6779]">
              Campus Pickup Instructions
            </p>
            {pickupInstructionItems.map((item) => (
              <div key={item.id} className="space-y-0.5">
                <p className="font-bold text-[#14121A]">{item.title}</p>
                {item.pickupWindowStart ? (
                  <p>Collection from {formatMytDateTime(item.pickupWindowStart)}</p>
                ) : null}
                {item.pickupNote ? (
                  <p className="whitespace-pre-wrap break-words">
                    {item.pickupNote}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {showSafeCollectionReminder ? (
        <section
          role="note"
          aria-label="Safe collection reminder"
          className="min-w-0 rounded-2xl bg-[#F0EDF7] p-4 sm:p-5"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4 shrink-0 text-[#4E2A84]"
              aria-hidden="true"
            />
            <h2 className="text-sm font-bold text-[#4E2A84] sm:text-[15px]">
              Before confirming collection
            </h2>
          </div>

          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#2E2A38] sm:text-[13px]">
            <li className="flex items-start gap-2">
              <Check
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>Meet your seller at a safe campus location.</span>
            </li>
            <li className="flex items-start gap-2">
              <Check
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>Inspect the item and ensure it matches the listing.</span>
            </li>
            <li className="flex items-start gap-2">
              <Check
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>
                Only share your pickup PIN after receiving and checking your
                item.
              </span>
            </li>
          </ul>

          <div className="my-3 border-t border-[#DCD6EC]" />

          <p className="text-xs leading-relaxed text-[#4A4656]">
            If there is a problem with your purchase, use the available dispute
            or support options.
          </p>
        </section>
      ) : null}

      {/* Refund & Dispute Section (Clean Card + Deduplicated Refund Summary) */}
      {order.dispute || order.refund ? (
        <section
          id="dispute"
          className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white"
        >
          <button
            type="button"
            aria-expanded={disputeOpen}
            onClick={() => setDisputeOpen((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-[#FAF9FD]"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert
                className="h-4 w-4 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <h2 className="text-base font-bold text-[#14121A]">
                Refund &amp; Dispute
              </h2>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[#6B6779] transition-transform duration-200 ${
                disputeOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {disputeOpen ? (
            <div className="border-t border-[#ECEAF3]">
              {order.dispute ? (
                <DisputeDetailCard
                  dispute={order.dispute}
                  isService={order.isServiceOrder}
                  settledAt={order.disputeSettledAt}
                />
              ) : null}

              {order.dispute?.reporterRole === "seller" &&
              order.dispute.status !== "resolved" ? (
                <OrderDisputeResponse
                  key={order.dispute.id}
                  dispute={order.dispute}
                />
              ) : null}

              {/* Deduplicated Refund Summary: concise footnote when DisputeDetailCard already displays refund details; full block for non-dispute refunds */}
              {order.refund ? (
                order.dispute ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEAF3] bg-[#FAF9FD] px-5 py-3 text-xs text-[#4A4656]">
                    <span className="font-semibold text-[#14121A]">
                      {order.refund.refundType === "partial_refund"
                        ? "Partial refund"
                        : "Refund"}{" "}
                      &middot;{" "}
                      <span className="font-mono">{order.refund.refundCode}</span>{" "}
                      &middot;{" "}
                      {order.refund.subsidyRecoverySen > 0 ? (
                        <>
                          Buyer cash {formatCurrencySen(order.refund.buyerRefundSen)}{" "}
                          <span className="font-medium text-[#008386]">
                            (Gross {formatCurrencySen(order.refund.refundAmountSen)} · Coupon subsidy recovered {formatCurrencySen(order.refund.subsidyRecoverySen)})
                          </span>
                        </>
                      ) : (
                        formatCurrencySen(order.refund.refundAmountSen)
                      )}
                    </span>
                    <span className="text-[#6B6779]">
                      Checkout FPX fee is excluded.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 px-5 py-4 text-sm text-[#4A4656]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-[#14121A]">
                        {order.refund.refundType === "partial_refund"
                          ? "Partial refund"
                          : "Refund"}{" "}
                        &middot;{" "}
                        <span className="font-mono">
                          {order.refund.refundCode}
                        </span>
                      </p>
                      <span className="font-extrabold text-[#4E2A84]">
                        {formatCurrencySen(order.refund.buyerRefundSen)}
                      </span>
                    </div>
                    {order.refund.subsidyRecoverySen > 0 ? (
                      <p className="text-xs text-[#008386]">
                        Gross refund {formatCurrencySen(order.refund.refundAmountSen)} · Buyer cash refund{" "}
                        {formatCurrencySen(order.refund.buyerRefundSen)} · Coupon subsidy recovered{" "}
                        {formatCurrencySen(order.refund.subsidyRecoverySen)}
                      </p>
                    ) : null}
                    <p className="text-xs font-semibold capitalize text-[#008285]">
                      {order.refund.status.replaceAll("_", " ")}
                    </p>
                    <p className="text-xs text-[#6B6779]">
                      The checkout FPX fee is excluded.
                    </p>
                    {order.refund.refundRef ? (
                      <p className="text-xs text-[#6B6779]">
                        Simulated refund reference{" "}
                        <span className="font-mono text-[#4A4656]">
                          {order.refund.refundRef}
                        </span>
                      </p>
                    ) : null}
                  </div>
                )
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Verified Purchase Reviews */}
      {unreviewed.length > 0 || order.reviews.length > 0 ? (
        <section
          id="reviews"
          className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Star
                className="h-4 w-4 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <h2 className="text-base font-bold text-[#14121A]">
                Verified Purchase Reviews
              </h2>
            </div>
            {unreviewed.length > 0 ? (
              <button
                type="button"
                className={orderButton}
                onClick={() => openNewReviewDialog(order)}
              >
                <Star className="size-4" aria-hidden="true" />
                <span>Write Review</span>
              </button>
            ) : null}
          </div>

          {order.reviews.length > 0 ? (
            <div className="mt-4 divide-y divide-[#ECEAF3]">
              {order.reviews.map((review) => {
                const matchedItem = order.items.find(
                  (item) => item.listingId === review.listingId
                );
                return (
                  <div
                    key={review.id}
                    className="space-y-2.5 py-3.5 text-sm first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="inline-flex items-center gap-0.5"
                          aria-label={`${review.rating} out of 5 stars`}
                        >
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className="h-3.5 w-3.5"
                              style={
                                star <= review.rating
                                  ? {
                                      color: REVIEW_STAR_COLOR,
                                      fill: REVIEW_STAR_COLOR,
                                    }
                                  : { color: "#D5D0E0" }
                              }
                              aria-hidden="true"
                            />
                          ))}
                        </span>
                        {matchedItem?.title ? (
                          <span className="font-bold text-[#14121A]">
                            {matchedItem.title}
                          </span>
                        ) : null}
                        {review.isAnonymous ? (
                          <span className="rounded-full bg-[#F4F0FA] px-2 py-0.5 text-[10px] font-bold text-[#4E2A84]">
                            Posted anonymously
                          </span>
                        ) : null}
                        {review.editedAt ? (
                          <span className="rounded-full bg-[#F3F1F8] px-2 py-0.5 text-[10px] font-semibold text-[#4A4656]">
                            Edited
                          </span>
                        ) : null}
                      </div>
                      {!review.hidden ? (
                        <button
                          type="button"
                          className={orderButton}
                          onClick={() => openEditReviewDialog(order, review)}
                        >
                          Edit Review
                        </button>
                      ) : null}
                    </div>
                    <p className="whitespace-pre-wrap break-words text-[#14121A]">
                      {review.comment}
                    </p>
                    {review.media.length > 0 ? (
                      <ReviewGallery media={review.media} compact />
                    ) : null}
                    {review.sellerResponse ? (
                      <div className="rounded-xl border border-[#E5DFF2] bg-[#FAF9FD] px-3.5 py-2.5 text-xs text-[#4A4656]">
                        <p className="font-bold text-[#4E2A84]">Seller Reply</p>
                        <p className="mt-0.5 whitespace-pre-wrap break-words">
                          {review.sellerResponse}
                        </p>
                      </div>
                    ) : null}
                    {review.hidden ? (
                      <p className="text-xs font-medium text-[#6B6779]">
                        Hidden by moderation
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Buyer Receipt Confirmation Dialog */}
      {confirmingOrder ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-receipt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2E0EB] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2
                id="confirm-receipt-title"
                className="text-base font-bold text-[#14121A]"
              >
                Confirm Order Receipt
              </h2>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setConfirmingOrder(null)}
                className="rounded-lg p-1 text-[#6B6779] hover:bg-[#FAF9FC] hover:text-[#14121A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-[#4A4656]">
              Confirm that you have received order{" "}
              <strong className="text-[#14121A]">
                #{confirmingOrder.orderCode}
              </strong>{" "}
              from{" "}
              <strong className="text-[#14121A]">
                {confirmingOrder.sellerName}
              </strong>{" "}
              in good condition.
            </p>
            <p className="mt-2 rounded-xl bg-[#FAF9FC] p-3 text-xs text-[#6B6779]">
              Once confirmed, this order is marked Completed and the
              seller&apos;s earnings remain held during buyer protection.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmingOrder(null)}
                className="rounded-xl border border-[#E2E0EB] bg-white px-4 py-2 text-xs font-bold text-[#14121A] hover:bg-[#FAF9FC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === `rcpt:${confirmingOrder.id}`}
                onClick={() => handleConfirmReceipt(confirmingOrder)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#008285] px-4 py-2 text-xs font-bold text-white hover:bg-[#006B6E] disabled:opacity-50"
              >
                {busyKey === `rcpt:${confirmingOrder.id}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>Yes, Confirm Receipt</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Verified Purchase Review Modal / Sheet */}
      {reviewingOrder ? (
        <ReviewDialog
          key={
            editingReview
              ? `edit-${editingReview.id}`
              : `new-${reviewingOrder.id}`
          }
          open
          orderCode={reviewingOrder.orderCode}
          items={(editingReview
            ? reviewingOrder.items.filter(
                (it) => it.listingId === editingReview.listingId
              )
            : getUnreviewedItems(reviewingOrder)
          ).map<ReviewDialogItemOption>((it) => ({
            id: it.id,
            listingId: it.listingId,
            title: it.title,
            variantLabel: it.variantLabel,
            imageUrl: it.imageUrl,
            isService: it.isService,
          }))}
          initialReview={
            editingReview
              ? {
                  id: editingReview.id,
                  listingId: editingReview.listingId,
                  rating: editingReview.rating,
                  comment: editingReview.comment,
                  isAnonymous: editingReview.isAnonymous,
                  imagePaths: editingReview.imagePaths,
                  videoPath: editingReview.videoPath,
                }
              : null
          }
          submitting={busyKey === `rev:${reviewingOrder.id}`}
          errorMessage={reviewFormError}
          onClose={() => {
            setReviewingOrder(null);
            setEditingReview(null);
          }}
          onSubmit={handleSubmitProductReview}
        />
      ) : null}
    </OrderDetailsLayout>
  );
}
