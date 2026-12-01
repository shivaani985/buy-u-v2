"use server";

import { revalidatePath } from "next/cache";
import { MATRIC_NUMBER_ERROR, normalizeMatricNumber } from "@/lib/auth/validation";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { isValidUuid } from "@/lib/disputes/validation";
import {
  REPORT_REASONS,
} from "@/lib/marketplace/phase8";
import {
  validateReviewSubmissionInput,
} from "@/lib/reviews/validation";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import { safeNotificationHref } from "@/lib/notifications";

export interface MarketplaceActionResult {
  ok: boolean;
  message: string;
  reference?: string;
}

// -----------------------------------------------------------------------------
// Phase 8F: Listing View Tracking (Server-Validated, Deduplicated Daily)
// -----------------------------------------------------------------------------
export async function recordListingViewAction(listingId: string): Promise<void> {
  if (!isValidUuid(listingId)) return;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return;
  const { data, error } = await supabase.rpc("record_listing_view_atomic", { p_listing_id: listingId });
  if (!error && data === true) revalidatePath("/");
}

// -----------------------------------------------------------------------------
// Phase 8A (RETIRED in Phase 10S): Services are purchased directly via Cart & Checkout
// -----------------------------------------------------------------------------
export async function createServiceRequestAction(_input: {
  listingId: string;
  mode: string;
  requirements: string;
  preferredDate?: string;
}): Promise<MarketplaceActionResult> {
  void _input;
  return {
    ok: false,
    message:
      "Service requests have been retired. Add the service to your cart and complete checkout directly.",
  };
}

export async function updateServiceRequestAction(_input: {
  requestId: string;
  action: "accept" | "decline" | "start" | "deliver" | "complete" | "cancel";
  note?: string;
}): Promise<MarketplaceActionResult> {
  void _input;
  return {
    ok: false,
    message:
      "Legacy service requests are retired. Manage service orders in My Orders or Seller Orders.",
  };
}


