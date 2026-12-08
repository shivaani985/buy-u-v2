import { LATE_PAYMENT_GUIDANCE } from "@/lib/orders/lifecycle";
import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Store,
  Utensils,
  Wrench,
  XCircle,
} from "lucide-react";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { formatSenToRm } from "@/lib/format";
import { verifyAndReconcileBillPayment } from "@/lib/payments/toyyibpay-server";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = {
  title: "Payment Status",
  description:
    "Server-verified ToyyibPay Sandbox FPX payment status for your Buy-U checkout.",
};

export const dynamic = "force-dynamic";

interface ReturnPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] ?? "").trim();
  return (value ?? "").trim();
}

function formatDeadlineMyt(iso: string | null): string | null {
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

interface NextStepItem {
  icon: "store" | "pickup" | "food" | "service";
  text: string;
}

function buildNextSteps(context: {
  paidOrderCount: number;
  sellerCount: number;
  collectionAreas: string[];
  hasPhysicalOrReady: boolean;
  hasPreOrderFood: boolean;
  hasService: boolean;
}): NextStepItem[] {
  const steps: NextStepItem[] = [];
  const multiSeller = context.sellerCount > 1;
  const sellerWord = multiSeller ? "sellers" : "seller";
  const areaLabel =
    context.collectionAreas.length === 1
      ? context.collectionAreas[0]
      : context.collectionAreas.length > 1
        ? `${context.collectionAreas.slice(0, 2).join(" & ")}${
            context.collectionAreas.length > 2 ? " and other campus spots" : ""
          }`
        : null;

  if (multiSeller) {
    steps.push({
      icon: "store",
      text: `Your checkout created ${context.paidOrderCount} separate orders across ${context.sellerCount} sellers so each seller can fulfil their items independently.`,
    });
  }

  if (context.hasPhysicalOrReady) {
    steps.push({
      icon: "pickup",
      text: areaLabel
        ? `Coordinate campus collection at ${areaLabel} with your ${sellerWord}, then confirm handover in My Orders.`
        : `Message your ${sellerWord} from My Orders to arrange campus collection and confirm handover.`,
    });
  }

  if (context.hasPreOrderFood) {
    steps.push({
      icon: "food",
      text: "Check your scheduled pre-order pickup window in My Orders and collect your food on time at the stated campus area.",
    });
  }

  if (context.hasService) {
    steps.push({
      icon: "service",
      text: `Connect with your student service ${multiSeller ? "providers" : "provider"} in My Orders to align on scope, turnaround, and delivery.`,
    });
  }

  if (steps.length === 0) {
    steps.push({
      icon: "pickup",
      text: `Open My Orders to track your ${
        context.paidOrderCount === 1 ? "order" : "orders"
      } and coordinate collection or service delivery with your ${sellerWord}.`,
    });
  }

  return steps;
}

export default async function OrderPaymentReturnPage({
  searchParams,
}: ReturnPageProps) {
  const params = await searchParams;
  const billCode = firstParam(params.billcode);
  const orderCodeParam = firstParam(params.order_id);

  const session = await getSessionSummary();
  const eligibility = evaluateBuyerEligibility(session);

  if (!eligibility.eligible || !eligibility.userId) {
    const nextUrl = `/orders/return${billCode ? `?billcode=${encodeURIComponent(billCode)}${orderCodeParam ? `&order_id=${encodeURIComponent(orderCodeParam)}` : ""}` : ""}`;
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto w-full max-w-[640px] px-4 py-12 sm:px-6">
          <section className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_2px_12px_rgba(20,18,26,0.04)] sm:p-9">
            <div className="flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#EDE5F6] text-[#4E2A84]">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-lg font-bold text-[#14121A]">
                  Sign in to verify your payment
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4A4656]">
                  For your security, Buy-U verifies payment status server-side
                  against your authenticated UMS account.
                </p>
                <Link
                  href={`/login?next=${encodeURIComponent(nextUrl)}`}
                  className="bu-press mt-5 inline-flex min-h-11 items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63]"
                >
                  Sign In with UMS Email
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  const service = getServerServiceClient();

  if (!billCode || !supabase || !service) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto w-full max-w-[640px] px-4 py-12 sm:px-6">
          <section className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_2px_12px_rgba(20,18,26,0.04)] sm:p-9">
            <div className="flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#B42318]">
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-lg font-bold text-[#14121A]">
                  Missing payment reference
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4A4656]">
                  Return to your Orders page to view your payment status or
                  resume any pending ToyyibPay FPX bill.
                </p>
                <Link
                  href="/orders"
                  className="bu-press mt-5 inline-flex min-h-11 items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63]"
                >
                  Go to My Orders
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // Resolve buyer ownership: unified `checkout_sessions` FIRST, else legacy `payments`
  const { data: unifiedSession } = await service
    .from("checkout_sessions")
    .select("id, buyer_id, checkout_code")
    .eq("bill_code", billCode)
    .maybeSingle();

  let ownedCheckoutId: string | null = null;
  let ownedLegacyOrderId: string | null = null;
  let expectedRefCode = "";

  if (unifiedSession) {
    if (unifiedSession.buyer_id === eligibility.userId) {
      ownedCheckoutId = unifiedSession.id;
      expectedRefCode = unifiedSession.checkout_code;
    }
  } else {
    const { data: payRow } = await service
      .from("payments")
      .select("order_id")
      .eq("bill_code", billCode)
      .maybeSingle();

    if (payRow) {
      const { data: legacyOrder } = await supabase
        .from("orders")
        .select("id, order_code")
        .eq("id", payRow.order_id)
        .eq("buyer_id", eligibility.userId)
        .maybeSingle();
      if (legacyOrder) {
        ownedLegacyOrderId = legacyOrder.id;
        expectedRefCode = legacyOrder.order_code;
      }
    }
  }

  if (!ownedCheckoutId && !ownedLegacyOrderId) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto w-full max-w-[640px] px-4 py-12 sm:px-6">
          <section className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_2px_12px_rgba(20,18,26,0.04)] sm:p-9">
            <div className="flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#B42318]">
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-lg font-bold text-[#14121A]">
                  Payment bill not found for your account
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4A4656]">
                  We could not match this ToyyibPay reference to a checkout or
                  order on your account.
                </p>
                <Link
                  href="/orders"
                  className="bu-press mt-5 inline-flex min-h-11 items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63]"
                >
                  View My Orders
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // NEVER trust redirect query params (`status_id`); always verify server-to-server!
  const verification = await verifyAndReconcileBillPayment({
    billCode,
    expectedOrderCode: orderCodeParam || expectedRefCode,
  });

  // Load the owned checkout summary after server verification
  let referenceCode = expectedRefCode;
  let subtotalSen = 0;
  let discountSen = 0;
  let totalPaidSen = 0;
  let fpxFeeSen = 100;
  let paymentDeadline: string | null = null;
  let isPaid =
    verification.outcome === "confirmed_paid" ||
    verification.outcome === "already_paid";
  let isExpired =
    verification.outcome === "expired" ||
    verification.outcome === "late_payment_resolved";
  let isLateReview = verification.outcome === "late_payment_reconciliation";
  const isFailed = verification.outcome === "failed";

  let paidOrderCount = 0;
  let paidOrderRows: Array<{
    id: string;
    seller_id: string;
    collection_area_name: string | null;
  }> = [];

  if (ownedCheckoutId) {
    const [{ data: checkout }, { data: ordersData }] = await Promise.all([
      supabase
        .from("checkout_sessions")
        .select(
          "checkout_code,status,payment_status,paid_at,combined_subtotal_sen,discount_sen,fpx_fee_sen,total_paid_sen,payment_deadline"
        )
        .eq("id", ownedCheckoutId)
        .eq("buyer_id", eligibility.userId)
        .single(),
      supabase
        .from("orders")
        .select("id,seller_id,collection_area_name")
        .eq("checkout_session_id", ownedCheckoutId)
        .eq("buyer_id", eligibility.userId)
        .not("paid_at", "is", null),
    ]);
    if (checkout) {
      referenceCode = checkout.checkout_code;
      totalPaidSen = Number(checkout.total_paid_sen);
      fpxFeeSen = Number(checkout.fpx_fee_sen);
      discountSen = Math.max(0, Number(checkout.discount_sen ?? 0));
      subtotalSen = Number(
        checkout.combined_subtotal_sen ?? Math.max(0, totalPaidSen - fpxFeeSen)
      );
      paymentDeadline = checkout.payment_deadline;
      isPaid =
        checkout.status === "paid" &&
        checkout.payment_status === "paid" &&
        Boolean(checkout.paid_at);
      isLateReview =
        isLateReview || checkout.payment_status === "late_payment_review";
      isExpired = isExpired || checkout.status === "expired";
      paidOrderRows = (ordersData ?? []) as typeof paidOrderRows;
      paidOrderCount = paidOrderRows.length;
    } else {
      isPaid = false;
    }
  } else if (ownedLegacyOrderId) {
    const { data: order } = await service
      .from("orders")
      .select(
        "id,order_code,seller_id,status,paid_at,subtotal_sen,discount_sen,fpx_fee_sen,total_paid_sen,collection_area_name,payment_deadline"
      )
      .eq("id", ownedLegacyOrderId)
      .eq("buyer_id", eligibility.userId)
      .single();
    if (order) {
      referenceCode = order.order_code;
      totalPaidSen = Number(order.total_paid_sen);
      fpxFeeSen = Number(order.fpx_fee_sen);
      discountSen = Math.max(0, Number(order.discount_sen ?? 0));
      subtotalSen = Number(
        order.subtotal_sen ?? Math.max(0, totalPaidSen - fpxFeeSen)
      );
      paymentDeadline = order.payment_deadline;
      isExpired = isExpired || order.status === "expired";
      isPaid = isPaid && Boolean(order.paid_at);
      if (isPaid) {
        paidOrderRows = [
          {
            id: order.id,
            seller_id: order.seller_id,
            collection_area_name: order.collection_area_name,
          },
        ];
        paidOrderCount = 1;
      }
    } else {
      isPaid = false;
    }
  }

  // Verified Payment Successful view
  if (isPaid) {
    const orderIds = paidOrderRows.map((o) => o.id);
    const sellerCount = new Set(paidOrderRows.map((o) => o.seller_id)).size || 1;
    const collectionAreas = Array.from(
      new Set(
        paidOrderRows
          .map((o) => o.collection_area_name?.trim())
          .filter((a): a is string => Boolean(a))
      )
    );

    let hasPhysicalOrReady = false;
    let hasPreOrderFood = false;
    let hasService = false;

    if (orderIds.length > 0) {
      const { data: itemRows } = await supabase
        .from("order_items")
        .select("is_food,availability_mode,is_service")
        .in("order_id", orderIds);

      for (const item of (itemRows ?? []) as Array<{
        is_food?: boolean | null;
        availability_mode?: string | null;
        is_service?: boolean | null;
      }>) {
        if (item.is_service) {
          hasService = true;
        } else if (item.is_food && item.availability_mode === "pre_order") {
          hasPreOrderFood = true;
        } else {
          hasPhysicalOrReady = true;
        }
      }
    }

    const effectiveOrderCount = Math.max(1, paidOrderCount);
    const nextSteps = buildNextSteps({
      paidOrderCount: effectiveOrderCount,
      sellerCount,
      collectionAreas,
      hasPhysicalOrReady,
      hasPreOrderFood,
      hasService,
    });

    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto flex w-full max-w-[600px] flex-col justify-center px-4 py-10 sm:px-6 sm:py-14">
          <section
            aria-labelledby="payment-success-heading"
            className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_8px_30px_rgba(20,18,26,0.05)] sm:p-9"
          >
            {/* 1. Hero confirmation header */}
            <div className="flex flex-col items-center text-center">
              <span
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#DDF5F2] text-[#008386]"
                aria-hidden="true"
              >
                <CheckCircle2 className="h-9 w-9" strokeWidth={2.1} />
              </span>

              <h1
                id="payment-success-heading"
                className="mt-5 text-[26px] font-bold tracking-[-0.025em] text-[#14121A] sm:text-[30px]"
              >
                Payment successful!
              </h1>
              <p className="mt-1.5 max-w-[44ch] text-sm leading-relaxed text-[#4A4656]">
                Your payment has been verified and{" "}
                {effectiveOrderCount === 1
                  ? "your order is now in progress."
                  : `all ${effectiveOrderCount} orders are now in progress.`}
              </p>

              {/* Prominent Total Paid */}
              <div className="mt-6">
                <p className="text-xs font-medium text-[#6B6779]">Total paid</p>
                <p className="tabular-price mt-0.5 text-[34px] font-extrabold leading-tight tracking-[-0.03em] text-[#14121A] sm:text-[38px]">
                  {formatSenToRm(totalPaidSen)}
                </p>
              </div>
            </div>

            {/* 2. Soft neutral transaction summary */}
            <dl className="mt-7 space-y-2.5 rounded-2xl bg-[#F7F7F9] px-5 py-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#6B6779]">
                  {ownedCheckoutId ? "Checkout Reference" : "Order Reference"}
                </dt>
                <dd className="font-mono text-[13px] font-semibold text-[#14121A]">
                  #{referenceCode}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#6B6779]">Payment Method</dt>
                <dd className="font-medium text-[#14121A]">
                  FPX Online Banking
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#6B6779]">Orders</dt>
                <dd className="font-medium text-[#14121A]">
                  {effectiveOrderCount}{" "}
                  {effectiveOrderCount === 1 ? "order" : "orders"}
                  {sellerCount > 1 ? ` · ${sellerCount} sellers` : ""}
                </dd>
              </div>

              <div className="my-1 border-t border-[#E2E0EB]" />

              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#6B6779]">Subtotal</dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
                  {formatSenToRm(subtotalSen)}
                </dd>
              </div>

              {discountSen > 0 ? (
                <div className="flex items-center justify-between gap-3 text-[#008386]">
                  <dt className="font-medium">Rewards Coupon</dt>
                  <dd className="tabular-price shrink-0 whitespace-nowrap font-bold">
                    - {formatSenToRm(discountSen)}
                  </dd>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#6B6779]">FPX Fee</dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
                  {formatSenToRm(fpxFeeSen)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <dt className="font-semibold text-[#14121A]">Total Paid</dt>
                <dd className="tabular-price font-bold text-[#4E2A84]">
                  {formatSenToRm(totalPaidSen)}
                </dd>
              </div>
            </dl>

            {/* 3. Contextual "What's next?" guidance */}
            <div className="mt-6">
              <h2 className="text-sm font-semibold text-[#14121A]">
                What&apos;s next?
              </h2>
              <ul className="mt-2.5 space-y-2.5">
                {nextSteps.map((step, idx) => {
                  const Icon =
                    step.icon === "store"
                      ? Store
                      : step.icon === "food"
                        ? Utensils
                        : step.icon === "service"
                          ? Wrench
                          : MapPin;
                  return (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-[#4A4656]"
                    >
                      <span
                        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#EDE5F6] text-[#4E2A84]"
                        aria-hidden="true"
                      >
                        <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                      </span>
                      <span>{step.text}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* 4. Primary & Secondary CTAs */}
            <div className="mt-7 flex flex-col gap-2.5">
              <Link
                href="/orders"
                className="bu-press inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <span>View My Orders</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/marketplace"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#CFCBD9] hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                Continue Shopping
              </Link>
            </div>

            {/* 5. Subtle verification & sandbox footer */}
            <p className="mt-6 flex items-center justify-center gap-1.5 border-t border-[#ECEAF3] pt-4 text-center text-[11.5px] text-[#6B6779]">
              <ShieldCheck
                className="h-3.5 w-3.5 shrink-0 text-[#008386]"
                aria-hidden="true"
              />
              <span>
                Server-verified via ToyyibPay FPX · Sandbox simulation mode
              </span>
            </p>
          </section>
        </div>
      </div>
    );
  }

  // Non-paid states (Under review, Failed/Cancelled, Expired, Verifying) — preserved strictly
  const deadlineLabel = formatDeadlineMyt(paymentDeadline);

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[720px] px-4 py-10 sm:px-6 lg:py-14">
        <section className="overflow-hidden rounded-[24px] border border-[#E2E0EB] bg-white shadow-[0_2px_12px_rgba(20,18,26,0.04)]">
          <div className="border-b border-[#ECEAF3] px-6 py-6 sm:px-8">
            <div className="flex items-start gap-3.5">
              {isLateReview ? (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FEF3E6] text-[#B54708]">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </span>
              ) : isFailed || isExpired ? (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#B42318]">
                  <XCircle className="h-5 w-5" aria-hidden="true" />
                </span>
              ) : (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#EDE5F6] text-[#4E2A84]">
                  <Clock className="h-5 w-5" aria-hidden="true" />
                </span>
              )}

              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-bold tracking-[-0.02em] text-[#14121A] sm:text-2xl">
                  {isLateReview
                    ? "Payment under review"
                    : isFailed
                      ? "Payment failed or cancelled"
                      : isExpired
                        ? "Payment expired"
                        : "Verifying payment with bank"}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4A4656]">
                  {isLateReview ? LATE_PAYMENT_GUIDANCE : verification.message}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-5 px-6 py-6 sm:px-8">
            <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-[#F7F7F9] p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-[#6B6779]">
                  {ownedCheckoutId ? "Checkout Reference" : "Order Code"}
                </dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#14121A]">
                  #{referenceCode}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[#6B6779]">
                  Checkout amount
                </dt>
                <dd className="tabular-price mt-0.5 font-bold text-[#14121A]">
                  {formatSenToRm(totalPaidSen)}
                  <span className="ml-1.5 text-xs font-normal text-[#6B6779]">
                    (incl. {formatSenToRm(fpxFeeSen)} FPX)
                  </span>
                </dd>
              </div>
            </dl>

            {isFailed && !isExpired ? (
              <div className="rounded-xl border border-[#F6D5B0] bg-[#FEF3E6] p-4 text-xs text-[#B54708]">
                <p className="font-semibold">
                  Retry note (ToyyibPay FPX cooldown)
                </p>
                <p className="mt-1 leading-relaxed">
                  ToyyibPay may enforce a short (~10 minute) cooldown after a
                  declined FPX attempt on the same bill.
                  {deadlineLabel
                    ? ` Your stock reservation stays held until ${deadlineLabel} MYT.`
                    : ""}{" "}
                  You can retry from My Orders before expiry.
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 border-t border-[#ECEAF3] pt-5">
              <Link
                href="/orders"
                className="bu-press inline-flex min-h-11 items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63]"
              >
                View My Orders
              </Link>
              {!isExpired && !isLateReview ? (
                <Link
                  href={`/orders/return?billcode=${encodeURIComponent(billCode)}&order_id=${encodeURIComponent(referenceCode)}`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 py-2.5 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Re-check Status</span>
                </Link>
              ) : null}
            </div>

            <p className="flex items-center gap-1.5 text-[11.5px] text-[#6B6779]">
              <ShieldCheck
                className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>
                ToyyibPay Sandbox FPX · Server-side verification required before
                confirmation
              </span>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
