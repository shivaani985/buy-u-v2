"use server";

import { revalidatePath } from "next/cache";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import { evaluateBuyerEligibility, isValidUuid } from "@/lib/buyer/validation";
import {
  executeNotifyFreeNoticeEmpty,
  takeFreeEmptyRateLimitSlot,
  validateNoticeboardPost,
  type FreeNoticeInput,
  type NotifyFreeNoticeEmptyResult,
} from "@/lib/marketplace/free-noticeboard";

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const notifyEmptyUsageLog = new Map<string, number[]>();

export async function writeFreePostAction(input: {
  id: string; action: "publish" | "edit"; post: FreeNoticeInput;
} | {
  id: string; action: "remove" | "renew" | "delete"; acknowledged?: boolean;
}) {
  if (!isValidUuid(input.id)) return { ok: false, message: "Invalid free item reference." };
  const session = await getSessionSummary();
  const seller = evaluateSellerEligibility(session);
  const userId = evaluateBuyerEligibility(session).userId;
  if (!seller.eligible || !userId) {
    return { ok: false, message: "An eligible UMS student account is required." };
  }

  // Permanent delete of donor's own non-moderated post
  if (input.action === "delete") {
    const service = getServerServiceClient();
    if (!service) return { ok: false, message: "The noticeboard is temporarily unavailable." };

    const { data: existing, error: fetchErr } = await service
      .from("free_notices")
      .select("id,contributor_id,status,image_paths")
      .eq("id", input.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return { ok: false, message: "This free item post could not be found." };
    }
    if (existing.contributor_id !== userId) {
      return { ok: false, message: "You cannot delete this free item post." };
    }
    if (existing.status === "hidden") {
      return { ok: false, message: "Moderated posts cannot be deleted." };
    }

    const { error: deleteErr } = await service
      .from("free_notices")
      .delete()
      .eq("id", input.id)
      .eq("contributor_id", userId);

    if (deleteErr) {
      if (deleteErr.code === "23503") {
        return { ok: false, message: "This post is linked to existing activity and cannot be permanently deleted." };
      }
      return { ok: false, message: "Could not delete this free item post. Please try again." };
    }

    // Best-effort storage cleanup for uploaded photos
    const imagePaths = Array.isArray(existing.image_paths)
      ? existing.image_paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : [];
    if (imagePaths.length > 0) {
      await service.storage.from("free-items").remove(imagePaths).catch(() => undefined);
    }

    revalidatePath("/free-items");
    revalidatePath("/");
    revalidatePath("/marketplace");
    return { ok: true, message: "Post permanently deleted." };
  }

  const post = "post" in input ? input.post : null;
  if (post) {
    const error = validateNoticeboardPost(post);
    if (error) return { ok: false, message: error };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "The noticeboard is temporarily unavailable." };

  const { error } = await supabase.rpc("write_free_noticeboard_post", {
    p_id: input.id, p_action: input.action,
    p_title: post?.title ?? null, p_description: post?.description ?? null,
    p_pickup_location: post?.pickupLocation ?? null, p_image_paths: post?.imagePaths ?? null,
    p_acknowledged: "acknowledged" in input && input.acknowledged === true,
  });

  if (error) {
    // Allow donors to renew their own closed/removed or expired posts when the RPC rejects closed status
    if (input.action === "renew") {
      if (!("acknowledged" in input) || input.acknowledged !== true) {
        return { ok: false, message: "Confirm that the items are still available." };
      }
      const service = getServerServiceClient();
      if (service) {
        const { data: existing } = await service
          .from("free_notices")
          .select("id,contributor_id,status,pickup_location,expires_at")
          .eq("id", input.id)
          .maybeSingle();

        const isExpiredActive =
          existing?.status === "active" &&
          Date.parse(existing.expires_at ?? "") <= Date.now();

        if (
          existing &&
          existing.contributor_id === userId &&
          existing.status !== "hidden" &&
          (existing.status === "closed" || isExpiredActive) &&
          existing.pickup_location
        ) {
          const nowMs = Date.now();
          const { error: renewErr } = await service
            .from("free_notices")
            .update({
              status: "active",
              renewed_at: new Date(nowMs).toISOString(),
              expires_at: new Date(nowMs + THREE_DAYS_MS).toISOString(),
            })
            .eq("id", input.id)
            .eq("contributor_id", userId);

          if (!renewErr) {
            revalidatePath("/free-items");
            revalidatePath("/");
            revalidatePath("/marketplace");
            return { ok: true, message: "Post renewed for 3 days." };
          }
          console.error("[free-items] fallback renew failed:", renewErr.message);
        }
      }
    }

    if (error.message.includes("PROFILE_REQUIRED")) return { ok: false, message: "Complete your student profile before publishing." };
    if (error.message.includes("NOT_RENEWABLE")) return { ok: false, message: "This post is no longer eligible for renewal." };
    if (error.message.includes("CONFIRM_AVAILABILITY")) return { ok: false, message: "Confirm that the items are still available." };
    if (error.message.includes("INVALID_PHOTOS")) return { ok: false, message: "One or more uploaded photos could not be verified." };
    if (error.code === "42501") return { ok: false, message: "You cannot change this free item post." };
    return { ok: false, message: "Could not save this free item post. Refresh and try again." };
  }

  revalidatePath("/free-items");
  revalidatePath("/");
  revalidatePath("/marketplace");
  const message = { publish: "Free item published.", edit: "Post updated.", remove: "Post removed.", renew: "Post renewed for 3 days." };
  return { ok: true, message: message[input.action] };
}

export async function notifyFreeNoticeEmptyAction(input: {
  id: string;
  acknowledged: boolean;
}): Promise<NotifyFreeNoticeEmptyResult> {
  const service = getServerServiceClient();
  if (!service) {
    return { ok: false, alreadyNotified: false, message: "Notifications are temporarily unavailable." };
  }

  return executeNotifyFreeNoticeEmpty(input, {
    getSession: getSessionSummary,
    evaluateEligibility: evaluateBuyerEligibility,
    checkRateLimit: (userId, nowMs) => takeFreeEmptyRateLimitSlot(notifyEmptyUsageLog, userId, nowMs),
    fetchNotice: async (postId) => {
      const { data } = await service
        .from("free_notices")
        .select("id,contributor_id,title,status,expires_at,pickup_location")
        .eq("id", postId)
        .maybeSingle();
      return data ?? null;
    },
    insertNotification: async (row) => {
      const { error } = await service.from("notifications").insert(row);
      return error ? { code: error.code, message: error.message } : null;
    },
    revalidate: () => {
      revalidatePath("/free-items");
    },
  });
}