// -----------------------------------------------------------------------------
// Phase 8D: Verified Reviews & Seller Responses
// -----------------------------------------------------------------------------
export async function submitVerifiedReviewAction(input: {
  orderId?: string | null;
  listingId?: string | null;
  serviceRequestId?: string | null;
  rating: number;
  comment: string;
  isAnonymous?: boolean;
  imagePaths?: string[] | null;
  videoPath?: string | null;
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const elig = evaluateBuyerEligibility(session);
  if (!elig.eligible || !elig.userId) {
    return { ok: false, message: elig.reason || "Active member access required." };
  }
  const check = validateReviewSubmissionInput({
    rating: input.rating,
    comment: input.comment,
    imagePaths: input.imagePaths,
    videoPath: input.videoPath,
    ownerUserId: elig.userId,
  });
  if (!check.ok) return { ok: false, message: check.error };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const listingUuid = input.listingId && isValidUuid(input.listingId) ? input.listingId : null;
  const { error } = await supabase.rpc("submit_verified_review_atomic", {
    p_order_id: input.orderId && isValidUuid(input.orderId) ? input.orderId : null,
    p_listing_id: listingUuid,
    p_service_request_id:
      input.serviceRequestId && isValidUuid(input.serviceRequestId)
        ? input.serviceRequestId
        : null,
    p_rating: check.rating,
    p_comment: check.comment,
    p_is_anonymous: Boolean(input.isAnonymous),
    p_image_paths: check.imagePaths,
    p_video_path: check.videoPath,
  });

  if (error) {
    if (error.message.includes("duplicate key") || error.message.includes("unique")) {
      return { ok: false, message: "You have already submitted a verified review for this transaction." };
    }
    if (error.message.includes("NOT_ELIGIBLE")) {
      return { ok: false, message: "Only completed verified transactions can be reviewed." };
    }
    if (error.message.includes("REVIEW_MEDIA") || error.message.includes("TOO_MANY_REVIEW")) {
      return { ok: false, message: "One or more uploaded photos or videos could not be verified. Please re-upload." };
    }
    return { ok: false, message: "Could not submit review right now." };
  }

  revalidatePath("/");
  revalidatePath("/marketplace");
  revalidatePath("/services");
  revalidatePath("/favourites");
  if (listingUuid) revalidatePath(`/listings/${listingUuid}`);
  revalidatePath("/store/[sellerId]", "page");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/requests");
  revalidatePath("/seller/analytics");
  return { ok: true, message: "Verified review published. Thank you for helping the UMS community." };
}

export async function editVerifiedReviewAction(input: {
  reviewId: string;
  rating: number;
  comment: string;
  isAnonymous?: boolean;
  imagePaths?: string[] | null;
  videoPath?: string | null;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.reviewId)) {
    return { ok: false, message: "Invalid review reference." };
  }
  const session = await getSessionSummary();
  const elig = evaluateBuyerEligibility(session);
  if (!elig.eligible || !elig.userId) {
    return { ok: false, message: elig.reason || "Active member access required." };
  }
  const check = validateReviewSubmissionInput({
    rating: input.rating,
    comment: input.comment,
    imagePaths: input.imagePaths,
    videoPath: input.videoPath,
    ownerUserId: elig.userId,
  });
  if (!check.ok) return { ok: false, message: check.error };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const service = getServerServiceClient();
  let listingIdForRevalidate: string | null = null;
  if (service) {
    const { data: prevRow } = await service
      .from("reviews")
      .select("listing_id")
      .eq("id", input.reviewId)
      .eq("buyer_id", elig.userId)
      .maybeSingle();
    listingIdForRevalidate = prevRow?.listing_id ?? null;
  }

  const { error } = await supabase.rpc("edit_verified_review_atomic", {
    p_review_id: input.reviewId,
    p_rating: check.rating,
    p_comment: check.comment,
    p_is_anonymous: input.isAnonymous,
    p_image_paths: input.imagePaths === undefined ? undefined : check.imagePaths,
    p_video_path: input.videoPath === undefined ? undefined : check.videoPath ?? "",
  });

  if (error) {
    if (error.message.includes("ORDER_NOT_ELIGIBLE_FOR_REVIEW") || error.message.includes("SERVICE_NOT_ELIGIBLE_FOR_REVIEW")) {
      return { ok: false, message: "This purchase is currently ineligible for review edits." };
    }
    if (error.message.includes("REVIEW_MODERATED") || error.message.includes("REVIEW_HIDDEN_LOCKED")) {
      return { ok: false, message: "Moderated reviews cannot be edited." };
    }
    if (error.message.includes("REVIEW_MEDIA") || error.message.includes("TOO_MANY_REVIEW")) {
      return { ok: false, message: "One or more attached photos or videos could not be verified." };
    }
    return { ok: false, message: "Could not update review right now." };
  }

  revalidatePath("/");
  revalidatePath("/marketplace");
  revalidatePath("/services");
  revalidatePath("/favourites");
  if (listingIdForRevalidate) revalidatePath(`/listings/${listingIdForRevalidate}`);
  revalidatePath("/store/[sellerId]", "page");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/requests");
  revalidatePath("/seller/analytics");
  return { ok: true, message: "Verified review updated." };
}

export async function respondToReviewAction(input: {
  reviewId: string;
  response: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.reviewId)) return { ok: false, message: "Invalid review reference." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("respond_to_review_atomic", {
    p_review_id: input.reviewId,
    p_response: input.response.trim(),
  });
  if (error) return { ok: false, message: "Could not save response right now." };
  revalidatePath("/seller/reviews");
  revalidatePath("/seller/analytics");
  revalidatePath("/seller");
  revalidatePath("/store/[sellerId]", "page");
  revalidatePath("/listings/[listingId]", "page");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  return { ok: true, message: "Public seller response saved." };
}

