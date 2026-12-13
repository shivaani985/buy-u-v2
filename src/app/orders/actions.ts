"use server";

import { revalidatePath } from "next/cache";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { getBuyerOrdersData } from "@/lib/orders/data";
import {
  formatCollectionNotStartedMessage,
  getPreorderCollectionStart,
  isBeforePreorderCollectionStart,
  isBlockingRefundStatus,
  isUnpaidOrderCancellable,
  isValidPickupPinFormat,
} from "@/lib/orders/lifecycle";
import {
  checkToyyibPayFinalNonpayment,
  releaseReservedCouponIfNonpaymentConclusive,
  verifyAndReconcileBillPayment,
} from "@/lib/payments/toyyibpay-server";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VerifyPickupPinResult {
  ok: boolean;
  outcome:
    | "completed"
    | "handed_over"
    | "already_handed_over"
    | "already_completed"
    | "invalid_pin"
    | "invalid_pin_format"
    | "locked"
    | "invalid_status"
    | "order_disputed"
    | "payment_unverified"
    | "pin_unavailable"
    | "collection_not_started"
    | "error";
  message: string;
  handedOverAt?: string | null;
  failedAttempts?: number;
  attemptsRemaining?: number;
  lockedUntil?: string | null;
}

export interface ConfirmReceiptResult {
  ok: boolean;
  outcome:
    | "completed"
    | "already_completed"
    | "invalid_status"
    | "order_disputed"
    | "payment_unverified"
    | "collection_not_started"
    | "error";
  message: string;
  completedAt?: string | null;
}

