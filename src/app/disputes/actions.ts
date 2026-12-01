"use server";

import { revalidatePath } from "next/cache";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import type { AdminDisputeResolution } from "@/lib/disputes/data";
import {
  isDisputeEvidencePathOwned,
  isValidDisputeReasonCode,
  isValidResolutionExplanation,
  isValidUuid,
  MAX_DISPUTE_EVIDENCE_FILES,
  type DisputeResolutionType,
} from "@/lib/disputes/validation";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";

export interface OpenDisputeResult {
  ok: boolean;
  disputeCode?: string;
  message: string;
}

export interface SellerDisputeResponseResult {
  ok: boolean;
  message: string;
}

export interface AdminDisputeActionResult {
  ok: boolean;
  message: string;
}

function mapDisputeRpcError(message: string): string {
  if (message.includes("DISPUTE_REVIEW_REQUIRED")) {
    return "Mark this dispute Under Review before recording a resolution.";
  }
  if (message.includes("INVALID_RESOLUTION_EXPLANATION")) {
    return "Enter a resolution explanation between 20 and 2,000 characters.";
  }
  if (message.includes("FORBIDDEN_BUYER_ONLY")) {
    return "Only the buyer of this order can open a dispute.";
  }
  if (message.includes("FORBIDDEN_SELLER_ONLY")) {
    return "Only the seller of this order can respond to this dispute.";
  }
  if (message.includes("FORBIDDEN_ORDER_PARTICIPANT") || message.includes("FORBIDDEN_DISPUTE_RESPONSE")) {
    return "Your account cannot take this action on the dispute.";
  }
  if (message.includes("DISPUTE_COLLECTION_WINDOW")) {
    return "This reason is unavailable until the required collection time.";
  }
  if (message.includes("COLLECTION_NOT_STARTED")) {
    return "Administrative completion is available when the purchased collection window starts.";
  }
  if (message.includes("ADMIN_COMPLETION_AUTHORIZATION_REQUIRED")) {
    return "Confirm administrative completion before recording this decision.";
  }
  if (message.includes("ORDER_FINALLY_SETTLED")) return "This order has been finally settled.";
  if (message.includes("INVALID_CUSTOM_DISPUTE_REASON")) {
    return "Specify a reason in up to 200 characters.";
  }
  if (message.includes("FORBIDDEN_ADMIN_ONLY")) {
    return "Active administrator privileges are required.";
  }
  if (message.includes("DISPUTE_ALREADY_ACTIVE")) {
    return "An active dispute or pending refund is already open for this order.";
  }
  if (message.includes("ORDER_NOT_DISPUTABLE")) {
    return "This order is not eligible for a dispute.";
  }
  if (message.includes("PAYMENT_UNVERIFIED")) {
    return "Only verified paid orders can be disputed.";
  }
  if (message.includes("DISPUTE_WINDOW_EXPIRED")) {
    return "The buyer protection window recorded for this order has ended.";
  }
  if (message.includes("FUNDS_ALREADY_DISBURSED")) {
    return "Funds for this completed order have already been disbursed and cannot be automatically frozen.";
  }
  if (message.includes("INVALID_DISPUTE_DESCRIPTION")) {
    return "Please provide a detailed description (20 to 2,000 characters).";
  }
  if (message.includes("INVALID_SELLER_RESPONSE")) {
    return "Please provide a clear explanation (10 to 2,000 characters).";
  }
  if (message.includes("TOO_MANY_EVIDENCE_FILES")) {
    return "You can attach up to 5 supporting images.";
  }
  if (message.includes("EVIDENCE_OBJECT_NOT_FOUND")) {
    return "One or more evidence images were not found in private storage. Please re-upload.";
  }
  if (message.includes("ORDER_NOT_DISPUTED")) {
    return "This order is not currently in a disputed state.";
  }
  if (message.includes("ORDER_ALREADY_REFUNDED")) {
    return "No refundable balance remains on this order.";
  }
  if (message.includes("INVALID_EVIDENCE_PATH")) {
    return "One or more evidence files are invalid or unauthorized.";
  }
  if (message.includes("DISPUTE_ALREADY_RESOLVED")) {
    return "This dispute has already been resolved.";
  }
  if (message.includes("INVALID_PARTIAL_REFUND_AMOUNT")) {
    return "Partial refund must be greater than RM 0.00 and less than the order subtotal.";
  }
  return "Could not process this dispute action right now. Please try again.";
}

