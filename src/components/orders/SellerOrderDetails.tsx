"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  Package,
  Shield,
  ShieldAlert,
  Star,
  Wallet,
} from "lucide-react";
import { DisputeDetailCard } from "@/components/disputes/DisputeDetailCard";
import { OrderDisputeReport } from "@/components/disputes/OrderDisputeReport";
import { OrderContact } from "@/components/orders/OrderControls";
import { SellerCompleteOrder } from "@/components/orders/SellerCompleteOrder";
import { ServiceOrderDetailsBlock } from "@/components/orders/ServiceOrderDetailsBlock";
import {
  useOrderClock,
  useOrderRefresh,
} from "@/components/orders/useOrderClock";
import { ReviewGallery } from "@/components/reviews/ReviewGallery";
import { ListingImage } from "@/components/shared/ListingImage";
import {
  evaluateBuyerDisputeEligibility,
  getSellerDisputeEarningsDisplay,
} from "@/lib/disputes/validation";
import {
  formatMytDateTime,
  getProtectionExpiresAt,
} from "@/lib/financials/policy";
import { formatFoodDate } from "@/lib/food";
import { formatCurrencySen, formatSenToRm } from "@/lib/format";
import {
  getOrderPresentation,
  getPreorderCollectionStart,
  isBeforePreorderCollectionStart,
} from "@/lib/orders/lifecycle";
import type { SellerOrderView } from "@/lib/orders/seller-data";

function formatShortMyt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleString("en-MY", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function getHeaderStatusPillClass(tab: string, label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes("refunded")) {
    return "border-[#E2E0EB] bg-[#F0EEF3] text-[#4A4656]";
  }
  if (lower.includes("refund") || lower.includes("dispute") || lower.includes("review")) {
    return "border-[#F5D0A9] bg-[#FEF3E6] text-[#B54708]";
  }
  if (tab === "completed") {
    return "border-[#A6F4C5] bg-[#ECFDF3] text-[#027A48]";
  }
  if (tab === "in-progress") {
    return "border-[#BFDBFE] bg-[#E4F0FC] text-[#14538A]";
  }
  if (tab === "to-pay") {
    return "border-[#F5D0A9] bg-[#FEF3E6] text-[#B54708]";
  }
  if (tab === "cancelled") {
    return "border-[#FECACA] bg-[#FEF2F2] text-[#B42318]";
  }
  return "border-[#E2E0EB] bg-[#F0EEF3] text-[#4A4656]";
}