// -----------------------------------------------------------------------------
// Phase 9B & 9C: Reports & User Blocking
// -----------------------------------------------------------------------------
export async function submitReportAction(input: {
  targetKind: "listing" | "user" | "review" | "message" | "free_notice";
  targetId: string;
  reason: string;
  explanation: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.targetId)) return { ok: false, message: "Invalid report target." };
  if (!(REPORT_REASONS as readonly string[]).includes(input.reason)) {
    return { ok: false, message: "Select a valid report reason." };
  }
  const session = await getSessionSummary();
  const elig = evaluateBuyerEligibility(session);
  if (!elig.eligible) return { ok: false, message: elig.reason || "Sign in required." };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { data, error } = await supabase.rpc("submit_report_atomic", {
    p_target_kind: input.targetKind,
    p_target_id: input.targetId,
    p_reason: input.reason,
    p_explanation: input.explanation.trim(),
  });

  if (error) {
    if (error.message.includes("duplicate") || error.message.includes("unique")) {
      return { ok: false, message: "You already have an open report for this item." };
    }
    return { ok: false, message: "Could not submit report right now." };
  }

  const row = (Array.isArray(data) ? data[0] : data) as { out_report_code?: string } | undefined;
  revalidatePath("/admin");
  return {
    ok: true,
    reference: row?.out_report_code,
    message: `Report ${row?.out_report_code ?? ""} received. Moderators will review privately.`,
  };
}

export async function toggleMemberBlockAction(input: {
  targetUserId: string;
  block: boolean;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.targetUserId)) return { ok: false, message: "Invalid user reference." };
  const eligibility = evaluateBuyerEligibility(await getSessionSummary());
  if (!eligibility.eligible) return { ok: false, message: eligibility.reason || "Sign in required." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("toggle_member_block_atomic", {
    p_target_user_id: input.targetUserId,
    p_block: input.block,
  });
  if (error) {
    if (error.message.includes("CANNOT_BLOCK_SELF")) {
      return { ok: false, message: "You cannot block yourself." };
    }
    return { ok: false, message: "Could not update block status." };
  }
  revalidatePath("/account");
  revalidatePath("/");
  return {
    ok: true,
    message: input.block
      ? "Member blocked. Ordinary messages, offers and new purchases are restricted. Existing orders remain accessible."
      : "Member unblocked.",
  };
}

