export const REWARDS_PAGE_SIZE = 12;
export const LISTING_TYPES = {
  pre_loved: "Pre-loved items",
  business: "Student business & food",
  service: "Paid services",
} as const;
export const CAMPAIGN_STATUSES = ["draft", "scheduled", "active", "paused", "ended"] as const;
export type ListingType = keyof typeof LISTING_TYPES;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

type CouponTerms = {
  discount_sen: number;
  minimum_spend_sen: number;
  points_cost: number;
  eligible_listing_types: ListingType[];
};

export type CouponOffer = CouponTerms & {
  id: string;
  name: string;
  description: string;
  validity_days: number;
  ends_at: string;
  availability: "open" | "account_limit" | "unavailable";
};

export type MemberRewards = {
  balance: number;
  points_capture: boolean;
  coupon_issuance: boolean;
  discounted_checkout: boolean;
  campaigns: CouponOffer[];
  wallet: (CouponTerms & {
    id: string;
    status: "available" | "reserved" | "used" | "expired" | "revoked";
    issued_at: string;
    expires_at: string;
    used_at: string | null;
    awaiting_expiry: boolean;
  })[];
  history: {
    id: string;
    event_type: string;
    source_type: string;
    points_delta: number;
    created_at: string;
  }[];
};

export type AdminCampaign = {
  campaign: CouponTerms & {
    id: string;
    name: string;
    description: string;
    issuance_limit: number;
    per_account_limit: number;
    budget_sen: number;
    starts_at: string;
    ends_at: string;
    validity_days: number;
    status: CampaignStatus;
  };
  issued: number;
  available: number;
  reserved: number;
  used: number;
  expired: number;
  revoked: number;
  outstanding_sen: number;
  gross_consumed_sen: number;
  uncommitted_sen: number;
};

export type CouponPreset = Pick<CouponOffer, "name" | "discount_sen" | "minimum_spend_sen" | "points_cost">;
export type RewardsAudit = {
  corrections_enabled: boolean;
  entries: {
    id: number;
    created_at: string;
    action: "rewards_campaign_saved" | "rewards_points_adjusted" | "rewards_coupon_replaced" | "rewards_late_payment_coupon_resolved";
    target_id: string;
    reason: string;
    campaign_name: string | null;
    points_delta: string | null;
  }[];
};

export type CheckoutCouponOption = {
  id: string;
  campaign_name: string;
  discount_sen: number;
  minimum_spend_sen: number;
  eligible_listing_types: ListingType[];
  expires_at: string;
  eligible_subtotal_sen: number;
  eligible: boolean;
  ineligibility_reason: string | null;
};

export type CheckoutCouponsPayload = {
  discounted_checkout: boolean;
  eligible_member: boolean;
  coupons: CheckoutCouponOption[];
};

export type AdminSubsidyReportRow = {
  campaign_id: string;
  campaign_name: string;
  status: CampaignStatus;
  budget_sen: number;
  outstanding_sen: number;
  gross_consumed_sen: number;
  recovered_subsidy_sen: number;
  net_subsidy_cost_sen: number;
  uncommitted_sen: number;
  replacements_issued: number;
};

/**
 * Deterministic integer-sen largest-remainder allocation across items/orders.
 * Tie-breaker: ascending stable `id`.
 */
export function allocateLargestRemainderSen<T extends { id: string; weightSen: number }>(
  totalDiscountSen: number,
  targets: T[]
): Map<string, number> {
  const result = new Map<string, number>();
  const eligible = targets.filter((t) => t.weightSen > 0);
  const totalWeight = eligible.reduce((s, t) => s + t.weightSen, 0);
  if (totalDiscountSen <= 0 || totalWeight <= 0) {
    for (const t of targets) result.set(t.id, 0);
    return result;
  }
  const cappedDiscount = Math.min(Math.floor(totalDiscountSen), totalWeight);
  const entries = eligible.map((t) => {
    const num = cappedDiscount * t.weightSen;
    const base = Math.floor(num / totalWeight);
    return { id: t.id, base, rem: num % totalWeight };
  });
  let leftover = cappedDiscount - entries.reduce((s, e) => s + e.base, 0);
  entries.sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.id.localeCompare(b.id)));
  for (const t of targets) result.set(t.id, 0);
  for (const e of entries) {
    const bonus = leftover > 0 ? 1 : 0;
    if (bonus) leftover -= 1;
    result.set(e.id, e.base + bonus);
  }
  return result;
}