// UI: SELLER ORDER DETAILS & PICKUP PIN VERIFY — Seller handover instructions and 6-digit PIN verification (/seller/orders/[orderId])
export function SellerOrderDetails({
  order,
  back,
  mode,
  serverNow,
}: {
  order: SellerOrderView;
  back: string;
  serverNow: number;
  mode: "unified" | "legacy" | "unavailable";
  timeline?: ReactNode;
}) {
  const now = useOrderClock(serverNow);
  useOrderRefresh(
    ["paid", "handed_over", "pending_payment", "disputed"].includes(
      order.status
    ) || order.paymentStatus === "late_payment_review"
  );

  const presentation = getOrderPresentation(
    {
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentDeadline: order.paymentDeadline,
      hasFinancialIssue: order.hasActiveDispute,
      refundStatus: order.refund?.status,
      isService: order.isServiceOrder,
      completionMethod: order.completionMethod,
    },
    now
  );

  const deadline = getProtectionExpiresAt(
    order.completedAt,
    order.protectionExpiresAt,
    order.disputeSettledAt
  );
  const eligible =
    order.status === "paid" && order.paymentVerified && !order.hasActiveDispute;
  const activeDispute =
    Boolean(order.dispute) && order.dispute?.status !== "resolved";
  const canReport =
    order.paymentVerified &&
    !order.refund &&
    !Boolean(order.allocatedSen) &&
    evaluateBuyerDisputeEligibility({
      status: order.status,
      paidAt: order.paidAt,
      completedAt: order.completedAt,
      protectionExpiresAt: order.protectionExpiresAt,
      disputeSettledAt: order.disputeSettledAt,
      hasActiveDispute: order.hasActiveDispute,
      nowMs: now,
    }).eligible;

  const collectionStart = getPreorderCollectionStart(order.items);
  const beforeCollection = isBeforePreorderCollectionStart(collectionStart, now);

  const available =
    order.adjustedNetSen === null || order.allocatedSen === null
      ? null
      : Math.max(0, order.adjustedNetSen - order.allocatedSen);
  const protectionActive = Boolean(deadline && Date.parse(deadline) > now);

  const disputeEarnings = order.dispute
    ? getSellerDisputeEarningsDisplay(
        {
          ...order.dispute,
          orderStatus: order.status,
          sellerNetSen: order.sellerNetSen,
          completedAt: order.completedAt,
          protectionExpiresAt: order.protectionExpiresAt,
          disputeSettledAt: order.disputeSettledAt,
          adjustedNetSen: order.adjustedNetSen,
          allocatedSen: order.allocatedSen,
          paymentVerified: order.paymentVerified,
          hasActiveDispute: order.hasActiveDispute,
        },
        now
      )
    : null;

  const isUnpaidClosed =
    !order.paymentVerified &&
    (presentation.status === "cancelled" ||
      presentation.status === "canceled" ||
      presentation.status === "expired");

  const earningsLabel =
    disputeEarnings?.label ??
    (order.hasActiveDispute
      ? "Earnings frozen during dispute or refund processing"
      : order.status === "refunded"
        ? "Order refunded"
        : isUnpaidClosed
          ? presentation.status === "expired"
            ? "Payment expired — no earnings recorded"
            : "Order cancelled — no payment received"
          : !order.paymentVerified
            ? "Payment awaiting verification"
            : order.status !== "completed"
              ? "Pending settlement"
              : !deadline
                ? "Protection deadline unavailable"
                : protectionActive
                  ? "Earnings held during buyer protection"
                  : available === null
                    ? "Protection ended. Check Withdrawals for your available balance."
                    : available > 0
                      ? `${formatSenToRm(available)} available from this order for withdrawal`
                      : "No earnings from this order remain available for withdrawal");

  const shownNet = disputeEarnings
    ? disputeEarnings.amountSen
    : order.adjustedNetSen ?? order.sellerNetSen;

  const hasSuccessfulRefund = order.refund?.status === "succeeded";
  const refundCommissionReversalSen =
    hasSuccessfulRefund
      ? order.refund?.commissionReversalSen ??
        order.dispute?.refund?.commissionReversalSen ??
        null
      : null;
  const adjustedCommissionSen =
    refundCommissionReversalSen !== null
      ? Math.max(0, order.commissionSen - refundCommissionReversalSen)
      : null;

  // Horizontal 4-stage timeline (truthful timestamps, no fabricated dates or false completion)
  const reviewing = order.paymentStatus === "late_payment_review";
  const paidDone = Boolean(order.paidAt) && !reviewing;
  const isTerminalNonCompleted =
    presentation.status === "cancelled" ||
    presentation.status === "canceled" ||
    presentation.status === "expired" ||
    presentation.status === "refunded";
  const completedDone =
    Boolean(order.completedAt) && !reviewing && order.status === "completed";
  const inProgressDone =
    paidDone &&
    !isTerminalNonCompleted &&
    (completedDone ||
      order.status === "paid" ||
      order.status === "handed_over" ||
      order.status === "disputed");
  const inProgressCurrent =
    !reviewing &&
    !isTerminalNonCompleted &&
    (order.status === "paid" ||
      order.status === "handed_over" ||
      order.status === "disputed");

  const timelineSteps = [
    {
      key: "placed",
      label: "Placed",
      done: true,
      active: !reviewing && presentation.status === "pending_payment",
      sub: formatShortMyt(order.createdAt) ?? "—",
    },
    {
      key: "paid",
      label: "Paid",
      done: paidDone,
      active: reviewing,
      sub: paidDone
        ? formatShortMyt(order.paidAt) ?? "Verified"
        : reviewing
          ? "Under review"
          : isTerminalNonCompleted
            ? presentation.badge.label
            : "—",
    },
    {
      key: "in_progress",
      label: "In Progress",
      done: completedDone,
      active: inProgressCurrent,
      sub: inProgressCurrent
        ? presentation.badge.label
        : completedDone
          ? order.handedOverAt
            ? formatShortMyt(order.handedOverAt) ?? "Fulfilled"
            : "Fulfilled"
          : inProgressDone
            ? presentation.badge.label
            : "—",
    },
    {
      key: "completed",
      label: "Completed",
      done: completedDone,
      active: !reviewing && order.status === "completed",
      sub: completedDone ? formatShortMyt(order.completedAt) ?? "Completed" : "—",
    },
  ];

  // Consolidated collection/food schedule info
  const preorderItems = order.items.filter(
    (i) => i.isFood && i.availabilityMode === "pre_order"
  );
  const primaryPreorder = preorderItems[0] ?? null;
  const pickupNotes = order.items.filter((i) => i.pickupNote?.trim());
  const showServiceLocation =
    order.isServiceOrder &&
    order.items.some(
      (i) => i.serviceMode === "both" || i.serviceMode === "in_person"
    );

  const manageDisputeHref = order.dispute
    ? `/seller/disputes#dispute-${order.dispute.id}`
    : "/seller/disputes";

  const hasAnyAction =
    (eligible && mode !== "unavailable") ||
    order.paymentVerified ||
    canReport ||
    activeDispute ||
    order.status === "completed";

  return (
    <div className="space-y-5">
      {/* R06 Page Header (Back to Orders + Order # + Status Pill ONLY on right) */}
      <div className="space-y-2">
        <Link
          href={back}
          className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Orders</span>
        </Link>

        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-[#14121A] sm:text-[30px]">
              Order{" "}
              <span className="font-mono text-[#4E2A84]">
                #{order.orderCode}
              </span>
            </h1>
            <p className="mt-1 text-[13.5px] text-[#5B5668]">
              {order.buyerName} · {formatMytDateTime(order.createdAt)}
            </p>
          </div>

          <div className="flex flex-col items-start gap-1 sm:items-end">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold ${getHeaderStatusPillClass(
                presentation.tab,
                presentation.badge.label
              )}`}
            >
              <span>{presentation.badge.label}</span>
            </span>
            {beforeCollection && collectionStart ? (
              <p className="text-[12px] text-[#5B5668]">
                Collection opens on {formatMytDateTime(collectionStart)}.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Two-Column Workspace Grid (~65% Left / ~35% Right) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-start">
        {/* LEFT COLUMN (8 of 12 cols) */}
        <div className="space-y-4 xl:col-span-8">
          {/* 1. Order Progress */}
          <section
            aria-labelledby="order-progress-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <h2
              id="order-progress-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Order Progress
            </h2>

            <ol className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {timelineSteps.map((step, idx) => (
                <li
                  key={step.key}
                  aria-current={step.active ? "step" : undefined}
                  className="relative flex flex-col items-center text-center"
                >
                  {/* Connector line on sm+ */}
                  {idx < timelineSteps.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute top-4 left-[calc(50%+18px)] hidden h-[2px] w-[calc(100%-36px)] sm:block ${
                        step.done ? "bg-[#00A3A6]/45" : "bg-[#E6E3EE]"
                      }`}
                    />
                  ) : null}

                  <span
                    aria-hidden="true"
                    className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                      step.active && !step.done
                        ? "bg-[#4E2A84] text-white shadow-[0_4px_12px_rgba(78,42,132,0.28)]"
                        : step.done
                          ? "bg-[#00A3A6] text-white"
                          : "border border-[#DCD8E6] bg-white text-[#8B869B]"
                    }`}
                  >
                    {step.done ? (
                      <Check className="h-4 w-4" strokeWidth={2.5} />
                    ) : step.active ? (
                      <Package className="h-4 w-4" />
                    ) : (
                      idx + 1
                    )}
                  </span>

                  <p
                    className={`mt-2 text-[13px] font-semibold ${
                      step.active
                        ? "text-[#4E2A84]"
                        : step.done
                          ? "text-[#14121A]"
                          : "text-[#7A7589]"
                    }`}
                  >
                    {step.label}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#6B6779]">
                    {step.sub}
                  </p>
                </li>
              ))}
            </ol>

            {order.status === "handed_over" ? (
              <p className="mt-4 rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 py-2.5 text-[12.5px] text-[#4A4656]">
                {order.handedOverAt
                  ? `PIN verified on ${formatMytDateTime(order.handedOverAt)}. `
                  : ""}
                Waiting for the buyer to confirm receipt under the previous
                order flow.
              </p>
            ) : null}
          </section>

          {/* 2. Purchased Items */}
          <section
            aria-labelledby="purchased-items-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <h2
              id="purchased-items-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Purchased Items ({order.items.length})
            </h2>

            <ul className="mt-4 divide-y divide-[#F0EEF3]">
              {order.items.map((item) => {
                const lineSubtotalSen = item.unitSen * item.quantity;
                return (
                  <li
                    key={item.id}
                    className="flex flex-col justify-between gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-3.5">
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-[#ECEAF2] bg-[#F5F4F8]">
                        <ListingImage
                          src={item.imageUrl}
                          alt={item.title}
                          fallback={
                            <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                              <Package className="h-5 w-5" aria-hidden="true" />
                            </div>
                          }
                        />
                      </div>

                      <div className="min-w-0">
                        <p className="text-[14.5px] font-semibold text-[#14121A]">
                          {item.title}
                        </p>

                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {item.isFood ? (
                            <span className="inline-flex items-center rounded-full bg-[#DDF5F2] px-2 py-0.5 text-[11px] font-semibold text-[#006B6E]">
                              Food
                            </span>
                          ) : null}
                          {item.isFood && item.availabilityMode === "pre_order" ? (
                            <span className="inline-flex items-center rounded-full bg-[#E4F0FC] px-2 py-0.5 text-[11px] font-semibold text-[#14538A]">
                              Pre-order
                            </span>
                          ) : null}
                          {item.isService ? (
                            <span className="inline-flex items-center rounded-full bg-[#E4F0FC] px-2 py-0.5 text-[11px] font-semibold text-[#14538A]">
                              Service
                            </span>
                          ) : null}
                          {item.variantLabel ? (
                            <span className="inline-flex items-center rounded-full bg-[#F0EEF3] px-2 py-0.5 text-[11px] font-medium text-[#4A4656]">
                              {item.variantLabel}
                            </span>
                          ) : null}
                        </div>

                        <p className="tabular-price mt-1 text-[12.5px] text-[#6B6779]">
                          {item.quantity} × {formatSenToRm(item.unitSen)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-1.5">
                      <span className="tabular-price text-[15px] font-bold text-[#14121A]">
                        {formatSenToRm(lineSubtotalSen)}
                      </span>
                      {order.paymentVerified ? (
                        <OrderContact
                          seller
                          orderId={order.id}
                          orderItemId={item.id}
                          recipientId={order.buyerId}
                        />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 3. Collection Details or Service Details (Verified orders only) */}
          {order.paymentVerified ? (
            order.isServiceOrder ? (
              <section
                aria-labelledby="service-details-heading"
                className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
              >
                <h2
                  id="service-details-heading"
                  className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
                >
                  Service Details
                </h2>

                {showServiceLocation ? (
                  <p className="mt-3 flex items-center gap-2 text-[13.5px] font-medium text-[#14121A]">
                    <MapPin
                      className="h-4 w-4 shrink-0 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                    <span>{order.collectionAreaName}</span>
                  </p>
                ) : null}

                <div className="mt-3">
                  <ServiceOrderDetailsBlock
                    orderId={order.id}
                    items={order.items}
                    compact
                  />
                </div>
              </section>
            ) : (
              <section
                aria-labelledby="collection-details-heading"
                className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
              >
                <h2
                  id="collection-details-heading"
                  className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
                >
                  Collection Details
                </h2>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="flex items-start gap-2.5">
                    <MapPin
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-[11.5px] font-medium text-[#6B6779]">
                        Collection Point
                      </p>
                      <p className="mt-0.5 text-[13.5px] font-semibold text-[#14121A]">
                        {order.collectionAreaName}
                      </p>
                    </div>
                  </div>

                  {primaryPreorder?.pickupWindowStart ? (
                    <div className="flex items-start gap-2.5">
                      <CalendarClock
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-[11.5px] font-medium text-[#6B6779]">
                          Collection Schedule
                        </p>
                        <p className="mt-0.5 text-[13px] font-semibold text-[#14121A]">
                          {formatFoodDate(primaryPreorder.pickupWindowStart)}
                          {primaryPreorder.pickupWindowEnd
                            ? ` – ${formatFoodDate(primaryPreorder.pickupWindowEnd)}`
                            : ""}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {primaryPreorder?.preorderCloseAt ? (
                    <div className="flex items-start gap-2.5">
                      <Clock
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-[11.5px] font-medium text-[#6B6779]">
                          Pre-order Cutoff
                        </p>
                        <p className="mt-0.5 text-[13px] font-semibold text-[#14121A]">
                          {formatFoodDate(primaryPreorder.preorderCloseAt)}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>

                {pickupNotes.length > 0 ? (
                  <div className="mt-4 space-y-2 border-t border-[#F0EEF3] pt-3">
                    {pickupNotes.map((item) => (
                      <div key={item.id} className="text-[13px] text-[#4A4656]">
                        <span className="font-semibold text-[#14121A]">
                          {item.title}:{" "}
                        </span>
                        <span className="whitespace-pre-wrap break-words">
                          {item.pickupNote}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {primaryPreorder ? (
                  <p className="mt-4 flex items-start gap-2 rounded-xl border border-[#E2D8F2] bg-[#F6F2FC] px-3.5 py-2.5 text-[12px] text-[#4E2A84]">
                    <Info
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      This is a pre-order. The order can be completed once the
                      purchased collection window has started.
                    </span>
                  </p>
                ) : null}
              </section>
            )
          ) : null}

          {/* 4. Refund & Dispute (Conditional) */}
          {order.dispute || order.refund ? (
            <details
              id="dispute"
              open
              className="overflow-hidden rounded-[20px] border border-[#ECEAF2] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              <summary className="flex cursor-pointer items-center justify-between px-5 py-4 text-[16px] font-semibold text-[#14121A] select-none hover:bg-[#FAF9FC]">
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert
                    className="h-[18px] w-[18px] text-[#4E2A84]"
                    aria-hidden="true"
                  />
                  <span>Refund &amp; Dispute</span>
                </span>
              </summary>

              {order.dispute ? (
                <DisputeDetailCard
                  dispute={order.dispute}
                  settledAt={order.disputeSettledAt}
                  isService={order.isServiceOrder}
                  showSellerFinancials
                />
              ) : null}

              <div className="space-y-3 border-t border-[#F0EEF3] px-5 py-4 text-[13px]">
                {order.refund ? (
                  <p className="text-[#4A4656]">
                    <span className="font-semibold text-[#14121A]">
                      Refund {formatSenToRm(order.refund.amountSen)}
                    </span>{" "}
                    · {order.refund.status.replace(/_/g, " ")}
                    {order.refund.status === "succeeded"
                      ? " · Completed in the sandbox."
                      : ""}
                  </p>
                ) : null}

                {order.dispute ? (
                  <Link
                    href={manageDisputeHref}
                    className="bu-press inline-flex items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]/40 hover:bg-[#F6F2FC]"
                  >
                    <span>Manage Dispute</span>
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* 5. Verified Purchase Reviews (Conditional) */}
          {order.reviews.length > 0 ? (
            <section
              aria-labelledby="verified-reviews-heading"
              className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              <h2
                id="verified-reviews-heading"
                className="inline-flex items-center gap-2 text-[16px] font-semibold text-[#14121A]"
              >
                <Star
                  className="h-[18px] w-[18px] text-[#4E2A84]"
                  aria-hidden="true"
                />
                <span>Verified Purchase Reviews</span>
              </h2>

              <div className="mt-4 space-y-3">
                {order.reviews.map((review) => (
                  <div
                    key={review.id}
                    className="space-y-2 rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4 text-[13.5px]"
                  >
                    <p className="tabular-price font-semibold text-[#14121A]">
                      <span className="text-[#4E2A84]">
                        {"★".repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}
                      </span>{" "}
                      {review.rating}/5
                      {review.editedAt ? (
                        <span className="ml-2 text-xs font-normal text-[#6B6779]">
                          · Edited
                        </span>
                      ) : null}
                    </p>
                    <p className="whitespace-pre-wrap break-words text-[#14121A]">
                      {review.comment}
                    </p>
                    {review.media && review.media.length > 0 ? (
                      <ReviewGallery media={review.media} compact />
                    ) : null}
                    {review.sellerResponse ? (
                      <p className="rounded-xl border border-[#E6E3EE] bg-white p-3 text-xs whitespace-pre-wrap break-words text-[#4E2A84]">
                        <strong>Your reply:</strong> {review.sellerResponse}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* RIGHT COLUMN (4 of 12 cols) */}
        <aside className="space-y-4 xl:col-span-4">
          {/* 1. Dedicated Order Actions Panel */}
          <section
            aria-labelledby="order-actions-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <h2
              id="order-actions-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Order Actions
            </h2>

            <div className="mt-4 flex flex-col gap-2.5">
              {eligible && mode === "unavailable" ? (
                <p
                  role="status"
                  className="rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 py-2.5 text-[12.5px] text-[#4A4656]"
                >
                  Completion is temporarily unavailable. Refresh to try again.
                </p>
              ) : null}

              <SellerCompleteOrder
                key={order.id}
                id={order.id}
                code={order.orderCode}
                mode={mode}
                lockedUntil={order.pinLockedUntil}
                failedAttempts={order.pinFailedAttempts}
                now={now}
                eligible={eligible}
                collectionStart={collectionStart}
                fullWidth
              />

              {order.paymentVerified ? (
                <div className="[&_button]:h-10 [&_button]:w-full [&_button]:justify-center [&_button]:rounded-xl">
                  <OrderContact
                    seller
                    orderId={order.id}
                    recipientId={order.buyerId}
                  />
                </div>
              ) : null}

              {canReport ? (
                <div className="[&_button]:h-10 [&_button]:w-full [&_button]:justify-center [&_button]:rounded-xl">
                  <OrderDisputeReport
                    order={order}
                    role="seller"
                    now={now}
                    eligible={canReport}
                  />
                </div>
              ) : null}

              {activeDispute ? (
                <Link
                  href="#dispute"
                  className="bu-press inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#F5D0A9] bg-[#FEF3E6] px-4 text-[13.5px] font-semibold text-[#B54708] hover:bg-[#FCE8D2]"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>View Dispute</span>
                </Link>
              ) : null}

              {order.status === "completed" ? (
                <Link
                  href="/seller/withdrawals"
                  className="bu-press inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] hover:border-[#4E2A84]/40 hover:text-[#4E2A84]"
                >
                  <Wallet className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
                  <span>View Withdrawals</span>
                </Link>
              ) : null}

              {!hasAnyAction ? (
                <p className="rounded-xl border border-[#F0EEF3] bg-[#FAF9FC] px-3.5 py-2.5 text-[12.5px] text-[#6B6779]">
                  No seller actions are required for this order right now.
                </p>
              ) : null}
            </div>
          </section>

          {/* 2. Payment & Earnings */}
          <section
            aria-labelledby="payment-earnings-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <h2
              id="payment-earnings-heading"
              className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
            >
              Payment &amp; Earnings
            </h2>

            <dl className="mt-4 space-y-2.5 text-[13.5px]">
              <div className="flex items-center justify-between gap-2 text-[#4A4656]">
                <dt>Order amount</dt>
                <dd className="tabular-price font-semibold text-[#14121A]">
                  {formatSenToRm(order.subtotalSen)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2 text-[#4A4656]">
                <dt>
                  {hasSuccessfulRefund
                    ? "Original commission (2%)"
                    : "Platform commission (2%)"}
                </dt>
                <dd className="tabular-price font-medium text-[#4A4656]">
                  − {formatSenToRm(order.commissionSen)}
                </dd>
              </div>

              {hasSuccessfulRefund && order.refund ? (
                <>
                  <div className="flex items-center justify-between gap-2 text-[#B42318]">
                    <dt>Successful refund</dt>
                    <dd className="tabular-price font-medium">
                      − {formatSenToRm(order.refund.amountSen)}
                    </dd>
                  </div>
                  {refundCommissionReversalSen !== null ? (
                    <div className="flex items-center justify-between gap-2 text-[#027A48]">
                      <dt>Commission reversal</dt>
                      <dd className="tabular-price font-medium">
                        + {formatSenToRm(refundCommissionReversalSen)}
                      </dd>
                    </div>
                  ) : null}
                  {adjustedCommissionSen !== null ? (
                    <div className="flex items-center justify-between gap-2 text-[#4A4656]">
                      <dt>Adjusted commission</dt>
                      <dd className="tabular-price font-medium text-[#14121A]">
                        {formatCurrencySen(adjustedCommissionSen)}
                      </dd>
                    </div>
                  ) : null}
                </>
              ) : null}

              <div className="flex items-center justify-between gap-2 border-t border-[#F0EEF3] pt-2.5 text-[14.5px] font-bold text-[#14121A]">
                <dt>
                  {isUnpaidClosed
                    ? "Recorded net earnings"
                    : hasSuccessfulRefund
                      ? "Adjusted net earnings"
                      : !disputeEarnings && order.adjustedNetSen === null
                        ? "Original net earnings"
                        : "Net earnings"}
                </dt>
                <dd className="tabular-price">
                  {isUnpaidClosed
                    ? formatCurrencySen(0)
                    : shownNet === null
                      ? "Unavailable"
                      : formatCurrencySen(shownNet)}
                </dd>
              </div>

              {Boolean(order.allocatedSen) ? (
                <div className="flex items-center justify-between gap-2 text-[12.5px] text-[#6B6779]">
                  <dt>Allocated to withdrawals</dt>
                  <dd className="tabular-price font-semibold text-[#14121A]">
                    {formatSenToRm(order.allocatedSen ?? 0)}
                  </dd>
                </div>
              ) : null}
            </dl>

            {/* Earnings Status Callout */}
            <div
              className={`mt-4 rounded-2xl border px-3.5 py-3 text-[12.5px] ${
                order.hasActiveDispute
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B42318]"
                  : order.status === "completed" && !protectionActive
                    ? "border-[#A6F4C5] bg-[#ECFDF3] text-[#027A48]"
                    : isUnpaidClosed || order.status === "refunded"
                      ? "border-[#E2E0EB] bg-[#F7F7F9] text-[#4A4656]"
                      : "border-[#F5D0A9] bg-[#FEF3E6] text-[#B54708]"
              }`}
            >
              <p className="font-semibold">{earningsLabel}</p>
              {disputeEarnings?.availableSen != null ? (
                <p className="mt-1 opacity-90">
                  {disputeEarnings.availableSen > 0
                    ? `${formatCurrencySen(disputeEarnings.availableSen)} eligible for withdrawal from this order`
                    : "No earnings from this order remain available for withdrawal"}
                </p>
              ) : null}
            </div>

            {/* Payment Rail */}
            <div className="mt-3.5 flex items-center gap-2 text-[12.5px] text-[#5B5668]">
              <CheckCircle2
                className={`h-4 w-4 shrink-0 ${
                  order.paymentVerified ? "text-[#027A48]" : "text-[#9B96A8]"
                }`}
                aria-hidden="true"
              />
              <span>
                ToyyibPay FPX Sandbox ·{" "}
                <span className="font-semibold text-[#14121A]">
                  {order.paymentVerified ? "Verified" : presentation.badge.label}
                </span>
              </span>
            </div>

            {order.transactionRef && !order.checkoutSessionId ? (
              <p className="mt-1 break-all font-mono text-[11.5px] text-[#7A7589]">
                Ref: {order.transactionRef}
              </p>
            ) : null}
          </section>

          {/* 3. Buyer Protection (Conditional when authoritative deadline/settlement exists) */}
          {deadline ? (
            <section
              aria-labelledby="buyer-protection-heading"
              className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              <h2
                id="buyer-protection-heading"
                className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
              >
                Buyer Protection
              </h2>

              <div className="mt-3.5 flex items-start gap-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    order.disputeSettledAt
                      ? "bg-[#EDE5F6] text-[#4E2A84]"
                      : protectionActive
                        ? "bg-[#ECFDF3] text-[#027A48]"
                        : "bg-[#F0EEF3] text-[#5B5668]"
                  }`}
                >
                  <Shield className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#14121A]">
                    {order.disputeSettledAt
                      ? "Protection Ended by Admin Resolution"
                      : protectionActive
                        ? "Protection active"
                        : "Protection ended"}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
                    {formatMytDateTime(deadline)}
                  </p>
                </div>
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