function formatLockTimeMyt(iso: string | null | undefined): string {
  if (!iso) return "15 minutes";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "15 minutes";
  return new Intl.DateTimeFormat("en-MY", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(d);
}

async function readOrderPreorderCollectionStart(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  orderId: string
): Promise<string | null> {
  const { data } = await supabase
    .from("order_items")
    .select("is_food,availability_mode,pickup_window_start")
    .eq("order_id", orderId);
  return getPreorderCollectionStart(
    ((data ?? []) as Array<{
      is_food?: boolean | null;
      availability_mode?: string | null;
      pickup_window_start?: string | null;
    }>).map((row) => ({
      isFood: row.is_food,
      availabilityMode: row.availability_mode,
      pickupWindowStart: row.pickup_window_start,
    }))
  );
}

/**
 * Seller-only atomic Pickup PIN verification (`paid` -> `handed_over`).
 * Never logs or returns the buyer's PIN.
 */
// LOGIC: PICKUP PIN VERIFY — Seller verifies buyer's 6-digit pickup PIN to complete handover
export async function verifySellerPickupPinAction(
  orderId: string,
  pin: string
): Promise<VerifyPickupPinResult> {
  if (!UUID_RE.test(orderId)) {
    return { ok: false, outcome: "error", message: "Invalid order reference." };
  }

  const cleanPin = (pin ?? "").trim();
  if (!isValidPickupPinFormat(cleanPin)) {
    return {
      ok: false,
      outcome: "invalid_pin_format",
      message: "Enter the buyer's exact 6-digit completion PIN.",
    };
  }

  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);
  if (!eligibility.eligible) {
    return {
      ok: false,
      outcome: "error",
      message: eligibility.reason || "Seller verification required.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      outcome: "error",
      message: "Database connection unavailable right now.",
    };
  }

  const collectionStart = await readOrderPreorderCollectionStart(supabase, orderId);
  if (isBeforePreorderCollectionStart(collectionStart)) {
    return {
      ok: false,
      outcome: "collection_not_started",
      message: formatCollectionNotStartedMessage(collectionStart),
    };
  }

  const { data, error } = await supabase.rpc("verify_order_pickup_pin_atomic", {
    p_order_id: orderId,
    p_pin: cleanPin,
  });

  if (error) {
    if (error.code === "42501" || error.message.includes("FORBIDDEN")) {
      return {
        ok: false,
        outcome: "error",
        message: "Only the seller of this order can verify handover.",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return { ok: false, outcome: "error", message: "Order not found." };
    }
    return {
      ok: false,
      outcome: "error",
      message: "Could not verify the completion PIN right now. Please try again.",
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        outcome: VerifyPickupPinResult["outcome"];
        handed_over_at: string | null;
        failed_attempts: number;
        attempts_remaining: number;
        locked_until: string | null;
      }
    | undefined;

  if (!row) {
    return {
      ok: false,
      outcome: "error",
      message: "Unexpected response while verifying PIN.",
    };
  }

  revalidatePath("/seller/orders");
  revalidatePath("/seller");
  revalidatePath("/orders");
  revalidatePath(`/orders/${orderId}`);
  revalidatePath(`/seller/orders/${orderId}`);

  switch (row.outcome) {
    case "completed":
      return { ok: true, outcome: "completed", message: "Order completed. Buyer protection has started." };
    case "handed_over":
      return {
        ok: true,
        outcome: "handed_over",
        handedOverAt: row.handed_over_at,
        failedAttempts: 0,
        attemptsRemaining: 5,
        lockedUntil: null,
        message:
          "Handover verified! Waiting for the buyer to confirm receipt.",
      };
    case "already_handed_over":
      return {
        ok: true,
        outcome: "already_handed_over",
        handedOverAt: row.handed_over_at,
        message: "This order was already handed over.",
      };
    case "already_completed":
      return {
        ok: true,
        outcome: "already_completed",
        handedOverAt: row.handed_over_at,
        message: "This order is already completed.",
      };
    case "invalid_pin":
      return {
        ok: false,
        outcome: "invalid_pin",
        failedAttempts: row.failed_attempts,
        attemptsRemaining: row.attempts_remaining,
        lockedUntil: null,
        message: `Incorrect PIN. ${row.attempts_remaining} ${
          row.attempts_remaining === 1 ? "attempt" : "attempts"
        } remaining before a 15-minute lockout.`,
      };
    case "locked":
      return {
        ok: false,
        outcome: "locked",
        failedAttempts: row.failed_attempts,
        attemptsRemaining: 0,
        lockedUntil: row.locked_until,
        message: `Too many incorrect PIN attempts. Try again after ${formatLockTimeMyt(
          row.locked_until
        )} MYT.`,
      };
    case "order_disputed":
      return {
        ok: false,
        outcome: "order_disputed",
        message: "This order has an active dispute and cannot be completed.",
      };
    case "payment_unverified":
      return {
        ok: false,
        outcome: "payment_unverified",
        message: "Payment for this order is not verified yet.",
      };
    case "invalid_status":
      return {
        ok: false,
        outcome: "invalid_status",
        message: "This order is not eligible for completion.",
      };
    case "collection_not_started":
      return {
        ok: false,
        outcome: "collection_not_started",
        message: formatCollectionNotStartedMessage(collectionStart),
      };
    case "pin_unavailable":
      return {
        ok: false,
        outcome: "pin_unavailable",
        message: "No active completion PIN is available for this order.",
      };
    default:
      return {
        ok: false,
        outcome: "error",
        message: "Enter the buyer's exact 6-digit completion PIN.",
      };
  }
}

/**
 * Buyer-only atomic receipt confirmation (`handed_over` -> `completed`).
 */
export async function confirmOrderReceiptAction(
  orderId: string
): Promise<ConfirmReceiptResult> {
  if (!UUID_RE.test(orderId)) {
    return { ok: false, outcome: "error", message: "Invalid order reference." };
  }

  const session = await getSessionSummary();
  const eligibility = evaluateBuyerEligibility(session);
  if (!eligibility.eligible) {
    return {
      ok: false,
      outcome: "error",
      message: eligibility.reason || "Sign in with your UMS account first.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      outcome: "error",
      message: "Database connection unavailable right now.",
    };
  }

  const collectionStart = await readOrderPreorderCollectionStart(supabase, orderId);
  if (isBeforePreorderCollectionStart(collectionStart)) {
    return {
      ok: false,
      outcome: "collection_not_started",
      message: formatCollectionNotStartedMessage(collectionStart),
    };
  }

  const { data, error } = await supabase.rpc(
    "confirm_buyer_order_receipt_atomic",
    { p_order_id: orderId }
  );

  if (error) {
    if (error.code === "42501" || error.message.includes("FORBIDDEN")) {
      return {
        ok: false,
        outcome: "error",
        message: "Only the buyer of this order can confirm receipt.",
      };
    }
    if (error.message.includes("ORDER_NOT_FOUND")) {
      return { ok: false, outcome: "error", message: "Order not found." };
    }
    return {
      ok: false,
      outcome: "error",
      message: "Could not confirm receipt right now. Please try again.",
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        outcome: ConfirmReceiptResult["outcome"];
        completed_at: string | null;
      }
    | undefined;

  if (!row) {
    return {
      ok: false,
      outcome: "error",
      message: "Unexpected response while confirming receipt.",
    };
  }

  revalidatePath("/orders");
  revalidatePath(`/orders/${orderId}`);
  revalidatePath(`/seller/orders/${orderId}`);
  revalidatePath("/seller/orders");
  revalidatePath("/seller");

  switch (row.outcome) {
    case "completed":
      return {
        ok: true,
        outcome: "completed",
        completedAt: row.completed_at,
        message:
          "Receipt confirmed. Your order is complete and buyer protection has started.",
      };
    case "already_completed":
      return {
        ok: true,
        outcome: "already_completed",
        completedAt: row.completed_at,
        message: "This order was already confirmed as completed.",
      };
    case "order_disputed":
      return {
        ok: false,
        outcome: "order_disputed",
        message: "This order has an active dispute and cannot be completed.",
      };
    case "payment_unverified":
      return {
        ok: false,
        outcome: "payment_unverified",
        message: "Payment for this order could not be verified.",
      };
    case "collection_not_started":
      return {
        ok: false,
        outcome: "collection_not_started",
        message: formatCollectionNotStartedMessage(collectionStart),
      };
    case "invalid_status":
      return {
        ok: false,
        outcome: "invalid_status",
        message:
          "Receipt can only be confirmed after the seller verifies your pickup PIN.",
      };
    default:
      return {
        ok: false,
        outcome: "error",
        message: "Could not confirm receipt for this order.",
      };
  }
}

/** Explicit capability, rather than inferring the backend from an order status. */
export async function getOrderCompletionMode(): Promise<"unified" | "legacy" | "unavailable"> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return "unavailable";
  const { data, error } = await supabase.rpc("get_order_completion_mode");
  if (!error && data === "unified_pin_v1") return "unified";
  return error?.code === "PGRST202" || error?.code === "42883" ? "legacy" : "unavailable";
}

// LOGIC: PICKUP PIN REVEAL — Buyer acknowledges receipt to reveal their 6-digit completion PIN
export async function revealOrderCompletionPinAction(orderId: string, acknowledged: boolean) {
  const unavailable = { pin: null, error: "The completion PIN is unavailable for this order." };
  if (!UUID_RE.test(orderId) || acknowledged !== true) return unavailable;
  const session = await getSessionSummary();
  if (!evaluateBuyerEligibility(session).eligible) return unavailable;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return unavailable;

  const collectionStart = await readOrderPreorderCollectionStart(supabase, orderId);
  if (isBeforePreorderCollectionStart(collectionStart)) {
    return { pin: null, error: formatCollectionNotStartedMessage(collectionStart) };
  }

  const { data, error } = await supabase.rpc("reveal_order_completion_pin", {
    p_order_id: orderId, p_acknowledged: true,
  });
  if (!error) return typeof data === "string" && isValidPickupPinFormat(data) ? { pin: data } : unavailable;
  if (error.message?.includes("COLLECTION_NOT_STARTED")) {
    return { pin: null, error: formatCollectionNotStartedMessage(collectionStart) };
  }
  if (error.code !== "PGRST202" && error.code !== "42883") return unavailable;

  // The legacy RPC still checks buyer ownership and the paid status. This
  // branch also checks payment proof and financial holds for older databases.
  const { orders } = await getBuyerOrdersData(session, { orderId });
  const order = orders[0];
  if (!order || order.status !== "paid" || !order.paymentVerified ||
      ["open", "under_review"].includes(order.dispute?.status ?? "") ||
      ["pending_execution", "failed"].includes(order.dispute?.refundExecutionStatus ?? "") ||
      isBlockingRefundStatus(order.refund?.status)) return unavailable;

  const legacy = await supabase.rpc("get_buyer_order_pickup_pins", { p_order_ids: [orderId] });
  const pin = legacy.data?.find((row: { order_id: string }) => row.order_id === orderId)?.pickup_pin;
  return typeof pin === "string" && isValidPickupPinFormat(pin) ? { pin } : unavailable;
}

export interface CancelUnpaidOrderResult {
  ok: boolean;
  outcome:
    | "cancelled"
    | "already_cancelled"
    | "already_expired"
    | "already_paid"
    | "late_payment_review"
    | "not_cancellable"
    | "migration_required"
    | "error";
  message: string;
  checkoutSessionId?: string | null;
  cancelledOrderIds?: string[];
}

/**
 * Buyer-only unpaid order/checkout cancellation:
 *  1. Verifies buyer ownership & To Pay eligibility.
 *  2. Checks ToyyibPay Sandbox payment status server-side first when a bill exists
 *     (fail-closed if unavailable; stops cancellation & confirms paid/review).
 *  3. Executes `cancel_unpaid_order_or_checkout_atomic` to cancel the entire
 *     shared checkout (or single legacy order) and release reserved inventory once.
 */
export async function cancelUnpaidOrderAction(input: {
  checkoutSessionId?: string;
  orderId?: string;
}): Promise<CancelUnpaidOrderResult> {
  const checkoutSessionId = (input.checkoutSessionId ?? "").trim() || null;
  const orderId = (input.orderId ?? "").trim() || null;

  if (
    (!checkoutSessionId && !orderId) ||
    (checkoutSessionId && !UUID_RE.test(checkoutSessionId)) ||
    (orderId && !UUID_RE.test(orderId))
  ) {
    return {
      ok: false,
      outcome: "error",
      message: "Invalid order or checkout reference.",
    };
  }

  const session = await getSessionSummary();
  const eligibility = evaluateBuyerEligibility(session);
  if (!eligibility.eligible || !eligibility.userId) {
    return {
      ok: false,
      outcome: "error",
      message: eligibility.reason || "Sign in with your verified UMS account to cancel orders.",
    };
  }

  const service = getServerServiceClient();
  if (!service) {
    return {
      ok: false,
      outcome: "error",
      message: "Cancellation service unavailable right now.",
    };
  }

  const buyerId = eligibility.userId;
  let targetSessionId = checkoutSessionId;
  let targetOrderIds: string[] = [];
  let expectedCode: string | null = null;
  let billCode: string | null = null;
  let billState: string | null = null;
  let status = "";
  let paymentStatus: string | null = null;
  let paymentDeadline: string | null = null;
  let paidAt: string | null = null;

  if (!targetSessionId && orderId) {
    const { data: ord } = await service
      .from("orders")
      .select("id,buyer_id,checkout_session_id,order_code,status,payment_deadline,paid_at")
      .eq("id", orderId)
      .maybeSingle();

    if (!ord || ord.buyer_id !== buyerId) {
      return { ok: false, outcome: "error", message: "Order not found." };
    }

    if (ord.checkout_session_id) {
      targetSessionId = ord.checkout_session_id;
    } else {
      targetOrderIds = [ord.id];
      expectedCode = ord.order_code;
      status = ord.status;
      paymentDeadline = ord.payment_deadline;
      paidAt = ord.paid_at;

      const { data: pays } = await service
        .from("payments")
        .select("bill_code,status,verified_at,bill_creation_state")
        .eq("order_id", ord.id)
        .order("created_at", { ascending: false })
        .limit(5);

      const paidPay = (pays ?? []).find((p) => p.status === "paid" || p.verified_at);
      const reviewPay = (pays ?? []).find((p) => p.status === "late_payment_review");
      const creatingPay = (pays ?? []).find((p) => p.bill_creation_state === "creating");
      const ambiguousPay = (pays ?? []).find(
        (p) =>
          p.bill_creation_state === "ambiguous" ||
          (Boolean(p.bill_creation_state) &&
            !["not_started", "failed", "ready", "creating"].includes(p.bill_creation_state!))
      );
      const readyPay = (pays ?? []).find(
        (p) =>
          (!p.bill_creation_state || p.bill_creation_state === "ready") &&
          p.bill_code &&
          !p.bill_code.startsWith("creating:")
      );
      const latestPay = (pays ?? [])[0];
      billCode = readyPay?.bill_code ?? null;
      billState = creatingPay
        ? "creating"
        : ambiguousPay
          ? "ambiguous"
          : (readyPay?.bill_creation_state ?? latestPay?.bill_creation_state ?? null);
      paymentStatus = reviewPay
        ? "late_payment_review"
        : paidPay
          ? "paid"
          : (readyPay?.status ?? latestPay?.status ?? null);
    }
  }

  if (targetSessionId) {
    const [{ data: cs }, { data: children }] = await Promise.all([
      service
        .from("checkout_sessions")
        .select(
          "id,buyer_id,checkout_code,status,payment_status,payment_deadline,paid_at,bill_code,bill_creation_state"
        )
        .eq("id", targetSessionId)
        .maybeSingle(),
      service
        .from("orders")
        .select("id,status,paid_at")
        .eq("checkout_session_id", targetSessionId),
    ]);

    if (!cs || cs.buyer_id !== buyerId) {
      return { ok: false, outcome: "error", message: "Checkout session not found." };
    }

    targetOrderIds = (children ?? []).map((c) => c.id);
    expectedCode = cs.checkout_code;
    billCode =
      cs.bill_creation_state === "ready" &&
      cs.bill_code &&
      !cs.bill_code.startsWith("creating:")
        ? cs.bill_code
        : null;
    billState = cs.bill_creation_state;
    status = cs.status;
    paymentStatus = cs.payment_status;
    paymentDeadline = cs.payment_deadline;
    paidAt = cs.paid_at ?? (children ?? []).find((c) => c.paid_at)?.paid_at ?? null;
  }

  // Check active disputes or blocking refunds on target orders
  let hasFinancialIssue = false;
  let refundStatus: string | null = null;
  if (targetOrderIds.length > 0) {
    const [{ data: disputes }, { data: refunds }] = await Promise.all([
      service.from("order_disputes").select("id").in("order_id", targetOrderIds).limit(1),
      service.from("order_refunds").select("status").in("order_id", targetOrderIds).limit(5),
    ]);
    hasFinancialIssue = (disputes?.length ?? 0) > 0;
    refundStatus = (refunds ?? []).find((r) => isBlockingRefundStatus(r.status))?.status ?? null;
  }

  const nowMs = Date.now();
  if (["cancelled", "canceled"].includes(status.toLowerCase())) {
    revalidatePath("/orders");
    return {
      ok: true,
      outcome: "already_cancelled",
      checkoutSessionId: targetSessionId,
      cancelledOrderIds: targetOrderIds,
      message: "This order has already been cancelled.",
    };
  }

  if (paymentStatus === "late_payment_review") {
    return {
      ok: false,
      outcome: "late_payment_review",
      message: "Payment is under verification review and cannot be cancelled.",
    };
  }

  if (
    paidAt ||
    paymentStatus === "paid" ||
    ["paid", "ready_for_pickup", "handed_over", "completed"].includes(status.toLowerCase())
  ) {
    return {
      ok: false,
      outcome: "already_paid",
      message: "Payment has already been confirmed for this order.",
    };
  }

  if (
    status.toLowerCase() === "expired"
  ) {
    return {
      ok: false,
      outcome: "already_expired",
      message: "This payment window has already expired.",
    };
  }

  if (
    !isUnpaidOrderCancellable(
      { status, paymentStatus, paymentDeadline, paidAt, hasFinancialIssue, refundStatus },
      nowMs
    )
  ) {
    return {
      ok: false,
      outcome: "not_cancellable",
      message: "Only eligible unpaid orders under To Pay can be cancelled.",
    };
  }

  if (billState === "creating") {
    return {
      ok: false,
      outcome: "error",
      message: "Payment initialisation is in progress or awaiting verification. Please refresh My Orders before cancelling.",
    };
  }

  if (
    billState === "ambiguous" ||
    (billState && !["not_started", "failed", "ready"].includes(billState))
  ) {
    return {
      ok: false,
      outcome: "error",
      message: "A previous payment bill request has an uncertain status. Please refresh My Orders before cancelling.",
    };
  }

  let providerProof: Extract<Awaited<ReturnType<typeof checkToyyibPayFinalNonpayment>>, { conclusive: true }> | undefined;
  if (billCode) {
    if (!expectedCode) return { ok: false, outcome: "error", message: "The payment reference could not be verified." };
    let verifyRes = await verifyAndReconcileBillPayment({
      billCode,
      expectedOrderCode: expectedCode,
    });
    if (verifyRes.ok && ["pending", "expired", "failed"].includes(verifyRes.outcome)) {
      const finality = await checkToyyibPayFinalNonpayment({ billCode, checkoutCode: expectedCode });
      if (finality.conclusive) providerProof = finality;
      else if (finality.paidSeen) verifyRes = await verifyAndReconcileBillPayment({ billCode, expectedOrderCode: expectedCode });
    }

    if (
      verifyRes.outcome === "confirmed_paid" ||
      verifyRes.outcome === "already_paid"
    ) {
      revalidatePath("/orders");
      revalidatePath("/seller/orders");
      return {
        ok: false,
        outcome: "already_paid",
        message: "Payment was already received for this order — cancellation stopped.",
      };
    }

    if (verifyRes.outcome === "late_payment_reconciliation") {
      revalidatePath("/orders");
      revalidatePath("/seller/orders");
      return {
        ok: false,
        outcome: "late_payment_review",
        message: "Payment is under verification review and cannot be cancelled.",
      };
    }

    if (verifyRes.outcome === "late_payment_resolved") {
      revalidatePath("/orders");
      revalidatePath("/seller/orders");
      return {
        ok: false,
        outcome: "already_expired",
        message: "This checkout's late payment has already been resolved and refunded.",
      };
    }

    if (!verifyRes.ok || !providerProof) {
      return {
        ok: false,
        outcome: "error",
        message: "Payment finality is still unconfirmed. Your reservation remains held.",
      };
    }
  }

  const { data: rpcRow, error: rpcErr } = await service.rpc(
    "cancel_unpaid_order_or_checkout_atomic",
    {
      p_buyer_id: buyerId,
      p_checkout_session_id: targetSessionId,
      p_order_id: targetSessionId ? null : orderId,
      p_expected_bill_code: billCode,
      p_provider_checked_at: providerProof?.checkedAt ?? null,
    }
  );

  if (rpcErr) {
    const msg = rpcErr.message ?? "";
    const code = rpcErr.code ?? "";
    if (
      code === "PGRST202" ||
      code === "42883" ||
      /cancel_unpaid_order_or_checkout_atomic/i.test(msg)
    ) {
      return {
        ok: false,
        outcome: "migration_required",
        message:
          "Order cancellation requires applying docs/sql/phase-10-unpaid-order-cancellation.sql on Supabase first.",
      };
    }
    if (msg.includes("ORDER_ALREADY_PAID")) {
      return {
        ok: false,
        outcome: "already_paid",
        message: "Payment was confirmed for this order — cancellation stopped.",
      };
    }
    if (msg.includes("PAYMENT_UNDER_REVIEW")) {
      return {
        ok: false,
        outcome: "late_payment_review",
        message: "Payment is under verification review and cannot be cancelled.",
      };
    }
    if (msg.includes("BILL_CREATION_IN_PROGRESS")) {
      return {
        ok: false,
        outcome: "error",
        message: "Payment initialisation is in progress or awaiting verification. Please refresh My Orders and try again.",
      };
    }
    if (msg.includes("BILL_STATE_AMBIGUOUS")) {
      return {
        ok: false,
        outcome: "error",
        message: "A previous payment bill request has an uncertain status. Please refresh My Orders before cancelling.",
      };
    }
    if (msg.includes("NONPAYMENT_NOT_CONCLUSIVE") || msg.includes("BILL_STATE_CHANGED")) {
      revalidatePath("/orders");
      return {
        ok: false,
        outcome: "error",
        message: "Payment bill status changed while verifying. Please refresh My Orders and try again.",
      };
    }
    if (
      code === "42501" ||
      msg.includes("FORBIDDEN") ||
      msg.includes("UNAUTHORIZED")
    ) {
      return {
        ok: false,
        outcome: "error",
        message: "Only the verified buyer can cancel this order.",
      };
    }
    if (msg.includes("ORDER_NOT_CANCELLABLE")) {
      return {
        ok: false,
        outcome: "not_cancellable",
        message: "This order can no longer be cancelled.",
      };
    }
    return {
      ok: false,
      outcome: "error",
      message: "Could not cancel this order right now. Please try again.",
    };
  }

  const row = (Array.isArray(rpcRow) ? rpcRow[0] : rpcRow) as
    | {
        outcome: "cancelled" | "already_cancelled" | "already_expired";
        checkout_session_id: string | null;
        order_ids: string[] | null;
      }
    | undefined;

  if (row?.outcome === "cancelled" && targetSessionId && expectedCode) {
    await releaseReservedCouponIfNonpaymentConclusive({
      checkoutSessionId: targetSessionId,
      checkoutCode: expectedCode,
      billCode,
      billState,
      paymentDeadline,
      providerProof,
    });
  }

  revalidatePath("/orders");
  revalidatePath("/rewards");
  revalidatePath("/seller/orders");
  revalidatePath("/seller");
  revalidatePath("/marketplace");
  revalidatePath("/cart");
  revalidatePath("/messages");
  if (targetSessionId) revalidatePath(`/orders/checkout/${targetSessionId}`);
  for (const id of row?.order_ids ?? targetOrderIds) {
    revalidatePath(`/orders/${id}`);
  }

  if (row?.outcome === "already_expired") {
    return {
      ok: false,
      outcome: "already_expired",
      message: "This payment window has already expired.",
    };
  }

  if (row?.outcome === "already_cancelled") {
    return {
      ok: true,
      outcome: "already_cancelled",
      checkoutSessionId: row.checkout_session_id,
      cancelledOrderIds: row.order_ids ?? targetOrderIds,
      message: "This order was already cancelled.",
    };
  }

  return {
    ok: true,
    outcome: "cancelled",
    checkoutSessionId: row?.checkout_session_id ?? targetSessionId,
    cancelledOrderIds: row?.order_ids ?? targetOrderIds,
    message: targetSessionId && (row?.order_ids?.length ?? 0) > 1
      ? "Shared checkout cancelled and reserved items released."
      : "Order cancelled and reserved items released.",
  };
}
