"use server";

import { revalidatePath } from "next/cache";
import { isValidUuid } from "@/lib/buyer/validation";
import { executeAuthorisedLatePaymentResolution } from "@/lib/payments/late-payment-server";
import {
  CAMPAIGN_STATUSES,
  couponSen,
  fromMytInput,
  LISTING_TYPES,
  validateNewCampaignIssuanceLimit,
  type CampaignStatus,
  type RewardResult,
} from "@/lib/rewards";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";

function field(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function whole(value: string, min: number, max: number) {
  if (!/^-?\d{1,10}$/.test(value)) return null;
  const number = Number(value);
  return min <= number && number <= max ? number : null;
}

export async function saveCampaign(_: RewardResult, form: FormData): Promise<RewardResult> {
  if (form.get("confirmed") !== "yes") return { status: "error", message: "Confirm the campaign changes before continuing." };
  if (!(await getSessionSummary()).isActiveAdmin) return { status: "error", message: "Active administrator required." };
  const id = field(form, "id");
  const name = field(form, "name");
  const description = field(form, "description");
  const reason = field(form, "reason");
  const status = field(form, "status") as CampaignStatus;
  const listingTypes = [...new Set(form.getAll("listing_types").map(String))];
  const discount = couponSen(field(form, "discount"));
  const minimum = couponSen(field(form, "minimum"));
  const budget = couponSen(field(form, "budget"), 99_999_999_999_999);
  const points = whole(field(form, "points"), 0, 2147483647);
  const quantity = whole(field(form, "quantity"), 1, 2147483647);
  const validity = whole(field(form, "validity"), 1, 30);
  const start = fromMytInput(field(form, "start"));
  const end = fromMytInput(field(form, "end"));
  if ((id && !isValidUuid(id)) || !name || name.length > 120 || description.length > 2000 ||
      !reason || reason.length > 500 || !CAMPAIGN_STATUSES.includes(status) ||
      !listingTypes.length || listingTypes.some((type) => !Object.hasOwn(LISTING_TYPES, type))) {
    return { status: "error", message: "Enter a campaign name, eligible listing types, status and audit reason." };
  }

  let effectiveQuantity = quantity;
  if (!id) {
    const issuanceCheck = validateNewCampaignIssuanceLimit({
      budgetSen: budget,
      discountSen: discount,
      submittedQuantity: quantity,
    });
    if (!issuanceCheck.ok) {
      return { status: "error", message: issuanceCheck.message };
    }
    effectiveQuantity = issuanceCheck.issuanceLimit;
  }

  const perAccount = whole(field(form, "per_account"), 1, effectiveQuantity ?? 0);
  if (!discount || minimum === null || minimum < discount || budget === null || budget < discount ||
      points === null || !effectiveQuantity || !perAccount || !validity || !start || !end || start >= end) {
    return { status: "error", message: "Check the amounts, issuance limits, dates and validity. Minimum spend and budget must cover the discount." };
  }
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("save_reward_coupon_campaign", {
    p_id: id || null, p_name: name, p_description: description, p_discount_sen: discount,
    p_minimum_spend_sen: minimum, p_points_cost: points, p_issuance_limit: effectiveQuantity, p_per_account_limit: perAccount,
    p_budget_sen: budget, p_starts_at: start, p_ends_at: end, p_validity_days: validity,
    p_listing_types: listingTypes, p_status: status, p_reason: reason,
  });
  if (!result || result.error) {
    const detail = result?.error?.message;
    const known = ["Campaign limits cannot fall below existing issuance or exposure", "Invalid campaign status change"];
    return { status: "error", message: detail && known.includes(detail) ? detail + "." : "The campaign was not confirmed. Refresh the campaign list before retrying." };
  }
  revalidatePath("/admin/rewards");
  revalidatePath("/rewards");
  return { status: "success", message: id ? "Campaign changes saved." : "Campaign created." };
}

export async function adjustPoints(_: RewardResult, form: FormData): Promise<RewardResult> {
  if (form.get("confirmed") !== "yes") return { status: "error", message: "Confirm the points correction before continuing." };
  if (!(await getSessionSummary()).isActiveAdmin) return { status: "error", message: "Active administrator required." };
  const member = field(form, "member");
  const request = field(form, "request");
  const reason = field(form, "reason");
  const delta = whole(field(form, "delta"), -2147483647, 2147483647);
  if (!isValidUuid(member) || !isValidUuid(request) || !reason || reason.length > 500 || !delta) {
    return { status: "error", message: "Enter a valid member ID, a nonzero points change and a reason." };
  }
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("adjust_reward_points", {
    p_member: member, p_delta: delta, p_request_key: request, p_reason: reason,
  });
  if (!result || result.error) {
    return { status: "error", message: result?.error?.message === "Rewards has never been activated"
      ? "Points corrections become available after Rewards activation."
      : "The correction was not confirmed. Retry with the same values to check the same request." };
  }
  revalidatePath("/admin/rewards");
  revalidatePath("/rewards");
  return { status: "success", message: "Points correction recorded." };
}

export async function issueReplacementCoupon(_: RewardResult, form: FormData): Promise<RewardResult> {
  if (form.get("confirmed") !== "yes") {
    return { status: "error", message: "Confirm the replacement coupon before continuing." };
  }
  if (!(await getSessionSummary()).isActiveAdmin) {
    return { status: "error", message: "Active administrator required." };
  }
  const originalVoucherId = field(form, "original_voucher_id");
  const requestKey = field(form, "request");
  const reason = field(form, "reason");
  if (!isValidUuid(originalVoucherId) || !isValidUuid(requestKey) || !reason || reason.length > 500) {
    return { status: "error", message: "Enter a valid consumed voucher ID and audit reason." };
  }
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("admin_issue_replacement_reward_coupon", {
    p_original_voucher_id: originalVoucherId,
    p_request_key: requestKey,
    p_reason: reason,
  });
  if (!result || result.error) {
    const msg = result?.error?.message ?? "";
    const known = [
      "Only a consumed coupon linked to a paid checkout can be replaced",
      "A replacement coupon has already been issued for this voucher",
      "Original checkout still has unresolved orders, disputes, or refunds",
      "Campaign is ended, paused, or outside its active window",
      "Campaign terms no longer match the original voucher terms",
      "Campaign issuance or per-account limit reached",
      "Campaign uncommitted budget is insufficient for replacement",
    ];
    return {
      status: "error",
      message: known.includes(msg)
        ? `${msg}.`
        : "The replacement coupon could not be issued. Check the voucher and campaign state.",
    };
  }
  revalidatePath("/admin/rewards");
  revalidatePath("/rewards");
  return { status: "success", message: "Replacement coupon issued and recorded in the audit log." };
}

export async function resolveLatePaymentCoupon(_: RewardResult, form: FormData): Promise<RewardResult> {
  if (form.get("confirmed") !== "yes") {
    return { status: "error", message: "Confirm the late-payment resolution before continuing." };
  }
  if (!(await getSessionSummary()).isActiveAdmin) {
    return { status: "error", message: "Active administrator required." };
  }
  const checkoutSessionId = field(form, "checkout_session_id");
  const resolution = field(form, "resolution");
  const reason = field(form, "reason");
  if (
    !isValidUuid(checkoutSessionId) ||
    (resolution !== "refunded_late_payment" && resolution !== "accepted_settlement") ||
    !reason ||
    reason.length > 500
  ) {
    return { status: "error", message: "Enter a valid checkout session ID, resolution path, and audit reason." };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Administrator session is unavailable." };
  }
  const result = await executeAuthorisedLatePaymentResolution({
    checkoutSessionId,
    resolution,
    reason,
    adminClient: supabase,
  });
  if (!result.ok) {
    return { status: "error", message: result.error ?? "Late-payment resolution could not be completed." };
  }
  revalidatePath("/admin/rewards");
  revalidatePath("/rewards");
  return {
    status: "success",
    message: `Late-payment resolved (${result.outcome ?? "completed"} · Ref ${result.executionRef ?? "recorded"}).`,
  };
}