// -----------------------------------------------------------------------------
// Phase 9D & 9E: Notifications & Account Profile Settings
// -----------------------------------------------------------------------------
export async function markNotificationsReadAction(
  notificationId?: string | null,
  view = false,
): Promise<MarketplaceActionResult & { href?: string | null }> {
  if (notificationId != null && !isValidUuid(notificationId)) {
    return { ok: false, message: "Invalid notification." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("mark_notifications_read_atomic", {
    p_notification_id: notificationId ?? null,
  });
  if (error) return { ok: false, message: "Could not update notifications." };
  let href: string | null | undefined;
  if (notificationId != null) {
    const { data, error: readError } = await supabase.from("notifications")
      .select("read_at,href,kind").eq("id", notificationId).maybeSingle();
    if (readError || !data?.read_at) return { ok: false, message: "Could not confirm this notification was read." };
    if (view) href = await resolveNotificationDestination(supabase, data.kind, data.href).catch(() => null);
  }
  revalidatePath("/notifications");
  return { ok: true, message: "Notifications updated.", href };
}

async function resolveNotificationDestination(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  kind: string,
  rawHref: string | null,
) {
  const href = safeNotificationHref(rawHref);
  if (!href) return null;
  const url = new URL(href, "https://buyu.invalid");
  const session = await getSessionSummary();
  const userId = session.profile?.id;
  if (!session.isAuthenticated || !userId) return null;
  if (kind === "review_received" && url.pathname === "/seller/analytics") {
    return evaluateSellerEligibility(session).eligible ? "/seller/reviews" : null;
  }
  const order = /^\/(seller\/)?orders\/(checkout\/)?([^/]+)$/.exec(url.pathname);
  if (order) {
    const [, seller, checkout, id] = order;
    if (!id || !isValidUuid(id) || (seller && (!evaluateSellerEligibility(session).eligible || checkout))) return null;
    if (!seller && !evaluateBuyerEligibility(session).eligible) return null;
    const { data } = await supabase.from(checkout ? "checkout_sessions" : "orders")
      .select("id").eq("id", id).eq(seller ? "seller_id" : "buyer_id", userId).maybeSingle();
    return data ? href : null;
  }
  if (url.pathname === "/messages" && url.searchParams.has("c")) {
    const id = url.searchParams.get("c") ?? "";
    if (!isValidUuid(id) || !evaluateBuyerEligibility(session).eligible) return null;
    const { data } = await supabase.from("conversations").select("id").eq("id", id)
      .or(`member_a.eq.${userId},member_b.eq.${userId}`).maybeSingle();
    return data ? href : null;
  }
  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
    return session.isActiveAdmin ? href : null;
  }
  if (["/seller/orders", "/seller/disputes", "/seller/withdrawals", "/seller/reviews", "/seller/listings"].includes(url.pathname)) {
    return evaluateSellerEligibility(session).eligible ? href : null;
  }
  return ["/account", "/orders", "/messages", "/free-items", "/notifications"].includes(url.pathname) ? href : null;
}

/** Fill a missing matric number once, without making the profile ID editable. */
export async function completeMatricNumberAction(raw: string): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const profile = session.profile;
  if (!evaluateSellerEligibility(session).eligible || !profile) {
    return { ok: false, message: "Verified student access is required." };
  }
  const matric = normalizeMatricNumber(raw);
  if (!matric) {
    return { ok: false, message: MATRIC_NUMBER_ERROR };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Profile update is temporarily unavailable." };
  const { data, error } = await service.from("profiles").update({ matric_number: matric })
    .eq("id", profile.id).eq("status", "active").eq("university_role", "student")
    .is("matric_number", null).select("id").maybeSingle();
  if (error?.code === "23505") return { ok: false, message: "This matric number is already in use." };
  if (error || !data) return { ok: false, message: "The matric number could not be added. Refresh your profile and try again." };
  revalidatePath("/account");
  revalidatePath("/free-items");
  return { ok: true, message: "Student profile saved." };
}

export async function updateAccountProfileAction(input: {
  displayName: string;
  bio: string;
  faculty: string;
  phone: string;
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const uid = session.profile?.id;
  if (!session.isAuthenticated || !uid) {
    return { ok: false, message: "Sign in required." };
  }

  const displayName = input.displayName.trim();
  if (displayName.length < 2 || displayName.length > 60) {
    return { ok: false, message: "Display name must be 2 to 60 characters." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { data, error } = await supabase
    .from("profiles")
    .update({
      display_name: displayName,
      bio: input.bio.trim().slice(0, 400),
      faculty: input.faculty.trim().slice(0, 120) || null,
      phone: input.phone.trim().slice(0, 30) || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", uid)
    .select("id")
    .maybeSingle();

  if (error || !data) return { ok: false, message: "Could not update profile settings." };

  revalidatePath("/account");
  return { ok: true, message: "Account settings saved." };
}

// -----------------------------------------------------------------------------
// Phase 9F: Admin Moderation & Catalog Management
// -----------------------------------------------------------------------------
export type AdminReportDecisionAction =
  | "dismiss"
  | "take_down_listing"
  | "take_down_free_item"
  | "warn_seller"
  | "suspend_seller"
  | "hide_review";

export async function adminResolveReportAction(input: {
  reportId: string;
  action: AdminReportDecisionAction;
  reason: string;
  targetId?: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.reportId)) return { ok: false, message: "Invalid report reference." };
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "Enter a decision reason (min 5 characters)." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }

  // Enforce existing admin-account moderation protection for seller actions
  if ((input.action === "warn_seller" || input.action === "suspend_seller") && input.targetId) {
    if (session.profile?.id && input.targetId === session.profile.id) {
      return { ok: false, message: "Administrator accounts cannot be moderated here." };
    }
    const service = getServerServiceClient();
    if (service) {
      const { data: adminTarget, error: adminCheckError } = await service
        .from("admin_users")
        .select("user_id")
        .eq("user_id", input.targetId)
        .maybeSingle();
      if (adminCheckError) return { ok: false, message: "Could not verify target account." };
      if (adminTarget) {
        return { ok: false, message: "Administrator accounts cannot be moderated here." };
      }
    }
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("admin_resolve_report_action_atomic", {
    p_report_id: input.reportId,
    p_action: input.action,
    p_reason: reason,
  });

  if (error) {
    const msg = error.message ?? "";
    const isMissingRpc =
      error.code === "PGRST202" ||
      msg.toLowerCase().includes("admin_resolve_report_action_atomic");
    if (isMissingRpc) {
      return {
        ok: false,
        message:
          "Atomic report moderation is unavailable until the AD07 database migration is applied. No changes were made.",
      };
    }
    if (msg.includes("REPORT_ALREADY_FINALIZED")) {
      return { ok: false, message: "This report has already been finalized." };
    }
    if (msg.includes("TARGET_NOT_FOUND")) {
      return {
        ok: false,
        message: "The reported target no longer exists. Dismiss the report instead.",
      };
    }
    if (msg.includes("TARGET_ALREADY_MODERATED")) {
      return {
        ok: false,
        message:
          "The reported target is already hidden or suspended. No duplicate moderation action was applied.",
      };
    }
    if (msg.includes("CANNOT_MODERATE_ADMIN_ACCOUNT")) {
      return { ok: false, message: "Administrator accounts cannot be moderated here." };
    }
    if (msg.includes("CANNOT_MODIFY_CLOSED_ACCOUNT")) {
      return { ok: false, message: "Closed accounts cannot be modified." };
    }
    if (msg.includes("INVALID_REPORT_ACTION")) {
      return { ok: false, message: "That action does not apply to this report target." };
    }
    return { ok: false, message: "Could not complete this report decision. No changes were made." };
  }

  revalidatePath("/admin", "layout");
  revalidatePath("/marketplace");
  revalidatePath("/services");
  revalidatePath("/free-items");
  revalidatePath("/seller/listings");
  revalidatePath("/");
  if (input.action === "take_down_listing" && input.targetId) {
    revalidatePath(`/listing/${input.targetId}`);
    revalidatePath("/listing/[id]", "page");
  }

  const msgMap: Record<AdminReportDecisionAction, string> = {
    dismiss: "Report dismissed and logged.",
    take_down_listing: "Listing taken down and report finalized.",
    take_down_free_item: "Free Item post taken down and report finalized.",
    warn_seller: "Warning issued to seller and report finalized.",
    suspend_seller: "Seller suspended and report finalized.",
    hide_review: "Review hidden and report finalized.",
  };
  return { ok: true, message: msgMap[input.action] };
}

export async function adminModerateUserAction(input: {
  userId: string;
  action: "warn" | "restrict" | "suspend" | "restore";
  reason: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.userId)) return { ok: false, message: "Invalid user reference." };
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "Enter a moderation reason (min 5 characters)." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  if (session.profile?.id && input.userId === session.profile.id) {
    return { ok: false, message: "Administrator accounts cannot be moderated here." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database unavailable." };
  const { data: adminTarget, error: adminCheckError } = await service
    .from("admin_users")
    .select("user_id")
    .eq("user_id", input.userId)
    .maybeSingle();
  if (adminCheckError) return { ok: false, message: "Could not verify target account." };
  if (adminTarget) {
    return { ok: false, message: "Administrator accounts cannot be moderated here." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const normalizedAction = input.action === "restrict" ? "suspend" : input.action;
  const { error } = await supabase.rpc("admin_moderate_user_atomic", {
    p_target_user_id: input.userId,
    p_action: normalizedAction,
    p_reason: reason,
  });
  if (error) {
    if (error.message.includes("CANNOT_MODERATE_ADMIN_ACCOUNT")) {
      return { ok: false, message: "Administrator accounts cannot be moderated here." };
    }
    if (error.message.includes("MODERATION_REASON_REQUIRED")) {
      return { ok: false, message: "Enter a moderation reason (min 5 characters)." };
    }
    if (error.message.includes("CANNOT_MODIFY_CLOSED_ACCOUNT")) {
      return { ok: false, message: "Permanently closed accounts cannot be suspended, warned, or restored." };
    }
    return { ok: false, message: "Could not apply user moderation action." };
  }
  revalidatePath("/admin", "layout");
  const actionLabel =
    normalizedAction === "warn"
      ? "Warning issued"
      : normalizedAction === "suspend"
        ? "Account suspended"
        : "Account restored";
  return { ok: true, message: `${actionLabel} and audited.` };
}

export async function adminModerateListingAction(input: {
  listingId: string;
  hide: boolean;
  reason: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.listingId)) return { ok: false, message: "Invalid listing reference." };
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "Enter a moderation reason (min 5 characters)." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("admin_moderate_listing_atomic", {
    p_listing_id: input.listingId,
    p_hide: input.hide,
    p_reason: reason,
  });
  if (error) return { ok: false, message: "Could not moderate listing." };
  revalidatePath("/admin", "layout");
  revalidatePath("/marketplace");
  revalidatePath("/services");
  revalidatePath("/seller/listings");
  revalidatePath(`/listing/${input.listingId}`);
  revalidatePath("/listing/[id]", "page");
  return { ok: true, message: input.hide ? "Listing hidden and audited." : "Listing restored and audited." };
}

export async function adminModerateFreeNoticeAction(input: {
  noticeId: string;
  hide: boolean;
  reason: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.noticeId)) return { ok: false, message: "Invalid free item reference." };
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "Enter a moderation reason (min 5 characters)." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("admin_moderate_free_notice_atomic", {
    p_notice_id: input.noticeId,
    p_hide: input.hide,
    p_reason: reason,
  });
  if (error) return { ok: false, message: "Could not moderate free item." };
  revalidatePath("/admin", "layout");
  revalidatePath("/free-items");
  revalidatePath("/");
  revalidatePath("/marketplace");
  return {
    ok: true,
    message: input.hide ? "Free item hidden and audited." : "Free item restored and audited.",
  };
}

export async function adminModerateReviewAction(input: {
  reviewId: string;
  hide: boolean;
  reason: string;
}): Promise<MarketplaceActionResult> {
  if (!isValidUuid(input.reviewId)) return { ok: false, message: "Invalid review reference." };
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "Enter a moderation reason (min 5 characters)." };
  }
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const { error } = await supabase.rpc("admin_moderate_review_atomic", {
    p_review_id: input.reviewId,
    p_hide: input.hide,
    p_reason: reason,
  });
  if (error) return { ok: false, message: "Could not moderate review." };
  revalidatePath("/admin", "layout");
  revalidatePath("/seller/reviews");
  revalidatePath("/listing/[id]", "page");
  return { ok: true, message: input.hide ? "Review hidden and audited." : "Review restored and audited." };
}

export async function adminToggleSpotOrCategoryAction(input: {
  table: "categories" | "collection_areas" | "donation_spots";
  id: string;
  active: boolean;
  reason?: string;
  label?: string;
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Database unavailable." };

  const reason =
    input.reason?.trim() ||
    `Admin ${input.active ? "activated" : "deactivated"} ${input.table} item ${input.id}`;
  if (reason.length < 5) {
    return { ok: false, message: "Enter a reason (min 5 characters)." };
  }

  const { error } = await supabase.rpc("admin_toggle_catalog_item_atomic", {
    p_table: input.table,
    p_item_id: input.id,
    p_active: input.active,
    p_reason: reason,
  });
  if (error) return { ok: false, message: "Could not update catalog visibility." };

  revalidatePath("/admin");
  revalidatePath("/admin/catalogue");
  revalidatePath("/free-items");
  revalidatePath("/marketplace");
  revalidatePath("/sell");
  const displayName = input.label?.trim() || input.id;
  return { ok: true, message: `${displayName} ${input.active ? "activated" : "deactivated"} and audited.` };
}

function slugifyCatalogId(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export async function adminCreateCatalogItemAction(input: {
  table: "categories" | "collection_areas";
  name: string;
  kind?: "product" | "service";
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 60) {
    return { ok: false, message: "Enter a name between 2 and 60 characters." };
  }
  const id = slugifyCatalogId(name);
  if (!id) {
    return { ok: false, message: "Name must include at least one letter or number." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database unavailable." };

  const { data: existing } = await service
    .from(input.table)
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (existing) {
    return { ok: false, message: `An entry with a matching name/ID ("${id}") already exists.` };
  }

  if (input.table === "categories") {
    const kind = input.kind === "service" ? "service" : "product";
    const { data: lastRow } = await service
      .from("categories")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextSort = ((lastRow as { sort_order?: number } | null)?.sort_order ?? 0) + 1;
    const { error } = await service.from("categories").insert({
      id,
      name,
      kind,
      icon: kind === "service" ? "briefcase" : "package",
      sort_order: nextSort,
      active: true,
    });
    if (error) return { ok: false, message: "Could not create category." };
  } else {
    const { error } = await service.from("collection_areas").insert({
      id,
      name,
      active: true,
    });
    if (error) return { ok: false, message: "Could not create collection area." };
  }

  await service.from("admin_audit_logs").insert({
    admin_id: adminId,
    action: `${input.table}_created`,
    target_kind: input.table,
    target_id: null,
    reason: `Created ${input.table === "categories" ? "category" : "collection area"} "${name}"`,
    details: {
      target_ref: id,
      name,
      kind: input.table === "categories" ? (input.kind ?? "product") : undefined,
    },
  });

  revalidatePath("/admin");
  revalidatePath("/admin/catalogue");
  revalidatePath("/marketplace");
  revalidatePath("/sell");
  revalidatePath("/free-items");
  return { ok: true, message: `"${name}" created and audited.` };
}

export async function adminUpdateCatalogItemAction(input: {
  table: "categories" | "collection_areas";
  id: string;
  name: string;
  kind?: "product" | "service";
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const id = input.id.trim();
  const name = input.name.trim();
  if (!id) return { ok: false, message: "Invalid item identifier." };
  if (name.length < 2 || name.length > 60) {
    return { ok: false, message: "Enter a name between 2 and 60 characters." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database unavailable." };

  const patch =
    input.table === "categories"
      ? { name, kind: input.kind === "service" ? "service" : "product" }
      : { name };
  const { data, error } = await service
    .from(input.table)
    .update(patch)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, message: "Could not update catalog item." };

  await service.from("admin_audit_logs").insert({
    admin_id: adminId,
    action: `${input.table}_updated`,
    target_kind: input.table,
    target_id: null,
    reason: `Updated ${input.table === "categories" ? "category" : "collection area"} "${id}" to "${name}"`,
    details: {
      target_ref: id,
      name,
      kind: input.table === "categories" ? patch.kind : undefined,
    },
  });

  revalidatePath("/admin");
  revalidatePath("/admin/catalogue");
  revalidatePath("/marketplace");
  revalidatePath("/sell");
  revalidatePath("/free-items");
  return { ok: true, message: `"${name}" updated and audited.` };
}

export async function adminDeleteCatalogItemAction(input: {
  table: "categories" | "collection_areas";
  id: string;
  label?: string;
  reason: string;
}): Promise<MarketplaceActionResult> {
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const id = input.id.trim();
  const reason = input.reason.trim();
  if (!id) return { ok: false, message: "Invalid item identifier." };
  if (reason.length < 5) {
    return { ok: false, message: "Enter a deletion reason (min 5 characters)." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database unavailable." };

  if (input.table === "categories") {
    const { count } = await service
      .from("listings")
      .select("id", { count: "exact", head: true })
      .eq("category_id", id);
    if ((count ?? 0) > 0) {
      return {
        ok: false,
        message: `Cannot delete — ${count} listing(s) still use this category. Deactivate it instead to preserve existing records.`,
      };
    }
  } else {
    const { count } = await service
      .from("listings")
      .select("id", { count: "exact", head: true })
      .eq("collection_area_id", id);
    if ((count ?? 0) > 0) {
      return {
        ok: false,
        message: `Cannot delete — ${count} listing(s) still reference this collection area. Deactivate it instead.`,
      };
    }
  }

  const { error } = await service.from(input.table).delete().eq("id", id);
  if (error) {
    if (error.code === "23503") {
      return {
        ok: false,
        message: "Cannot delete — existing records still reference this item. Deactivate it instead.",
      };
    }
    return { ok: false, message: "Could not delete catalog item." };
  }

  const displayName = input.label?.trim() || id;
  await service.from("admin_audit_logs").insert({
    admin_id: adminId,
    action: `${input.table}_deleted`,
    target_kind: input.table,
    target_id: null,
    reason,
    details: { target_ref: id, name: displayName },
  });

  revalidatePath("/admin");
  revalidatePath("/admin/catalogue");
  revalidatePath("/marketplace");
  revalidatePath("/sell");
  revalidatePath("/free-items");
  return { ok: true, message: `"${displayName}" deleted and audited.` };
}
