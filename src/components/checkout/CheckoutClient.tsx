"use client";

import { formatFoodDate } from "@/lib/food";
import { useCallback, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCheck,
  Clock,
  Landmark,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Utensils,
} from "lucide-react";
import {
  getCheckoutCouponsAction,
  revalidateCheckoutAction,
  startCartToyyibPayCheckoutAction,
  type ServiceCheckoutDetailInput,
  type UnifiedCheckoutActionResult,
} from "@/app/checkout/actions";
import { CheckoutCouponSelector } from "@/components/checkout/CheckoutCouponSelector";
import {
  ServiceRequirementsPanel,
  type ServiceItemCheckoutState,
} from "@/components/checkout/ServiceRequirementsPanel";
import type { CheckoutCouponsPayload } from "@/lib/rewards";
import {
  extractPriceSnapshots,
  type CheckoutPreparationSummary,
} from "@/lib/buyer/checkout";
import { TOYYIBPAY_FPX_FEE_SEN } from "@/lib/orders/pricing";
import { formatServiceModeLabel } from "@/lib/orders/service-attachments";
import { formatSenToRm } from "@/lib/format";

export interface CheckoutBuyerInfo {
  userId: string;
  displayName: string;
  email: string;
  roleLabel: string;
  faculty: string | null;
}

interface CheckoutClientProps {
  initialPreparation: CheckoutPreparationSummary;
  selectedCartItemIds?: string[] | null;
  initialCoupons?: CheckoutCouponsPayload;
  buyer: CheckoutBuyerInfo;
}

function createCartIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? `cart-${crypto.randomUUID()}`
    : `cart-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getInitials(name: string): string {
  const [first, second] = name.trim().split(/\s+/).filter(Boolean);
  if (!first) return "BU";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

function formatDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

// UI: CHECKOUT PAY BUTTON & ORDER SUMMARY — Unified FPX checkout (/checkout)
export function CheckoutClient({
  initialPreparation,
  selectedCartItemIds = null,
  initialCoupons = { discounted_checkout: false, eligible_member: false, coupons: [] },
  buyer,
}: CheckoutClientProps) {
  const [preparation, setPreparation] =
    useState<CheckoutPreparationSummary>(initialPreparation);
  const [couponsState, setCouponsState] =
    useState<CheckoutCouponsPayload>(initialCoupons);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [couponsLoading, setCouponsLoading] = useState(false);
  const [couponsError, setCouponsError] = useState<string | null>(null);
  const [priceSnapshots, setPriceSnapshots] = useState<Record<string, number>>(
    () => extractPriceSnapshots(initialPreparation)
  );
  const [refreshMessage, setRefreshMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isRefreshing, startRefreshTransition] = useTransition();

  const reviewedCartItemIds = Array.from(
    new Set(
      preparation.sellerOrders.flatMap((order) =>
        order.items.map((line) => line.cartItem.id)
      )
    )
  ).sort();
  const submittedCartItemIds =
    selectedCartItemIds && selectedCartItemIds.length > 0
      ? [...selectedCartItemIds].sort()
      : reviewedCartItemIds;
  const appliedCoupon =
    couponsState.coupons.find((c) => c.id === selectedVoucherId && c.eligible) ?? null;
  const appliedDiscountSen = appliedCoupon?.discount_sen ?? 0;
  const selectionSignature = `${submittedCartItemIds.join(",")}|${appliedCoupon?.id ?? "none"}`;

  async function refreshCheckoutCoupons() {
    setCouponsLoading(true);
    setCouponsError(null);
    try {
      const res = await getCheckoutCouponsAction({
        selectedCartItemIds: submittedCartItemIds,
      });
      if (!res.ok) {
        setCouponsError(res.error || "Could not refresh coupons.");
        return;
      }
      setCouponsState(res.data);
      setSelectedVoucherId((prev) =>
        prev && res.data.coupons.some((c) => c.id === prev && c.eligible) ? prev : null
      );
    } catch {
      setCouponsError("Network error while checking coupons.");
    } finally {
      setCouponsLoading(false);
    }
  }

  // Reuse original key on retries of the same selection; generate a new key if selection changes
  const keyBySelectionRef = useRef<Record<string, string>>({});

  const [isPaying, setIsPaying] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [readyCheckout, setReadyCheckout] =
    useState<UnifiedCheckoutActionResult | null>(null);
  const [serviceStates, setServiceStates] = useState<
    Record<string, ServiceItemCheckoutState>
  >({});

  const handleServiceStateChange = useCallback(
    (cartItemId: string, next: ServiceItemCheckoutState) => {
      setServiceStates((prev) => {
        const cur = prev[cartItemId];
        if (
          cur &&
          cur.requirements === next.requirements &&
          cur.isBusy === next.isBusy &&
          cur.hasFailedUpload === next.hasFailedUpload &&
          cur.validatedPaths.length === next.validatedPaths.length &&
          cur.validatedPaths.every((p, idx) => p === next.validatedPaths[idx])
        ) {
          return prev;
        }
        return { ...prev, [cartItemId]: next };
      });
    },
    []
  );

  const anyAttachmentBusy = Object.values(serviceStates).some((s) => s.isBusy);
  const anyAttachmentFailed = Object.values(serviceStates).some(
    (s) => s.hasFailedUpload
  );

  async function handleStartToyyibPayCheckout() {
    if (
      !preparation.canProceedToPayment ||
      isPaying ||
      isRefreshing ||
      anyAttachmentBusy ||
      anyAttachmentFailed
    ) {
      return;
    }
    setPaymentError(null);
    setIsPaying(true);
    try {
      if (!keyBySelectionRef.current[selectionSignature]) {
        keyBySelectionRef.current[selectionSignature] = createCartIdempotencyKey();
      }
      const idempotencyKey = keyBySelectionRef.current[selectionSignature]!;
      const reviewedSet = new Set(submittedCartItemIds);
      const serviceDetails: Record<string, ServiceCheckoutDetailInput> = {};
      for (const [cartItemId, st] of Object.entries(serviceStates)) {
        if (!reviewedSet.has(cartItemId)) continue;
        const trimmed = st.requirements.trim();
        if (trimmed.length > 0 || st.validatedPaths.length > 0) {
          serviceDetails[cartItemId] = {
            requirements: trimmed.length > 0 ? trimmed : null,
            attachment_paths: st.validatedPaths,
          };
        }
      }

      const res = await startCartToyyibPayCheckoutAction({
        idempotencyKey,
        priceSnapshots,
        serviceDetails,
        selectedCartItemIds: submittedCartItemIds,
        voucherId: appliedCoupon?.id ?? null,
      });

      if (!res.ok || !res.billUrl) {
        setPaymentError(
          res.error ||
            "Could not start ToyyibPay FPX checkout. Please try again."
        );
        return;
      }

      setReadyCheckout(res);
      window.location.assign(res.billUrl);
    } catch {
      setPaymentError(
        "Network error while creating payment bill. Please try again."
      );
    } finally {
      setIsPaying(false);
    }
  }

  function handleRevalidate() {
    setRefreshMessage(null);
    startRefreshTransition(async () => {
      try {
        const res = await revalidateCheckoutAction(
          priceSnapshots,
          selectedCartItemIds
        );
        if (!res.ok || !res.preparation) {
          setRefreshMessage({
            type: "error",
            text:
              res.error ||
              "Could not revalidate stock and prices right now. Please try again.",
          });
          return;
        }
        setPreparation(res.preparation);
        if (res.preparation.priceChangedCount > 0) {
          setRefreshMessage({
            type: "error",
            text: "One or more item prices changed. Review the updated amounts below.",
          });
        } else if (res.preparation.invalidRowCount > 0) {
          setRefreshMessage({
            type: "error",
            text: "Stock or listing availability changed. Return to your cart to resolve issues.",
          });
        } else {
          setRefreshMessage({
            type: "success",
            text: "All items, stock levels, and prices are up to date.",
          });
        }
      } catch {
        setRefreshMessage({
          type: "error",
          text: "Network error while checking live stock. Please try again.",
        });
      }
    });
  }

  function handleAcknowledgePriceUpdates() {
    const nextSnapshots = extractPriceSnapshots(preparation);
    setPriceSnapshots(nextSnapshots);
    setRefreshMessage(null);
    startRefreshTransition(async () => {
      const res = await revalidateCheckoutAction(
        nextSnapshots,
        selectedCartItemIds
      );
      if (res.ok && res.preparation) {
        setPreparation(res.preparation);
        setRefreshMessage({
          type: "success",
          text: "Updated prices acknowledged.",
        });
      }
    });
  }

  if (preparation.totalRowCount === 0) {
    return (
      <section className="rounded-2xl border border-[#E2E0EB] bg-white px-6 py-12 text-center sm:py-16">
        <h2 className="text-lg font-bold text-[#14121A]">
          No items ready for checkout
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-[#6B6779]">
          Your shopping cart is empty. Add eligible campus products before
          reviewing checkout.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/marketplace"
            className="inline-flex items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#381C63]"
          >
            Browse Marketplace
          </Link>
          <Link
            href="/cart"
            className="inline-flex items-center rounded-xl border border-[#E2E0EB] bg-white px-4 py-2.5 text-sm font-semibold text-[#14121A] transition hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            Return to Cart
          </Link>
        </div>
      </section>
    );
  }

  const isRedirectingToFpx = Boolean(readyCheckout?.checkoutSessionId);
  const totalPayableSen =
    preparation.itemsSubtotalSen > 0
      ? Math.max(
          TOYYIBPAY_FPX_FEE_SEN,
          preparation.itemsSubtotalSen - appliedDiscountSen + TOYYIBPAY_FPX_FEE_SEN
        )
      : 0;

  return (
    <div className="space-y-6">
      {/* Single Consolidated Bill Redirect Banner (fallback if browser pauses redirect) */}
      {readyCheckout?.checkoutSessionId ? (
        <section
          aria-label="ToyyibPay FPX payment bill ready"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#4E2A84]/25 bg-[#F8F5FD] p-5 sm:p-6"
        >
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#4E2A84]">
              Checkout #{readyCheckout.checkoutCode}
            </p>
            <h2 className="mt-0.5 text-base font-extrabold text-[#14121A]">
              Redirecting to ToyyibPay Sandbox FPX (
              {readyCheckout.totalPaidSen
                ? formatSenToRm(readyCheckout.totalPaidSen)
                : "RM 0.00"}
              )...
            </h2>
            <p className="mt-1 text-xs text-[#4A4656]">
              One consolidated FPX payment covers all seller orders in this
              checkout with a single RM 1.00 FPX fee.
            </p>
          </div>
          <Link
            href={`/orders/checkout/${readyCheckout.checkoutSessionId}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#381C63]"
          >
            View Payment Details
          </Link>
        </section>
      ) : null}

      {/* Blocking Issues Alert */}
      {preparation.blockingReasons.length > 0 ? (
        <section
          role="alert"
          className="rounded-2xl border border-[#F5C2C0] bg-[#FFF8F8] p-5"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-[#B42318]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-[#B42318]">
                Checkout paused until issues are resolved
              </h2>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs font-medium text-[#4A4656] sm:text-sm">
                {preparation.blockingReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <Link
                  href="/cart"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#381C63]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Return to Cart to Fix</span>
                </Link>
                {preparation.priceChangedCount > 0 &&
                preparation.invalidRowCount === 0 ? (
                  <button
                    type="button"
                    disabled={isRefreshing}
                    onClick={handleAcknowledgePriceUpdates}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#4E2A84] bg-white px-4 py-2 text-xs font-bold text-[#4E2A84] transition hover:bg-[#F8F5FD] disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Accept Updated Prices</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
        {/* Main Left Column */}
        <div className="space-y-5 lg:col-span-8">
          {/* Option 2: White Card Stepper Strip (Icons + Buy-U Teal for passed, Purple for active, Gray for upcoming) */}
          <nav
            aria-label="Checkout progress"
            className="rounded-2xl border border-[#E2E0EB] bg-white px-4 py-3.5 sm:px-6"
          >
            <ol className="flex items-center justify-between gap-2 sm:gap-3">
              {/* Step 1: Shopping Cart (Passed = Teal + Tick) */}
              <li className="shrink-0">
                <Link
                  href="/cart"
                  className="group inline-flex items-center gap-2 focus:outline-none"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#008285] text-white transition group-hover:bg-[#006B6E]">
                    <Check
                      className="h-4 w-4 stroke-[2.75]"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="text-xs font-bold text-[#008285] group-hover:underline sm:text-sm">
                    Cart
                  </span>
                </Link>
              </li>

              {/* Connector 1 -> 2 (Passed = Teal) */}
              <li
                aria-hidden="true"
                className="h-[2.5px] flex-1 rounded-full bg-[#008285]"
              />

              {/* Step 2: Review & Pickup (Current = Purple + Icon, Passed = Teal + Tick) */}
              <li
                className="inline-flex shrink-0 items-center gap-2"
                aria-current={isRedirectingToFpx ? undefined : "step"}
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full ${
                    isRedirectingToFpx
                      ? "bg-[#008285] text-white"
                      : "bg-[#4E2A84] text-white ring-4 ring-[#4E2A84]/15"
                  }`}
                >
                  {isRedirectingToFpx ? (
                    <Check
                      className="h-4 w-4 stroke-[2.75]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
                <span
                  className={`text-xs font-bold sm:text-sm ${
                    isRedirectingToFpx ? "text-[#008285]" : "text-[#14121A]"
                  }`}
                >
                  Review &amp; Pickup
                </span>
              </li>

              {/* Connector 2 -> 3 (Upcoming = Gray, Passed = Teal) */}
              <li
                aria-hidden="true"
                className={`h-[2.5px] flex-1 rounded-full ${
                  isRedirectingToFpx ? "bg-[#008285]" : "bg-[#D8D5E2]"
                }`}
              />

              {/* Step 3: FPX Payment (Upcoming = Gray, Active = Purple) */}
              <li
                className="inline-flex shrink-0 items-center gap-2"
                aria-current={isRedirectingToFpx ? "step" : undefined}
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full ${
                    isRedirectingToFpx
                      ? "bg-[#4E2A84] text-white ring-4 ring-[#4E2A84]/15"
                      : "bg-[#ECE9F4] text-[#6B6779]"
                  }`}
                >
                  <Landmark className="h-4 w-4" aria-hidden="true" />
                </span>
                <span
                  className={`text-xs sm:text-sm ${
                    isRedirectingToFpx
                      ? "font-bold text-[#14121A]"
                      : "font-semibold text-[#6B6779]"
                  }`}
                >
                  FPX
                </span>
              </li>
            </ol>
          </nav>

          {/* Compact Buyer & Campus Collection Bar */}
          <section
            aria-label="Buyer and campus collection details"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E2E0EB] bg-white px-5 py-4"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EFEBF7] text-xs font-extrabold text-[#4E2A84]">
                {getInitials(buyer.displayName)}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <p className="truncate text-sm font-bold text-[#14121A]">
                    {buyer.displayName}
                  </p>
                  <span className="text-[#C7C3D4]" aria-hidden="true">
                    &middot;
                  </span>
                  <p className="truncate text-xs font-medium text-[#6B6779]">
                    {buyer.email}
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-[#E8F6F6] px-2.5 py-0.5 text-[11px] font-bold text-[#008285]">
                    {buyer.roleLabel}
                    {buyer.faculty ? ` · ${buyer.faculty}` : ""}
                  </span>
                </div>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F2FB] px-3 py-1.5 text-xs font-semibold text-[#4E2A84]">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>On-Campus Pickup (UMSKAL)</span>
            </div>
          </section>

          {/* Per-Seller Order Breakdowns */}
          <div className="space-y-4">
            {preparation.sellerOrderCount > 1 ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                <h2 className="text-sm font-bold text-[#14121A]">
                  Seller Orders ({preparation.sellerOrderCount} separate orders)
                </h2>
                <p className="text-xs font-medium text-[#6B6779]">
                  Each seller hands over their order separately with its own
                  pickup PIN.
                </p>
              </div>
            ) : null}

            {preparation.sellerOrders.map((order) => (
              <section
                key={order.sellerId}
                aria-label={`Seller order ${order.orderIndex}: ${order.sellerName}`}
                className="overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white"
              >
                {/* Seller Order Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5DFF2] bg-[#F4F0FA] px-5 py-4">
                  <div className="flex min-w-0 items-center gap-3">
                    {order.sellerLogoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={order.sellerLogoUrl}
                        alt={order.sellerName}
                        className="h-10 w-10 shrink-0 rounded-full border border-white bg-white object-cover shadow-xs"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#4E2A84] text-xs font-bold text-white">
                        {getInitials(order.sellerName)}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-bold text-[#14121A]">
                          {order.sellerName}
                        </h3>
                        <span className="inline-flex items-center rounded-full border border-[#E5DFF2] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#4E2A84]">
                          Order {order.orderIndex} of{" "}
                          {preparation.sellerOrderCount}
                        </span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#4A4656]">
                        <ShieldCheck
                          className="h-3.5 w-3.5 shrink-0 text-[#008285]"
                          aria-hidden="true"
                        />
                        <span>{order.sellerBadge}</span>
                        {order.sellerSubtext ? (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <span className="truncate">
                              {order.sellerSubtext}
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {!order.readyForPayment ? (
                      <span className="inline-flex items-center rounded-full bg-[#FEF2F2] px-2.5 py-1 text-xs font-bold text-[#B42318]">
                        Action Needed
                      </span>
                    ) : null}
                    <p className="text-base font-extrabold text-[#4E2A84]">
                      {order.subtotalSen > 0
                        ? formatSenToRm(order.subtotalSen)
                        : "RM 0.00"}
                    </p>
                  </div>
                </div>

                {/* Campus Collection Areas Strip */}
                {order.collectionAreas.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[#ECEAF3] bg-[#FAF9FD] px-5 py-2.5 text-xs text-[#4A4656]">
                    <MapPin
                      className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-[#14121A]">
                      Collection at
                    </span>
                    <span>{order.collectionAreas.join(", ")}</span>
                  </div>
                ) : null}

                {/* Item Rows */}
                <ul className="divide-y divide-[#ECEAF3]">
                  {order.items.map((line) => {
                    const item = line.cartItem;
                    const pickupStart = formatDateTime(item.pickupWindowStart);
                    const pickupEnd = formatDateTime(item.pickupWindowEnd);

                    return (
                      <li
                        key={item.id}
                        className={`p-4 sm:px-5 ${
                          !line.isCheckoutEligible ? "bg-[#FFFBFB]" : "bg-white"
                        }`}
                      >
                        <div className="flex items-start gap-4">
                          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] sm:h-[72px] sm:w-[72px]">
                            {item.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.imageUrl}
                                alt={item.title}
                                className={`h-full w-full object-contain p-1 ${
                                  !line.isCheckoutEligible ? "opacity-55" : ""
                                }`}
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-[#6B6779]">
                                No Photo
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="text-sm font-bold text-[#14121A]">
                                    {item.title}
                                  </p>
                                  {item.variantLabel ? (
                                    <span className="inline-flex items-center rounded-md bg-[#F3F1F8] px-2 py-0.5 text-[11px] font-semibold text-[#4A4656]">
                                      {item.variantLabel}
                                    </span>
                                  ) : null}
                                  {item.isService ? (
                                    <span className="inline-flex items-center rounded-full bg-[#F3ECFC] px-2 py-0.5 text-[11px] font-bold text-[#4E2A84]">
                                      Service
                                    </span>
                                  ) : null}
                                </div>

                                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#6B6779]">
                                  <span>
                                    Qty {item.quantity} &times;{" "}
                                    {item.unitPriceSen > 0
                                      ? formatSenToRm(item.unitPriceSen)
                                      : "—"}
                                  </span>
                                  {item.isService && item.serviceMode ? (
                                    <>
                                      <span aria-hidden="true">&middot;</span>
                                      <span>
                                        {formatServiceModeLabel(
                                          item.serviceMode
                                        )}
                                      </span>
                                    </>
                                  ) : null}
                                  {item.campusArea ? (
                                    <>
                                      <span aria-hidden="true">&middot;</span>
                                      <span>{item.campusArea}</span>
                                    </>
                                  ) : null}
                                  {!line.checkoutBlockedReason ? (
                                    <>
                                      <span aria-hidden="true">&middot;</span>
                                      <span className="font-semibold text-[#008285]">
                                        {item.isService
                                          ? "Available"
                                          : `${item.availableStock} in stock`}
                                      </span>
                                    </>
                                  ) : null}
                                </p>
                              </div>

                              <p
                                className={`shrink-0 text-sm font-extrabold ${
                                  line.isCheckoutEligible
                                    ? "text-[#14121A]"
                                    : "text-[#9A95A8] line-through"
                                }`}
                              >
                                {line.isCheckoutEligible
                                  ? formatSenToRm(line.lineSubtotalSen)
                                  : item.unitPriceSen > 0
                                    ? formatSenToRm(
                                        item.unitPriceSen * item.quantity
                                      )
                                    : "—"}
                              </p>
                            </div>

                            {/* Conditional Price Change Notice */}
                            {line.priceChanged &&
                            line.previousPriceSen !== null ? (
                              <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8]">
                                <span>
                                  Price updated from{" "}
                                  {formatSenToRm(line.previousPriceSen)} to{" "}
                                  {formatSenToRm(item.unitPriceSen)}
                                </span>
                              </div>
                            ) : null}

                            {/* Conditional Blocking Reason */}
                            {line.checkoutBlockedReason ? (
                              <div className="mt-2 inline-flex items-start gap-1.5 rounded-lg border border-[#F5C2C0] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B42318]">
                                <AlertCircle
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{line.checkoutBlockedReason}</span>
                              </div>
                            ) : null}

                            {item.isService &&
                            line.isCheckoutEligible &&
                            buyer.userId ? (
                              <ServiceRequirementsPanel
                                buyerId={buyer.userId}
                                cartItemId={item.id}
                                serviceTitle={item.title}
                                disabled={isPaying}
                                onChange={(next) =>
                                  handleServiceStateChange(item.id, next)
                                }
                              />
                            ) : null}

                            {/* Conditional Food / Pickup Instructions */}
                            {item.isFood &&
                            (item.preorderCloseAt ||
                              pickupStart ||
                              item.pickupNote ||
                              item.foodNotes) ? (
                              <div className="mt-2.5 space-y-1 rounded-xl border border-[#ECEAF3] bg-[#F8F7FC] px-3 py-2 text-xs text-[#4A4656]">
                                {item.preorderCloseAt ? (
                                  <p className="font-medium text-[#4E2A84]">
                                    Order by{" "}
                                    {formatFoodDate(item.preorderCloseAt)}
                                  </p>
                                ) : null}
                                {pickupStart ? (
                                  <p className="flex items-center gap-1.5">
                                    <Clock
                                      className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      <strong className="font-semibold text-[#14121A]">
                                        Pickup:
                                      </strong>{" "}
                                      {pickupStart}
                                      {pickupEnd ? ` – ${pickupEnd}` : ""}
                                    </span>
                                  </p>
                                ) : null}
                                {item.pickupNote ? (
                                  <p>
                                    <strong className="font-semibold text-[#14121A]">
                                      Instructions:
                                    </strong>{" "}
                                    {item.pickupNote}
                                  </p>
                                ) : null}
                                {item.foodNotes ? (
                                  <p className="flex items-start gap-1.5">
                                    <Utensils
                                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      <strong className="font-semibold text-[#14121A]">
                                        Food Notes:
                                      </strong>{" "}
                                      {item.foodNotes}
                                    </span>
                                  </p>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>

        {/* Sticky Right Column: Unified Payment Summary */}
        <aside
          aria-label="Checkout payment summary"
          className="rounded-2xl border border-[#E2E0EB] bg-white p-6 lg:sticky lg:top-20 lg:col-span-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#14121A]">
              Payment Summary
            </h2>
            <button
              type="button"
              disabled={isRefreshing}
              onClick={handleRevalidate}
              aria-label="Refresh live stock and prices"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F7F7F9] px-2.5 py-1.5 text-xs font-semibold text-[#4E2A84] transition hover:bg-[#EFEBF7] disabled:opacity-50"
            >
              {isRefreshing ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Refresh</span>
            </button>
          </div>

          {refreshMessage ? (
            <p
              role={refreshMessage.type === "error" ? "alert" : "status"}
              className={`mt-3 rounded-xl border px-3 py-2 text-xs font-semibold ${
                refreshMessage.type === "error"
                  ? "border-[#F5C2C0] bg-[#FEF2F2] text-[#B42318]"
                  : "border-[#B8E6E6] bg-[#EFFBFB] text-[#008285]"
              }`}
            >
              {refreshMessage.text}
            </p>
          ) : null}

          {/* Embedded Payment Method Box */}
          <div className="mt-4 rounded-xl border border-[#E6E3EE] bg-[#F8F7FC] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark
                  className="h-4 w-4 shrink-0 text-[#4E2A84]"
                  aria-hidden="true"
                />
                <span className="text-xs font-bold text-[#14121A]">
                  ToyyibPay FPX (Sandbox)
                </span>
              </div>
              <span className="inline-flex items-center rounded-full bg-[#E8F6F6] px-2 py-0.5 text-[10px] font-bold text-[#008285]">
                Verified
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#6B6779]">
              15-min stock hold &middot; Server-verified FPX &middot; Private
              campus pickup PIN issued after payment.
            </p>
          </div>

          <CheckoutCouponSelector
            couponsState={couponsState}
            selectedVoucherId={selectedVoucherId}
            loading={couponsLoading}
            error={couponsError}
            disabled={isPaying || isRefreshing}
            onSelect={setSelectedVoucherId}
            onRetry={refreshCheckoutCoupons}
          />

          <dl className="mt-4 space-y-2.5 border-y border-[#ECEAF3] py-4 text-sm tabular-nums">
            {preparation.sellerOrderCount > 1 ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B6779]">Seller Orders</dt>
                <dd className="font-semibold text-[#14121A]">
                  {preparation.sellerOrderCount}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <dt className="min-w-0 text-[#6B6779]">
                Items ({preparation.validQuantity})
              </dt>
              <dd className="tabular-price shrink-0 whitespace-nowrap font-semibold text-[#14121A]">
                {preparation.itemsSubtotalSen > 0
                  ? formatSenToRm(preparation.itemsSubtotalSen)
                  : "RM 0.00"}
              </dd>
            </div>
            {appliedCoupon ? (
              <div className="flex items-start justify-between gap-3 text-[#008386]">
                <dt className="min-w-0 font-medium">
                  Rewards Coupon ({appliedCoupon.campaign_name})
                </dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-bold">
                  - {formatSenToRm(appliedDiscountSen)}
                </dd>
              </div>
            ) : null}
            {preparation.invalidRowCount > 0 ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="min-w-0 font-medium text-[#B42318]">Blocked Items</dt>
                <dd className="shrink-0 whitespace-nowrap font-bold text-[#B42318]">
                  {preparation.invalidRowCount}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <dt className="min-w-0 text-[#6B6779]">ToyyibPay FPX Fee</dt>
              <dd className="tabular-price shrink-0 whitespace-nowrap font-semibold text-[#14121A]">
                {preparation.itemsSubtotalSen > 0
                  ? formatSenToRm(TOYYIBPAY_FPX_FEE_SEN)
                  : "RM 0.00"}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-[#F1EFF6] pt-3">
              <dt className="text-sm font-bold text-[#14121A]">
                Total Payable
              </dt>
              <dd className="text-2xl font-extrabold tracking-tight text-[#4E2A84]">
                {totalPayableSen > 0 ? formatSenToRm(totalPayableSen) : "RM 0.00"}
              </dd>
            </div>
          </dl>

          {paymentError ? (
            <p
              role="alert"
              className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#F5C2C0] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B42318]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{paymentError}</span>
            </p>
          ) : null}

          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              disabled={
                !preparation.canProceedToPayment ||
                isPaying ||
                isRefreshing ||
                anyAttachmentBusy ||
                anyAttachmentFailed
              }
              onClick={handleStartToyyibPayCheckout}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#381C63] disabled:cursor-not-allowed disabled:bg-[#C9C4D6]"
            >
              {isPaying || anyAttachmentBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>
                {isPaying
                  ? "Opening ToyyibPay FPX..."
                  : anyAttachmentBusy
                    ? "Validating Attachments..."
                    : anyAttachmentFailed
                      ? "Fix or Remove Failed Uploads"
                      : preparation.canProceedToPayment
                        ? `Pay Now · ${formatSenToRm(totalPayableSen)}`
                        : "Resolve Issues Before Payment"}
              </span>
              {!isPaying &&
              !anyAttachmentBusy &&
              !anyAttachmentFailed &&
              preparation.canProceedToPayment ? (
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              ) : null}
            </button>

            <p className="text-center text-[11px] leading-relaxed text-[#6B6779]">
              Single RM 1.00 FPX fee per checkout &middot; 0% buyer platform fee
            </p>

            <Link
              href="/cart"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 py-2.5 text-sm font-semibold text-[#14121A] transition hover:border-[#4E2A84] hover:text-[#4E2A84]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Return to Cart</span>
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