export async function openOrderDisputeAction(input: {
  orderId: string;
  reasonCode: string;
  customReason?: string;
  description: string;
  evidencePaths: string[];
}): Promise<OpenDisputeResult> {
  if (!isValidUuid(input.orderId)) {
    return { ok: false, message: "Invalid order reference." };
  }
  if (!isValidDisputeReasonCode(input.reasonCode)) {
    return { ok: false, message: "Select a valid dispute reason." };
  }
  const customReason = input.customReason?.trim() ?? "";
  if (input.reasonCode === "other" && (!customReason || customReason.length > 200)) {
    return { ok: false, message: "Specify a reason in up to 200 characters." };
  }
  const desc = (input.description ?? "").trim();
  if (desc.length < 20 || desc.length > 2000) {
    return {
      ok: false,
      message: "Please describe the problem in 20 to 2,000 characters.",
    };
  }
  const paths = (input.evidencePaths ?? []).slice(0, MAX_DISPUTE_EVIDENCE_FILES);

  const session = await getSessionSummary();
  const eligibility = evaluateBuyerEligibility(session);
  if (!eligibility.eligible || !eligibility.userId) {
    return {
      ok: false,
      message: eligibility.reason || "Sign in with your UMS account first.",
    };
  }

  for (const p of paths) {
    if (!isDisputeEvidencePathOwned(p, eligibility.userId, input.orderId)) {
      return {
        ok: false,
        message: "One or more uploaded evidence paths are invalid.",
      };
    }
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, message: "Database connection unavailable." };
  }

  const { data, error } = await supabase.rpc("open_order_dispute_atomic", {
    p_order_id: input.orderId,
    p_reason_code: input.reasonCode,
    p_description: desc,
    p_evidence_paths: paths,
    p_custom_reason: input.reasonCode === "other" ? customReason : null,
  });

  if (error) {
    return { ok: false, message: mapDisputeRpcError(error.message) };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { dispute_code?: string }
    | undefined;

  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/seller/orders");
  revalidatePath("/seller/disputes");
  revalidatePath("/seller");
  revalidatePath("/admin");
  revalidatePath("/notifications");

  return {
    ok: true,
    disputeCode: row?.dispute_code,
    message: `Dispute ${row?.dispute_code ?? ""} opened. Earnings for this order are frozen while Buy-U reviews your case.`,
  };
}

export async function submitDisputeResponseAction(input: {
  disputeId: string;
  orderId: string;
  response: string;
  evidencePaths: string[];
}): Promise<SellerDisputeResponseResult> {
  if (!isValidUuid(input.disputeId) || !isValidUuid(input.orderId)) {
    return { ok: false, message: "Invalid dispute reference." };
  }
  const resp = (input.response ?? "").trim();
  if (resp.length < 10 || resp.length > 2000) {
    return {
      ok: false,
      message: "Please write an explanation between 10 and 2,000 characters.",
    };
  }
  const paths = (input.evidencePaths ?? []).slice(0, MAX_DISPUTE_EVIDENCE_FILES);

  const session = await getSessionSummary();
  const eligibility = evaluateBuyerEligibility(session);
  const userId = eligibility.userId;
  if (!eligibility.eligible) {
    return {
      ok: false,
      message: eligibility.reason || "Sign in with your UMS account first.",
    };
  }
  if (!userId) {
    return { ok: false, message: "Account not found." };
  }

  for (const p of paths) {
    if (!isDisputeEvidencePathOwned(p, userId, input.orderId)) {
      return {
        ok: false,
        message: "One or more uploaded evidence paths are invalid.",
      };
    }
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, message: "Database connection unavailable." };
  }

  const { error } = await supabase.rpc(
    "submit_seller_dispute_response_atomic",
    {
      p_dispute_id: input.disputeId,
      p_response: resp,
      p_evidence_paths: paths,
    }
  );

  if (error) {
    return { ok: false, message: mapDisputeRpcError(error.message) };
  }

  revalidatePath("/seller/disputes");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/admin");

  return {
    ok: true,
    message: "Your explanation and supporting evidence have been submitted.",
  };
}