export type RewardResult = { status: "idle" | "success" | "error"; message: string };
export const INITIAL_REWARD_RESULT: RewardResult = { status: "idle", message: "" };

export function rewardsOffset(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{1,6}$/.test(value)) return 0;
  return Math.min(120000, Math.floor(Number(value) / REWARDS_PAGE_SIZE) * REWARDS_PAGE_SIZE);
}

export const MAX_CAMPAIGN_ISSUANCE_LIMIT = 2147483647;

export function couponSen(value: string, max = 2147483647): number | null {
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) return null;
  const sen = Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
  return sen <= max ? sen : null;
}

// LOGIC: REWARD COUPON ISSUANCE LIMIT — Exact integer-sen floor(budget / discount) for new coupon campaigns
export function computeCampaignIssuanceLimit(
  budgetSen: number | null,
  discountSen: number | null,
): number | null {
  if (
    budgetSen === null ||
    discountSen === null ||
    !Number.isSafeInteger(budgetSen) ||
    !Number.isSafeInteger(discountSen) ||
    discountSen <= 0 ||
    budgetSen < discountSen
  ) {
    return null;
  }
  const limit = Math.floor(budgetSen / discountSen);
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= MAX_CAMPAIGN_ISSUANCE_LIMIT
    ? limit
    : null;
}

export function validateNewCampaignIssuanceLimit(input: {
  budgetSen: number | null;
  discountSen: number | null;
  submittedQuantity: number | null;
}): { ok: true; issuanceLimit: number } | { ok: false; message: string } {
  if (input.discountSen === null || input.discountSen <= 0 || input.budgetSen === null) {
    return {
      ok: false,
      message: "Check the amounts, issuance limits, dates and validity. Minimum spend and budget must cover the discount.",
    };
  }
  if (input.budgetSen < input.discountSen) {
    return { ok: false, message: "The budget must cover at least one coupon." };
  }
  const expected = computeCampaignIssuanceLimit(input.budgetSen, input.discountSen);
  if (expected === null) {
    return {
      ok: false,
      message: "The calculated total issuance limit exceeds the supported maximum.",
    };
  }
  if (input.submittedQuantity === null || input.submittedQuantity !== expected) {
    return {
      ok: false,
      message: "Total issuance limit must match the calculated capacity for the entered budget and discount.",
    };
  }
  return { ok: true, issuanceLimit: expected };
}

export function fromMytInput(value: string): string | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const date = new Date(value + ":00+08:00");
  return Number.isFinite(date.getTime()) && toMytInput(date.toISOString()) === value ? date.toISOString() : null;
}

export function toMytInput(value: string): string {
  return new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

const rewardDate = new Intl.DateTimeFormat("en-MY", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  timeZone: "Asia/Kuala_Lumpur",
});

export function formatRewardDate(value: string): string {
  return rewardDate.format(new Date(value)) + " MYT";
}

export function rewardHistoryLabel(event: MemberRewards["history"][number]): string {
  switch (event.event_type) {
    case "verification": return "University account verified";
    case "buyer_earned": return "Eligible purchase completed";
    case "seller_earned": return "Eligible sale completed";
    case "voucher_redeemed": return "Coupon redeemed";
    case "admin_adjustment": return "Administrative correction";
    case "reversal": return event.source_type === "voucher" && event.points_delta > 0 ? "Coupon points restored" : "Points reversed";
    default: return "Points activity";
  }
}
