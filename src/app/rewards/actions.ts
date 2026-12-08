"use server";

import { revalidatePath } from "next/cache";
import { evaluateBuyerEligibility, isValidUuid } from "@/lib/buyer/validation";
import type { RewardResult } from "@/lib/rewards";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";

export async function issueRewardCoupon(_: RewardResult, form: FormData): Promise<RewardResult> {
  if (form.get("confirmed") !== "yes") return { status: "error", message: "Confirm the coupon request before continuing." };
  const campaign = String(form.get("campaign") ?? "");
  const request = String(form.get("request") ?? "");
  const termsValue = form.get("terms");
  if (!isValidUuid(campaign) || !isValidUuid(request)) return { status: "error", message: "Refresh the page and try again." };
  let terms: unknown;
  try {
    terms = typeof termsValue === "string" && termsValue.length <= 1500 ? JSON.parse(termsValue) : null;
  } catch {
    terms = null;
  }
  if (!terms || typeof terms !== "object" || Array.isArray(terms)) return { status: "error", message: "Refresh the page to review the coupon terms." };
  if (!evaluateBuyerEligibility(await getSessionSummary()).eligible) {
    return { status: "error", message: "An active, verified student or staff account is required." };
  }
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("issue_confirmed_reward_coupon", {
    p_campaign: campaign, p_request_key: request, p_terms: terms,
  });
  if (!result || result.error) {
    const known = [
      "Insufficient BU Points", "Coupon campaign budget exhausted", "Coupon campaign is unavailable",
      "Coupon issuance limit reached", "Rewards coupon issuance is disabled",
      "Coupon terms changed. Refresh to review the current offer",
    ];
    const detail = result?.error?.message;
    return { status: "error", message: detail && known.includes(detail) ? detail + "." : "The coupon request could not be confirmed. Retry to check the same request." };
  }
  revalidatePath("/rewards");
  return { status: "success", message: "Coupon added to My Coupons." };
}