export async function adminMarkDisputeUnderReviewAction(input: {
  disputeId: string;
  adminNotes?: string;
}): Promise<AdminDisputeActionResult & { review?: { status: "under_review"; underReviewAt: string | null } }> {
  if (!isValidUuid(input.disputeId)) {
    return { ok: false, message: "Invalid dispute reference." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, message: "Database connection unavailable." };
  }

  const { data, error } = await supabase.rpc(
    "admin_mark_dispute_under_review_atomic",
    {
      p_dispute_id: input.disputeId,
      p_admin_notes: input.adminNotes?.trim() ? input.adminNotes.trim() : null,
    }
  );

  if (error) {
    return { ok: false, message: mapDisputeRpcError(error.message) };
  }

  revalidatePath("/admin", "layout");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/seller/disputes");

  const row = Array.isArray(data) ? data[0] : data;
  if (row?.id !== input.disputeId || row.status !== "under_review") {
    return { ok: false, message: "Could not confirm the review status. Check the refreshed dispute." };
  }
  return { ok: true, message: "Dispute moved to Under Review.", review: {
    status: "under_review", underReviewAt: row.under_review_at,
  } };
}

export async function adminResolveDisputeAction(input: {
  disputeId: string;
  resolutionType: DisputeResolutionType;
  resolutionExplanation: string;
  refundAmountSen?: number | null;
  adminNotes?: string;
  authorizeCompletion?: boolean;
  fulfilmentVerified?: boolean;
}): Promise<AdminDisputeActionResult & { resolution?: AdminDisputeResolution }> {
  if (!isValidUuid(input.disputeId)) {
    return { ok: false, message: "Invalid dispute reference." };
  }
  const explanation = typeof input.resolutionExplanation === "string" ? input.resolutionExplanation.trim() : "";
  if (!isValidResolutionExplanation(explanation)) {
    return { ok: false, message: "Enter a resolution explanation between 20 and 2,000 characters." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, message: "Database connection unavailable." };
  }

  const { data, error } = await supabase.rpc("admin_resolve_order_dispute_atomic", {
    p_dispute_id: input.disputeId,
    p_resolution_type: input.resolutionType,
    p_resolution_explanation: explanation,
    p_refund_amount_sen:
      input.resolutionType === "partial_refund"
        ? (input.refundAmountSen ?? null)
        : null,
    p_admin_notes: input.adminNotes?.trim() ? input.adminNotes.trim() : null,
    p_authorize_completion: input.authorizeCompletion === true,
    p_fulfilment_verified: input.fulfilmentVerified === true,
  });

  if (error) {
    return { ok: false, message: mapDisputeRpcError(error.message) };
  }

  revalidatePath("/admin", "layout");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/seller/disputes");
  revalidatePath("/seller/orders");
  revalidatePath("/seller");

  const row = Array.isArray(data) ? data[0] : data;
  if (row?.id !== input.disputeId || row.status !== "resolved") {
    return { ok: false, message: "Could not confirm the saved resolution. Check the refreshed dispute." };
  }

  revalidatePath("/seller/withdrawals");
  revalidatePath("/notifications");

  const msg =
    row.resolution_type === "release_to_seller"
      ? "Dispute resolved. Eligible earnings are available for withdrawal."
      : "Dispute resolved. Execute the refund in Financial Management.";

  return { ok: true, message: msg, resolution: {
    status: "resolved",
    resolutionType: row.resolution_type,
    resolutionExplanation: row.resolution_explanation,
    refundAmountSen: row.refund_amount_sen,
    refundExecutionStatus: row.refund_execution_status,
    resolvedAt: row.resolved_at,
    orderStatus: row.order_status,
  } };
}
