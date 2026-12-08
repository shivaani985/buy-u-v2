"use client";

import Link from "next/link";
import { AlertCircle, Check, Loader2, RefreshCw, Tag, X } from "lucide-react";
import { formatSenToRm } from "@/lib/format";
import {
  formatRewardDate,
  LISTING_TYPES,
  type CheckoutCouponOption,
  type CheckoutCouponsPayload,
} from "@/lib/rewards";

interface CheckoutCouponSelectorProps {
  couponsState: CheckoutCouponsPayload;
  selectedVoucherId: string | null;
  loading?: boolean;
  error?: string | null;
  disabled?: boolean;
  onSelect: (voucherId: string | null) => void;
  onRetry?: () => void;
}

export function CheckoutCouponSelector({
  couponsState,
  selectedVoucherId,
  loading = false,
  error = null,
  disabled = false,
  onSelect,
  onRetry,
}: CheckoutCouponSelectorProps) {
  const available = couponsState.coupons.filter((c) => c.eligible);
  const ineligible = couponsState.coupons.filter((c) => !c.eligible);
  const applied = couponsState.coupons.find(
    (c) => c.id === selectedVoucherId && c.eligible
  );

  if (!loading && !error && !couponsState.eligible_member) {
    return null;
  }

  return (
    <section
      aria-labelledby="checkout-coupon-heading"
      className="mt-4 rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 shrink-0 text-[#4E2A84]" aria-hidden="true" />
          <h3 id="checkout-coupon-heading" className="text-xs font-bold text-[#14121A]">
            Buy-U Rewards Coupon
          </h3>
        </div>
        {applied ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelect(null)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E0EB] bg-white px-2 py-1 text-[11px] font-semibold text-[#4A4656] transition hover:border-[#B42318] hover:text-[#B42318] disabled:opacity-50"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>Remove</span>
          </button>
        ) : null}
      </div>

      {loading ? (
        <p role="status" className="mt-2.5 flex items-center gap-2 text-xs text-[#4A4656]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4E2A84]" aria-hidden="true" />
          <span>Checking available coupons...</span>
        </p>
      ) : error ? (
        <div role="alert" className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[#F5C2C0] bg-[#FEF2F2] px-2.5 py-2 text-xs text-[#B42318]">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </span>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2 py-1 font-semibold text-[#4E2A84] ring-1 ring-[#E2E0EB] hover:bg-[#EDE5F6]"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Retry</span>
            </button>
          ) : null}
        </div>
      ) : !couponsState.discounted_checkout ? (
        <p className="mt-2 text-xs text-[#4A4656]">
          Coupon redemption at checkout is currently unavailable. Your checkout will proceed at full price.
        </p>
      ) : couponsState.coupons.length === 0 ? (
        <p className="mt-2 text-xs text-[#4A4656]">
          No available coupons in your wallet. Visit <Link href="/rewards" className="font-semibold text-[#4E2A84] underline">My Rewards</Link> to claim offers.
        </p>
      ) : (
        <div className="mt-2.5 space-y-2">
          {available.length > 0 ? (
            <ul className="space-y-1.5" aria-label="Eligible coupons">
              {available.map((coupon) => {
                const isSelected = applied?.id === coupon.id;
                return (
                  <li key={coupon.id}>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={isSelected}
                      onClick={() => onSelect(isSelected ? null : coupon.id)}
                      className={`w-full rounded-xl border p-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-60 ${
                        isSelected
                          ? "border-[#4E2A84] bg-[#EDE5F6]/70"
                          : "border-[#E2E0EB] bg-white hover:border-[#4E2A84]/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[#14121A]">
                            {formatSenToRm(coupon.discount_sen)} OFF · {coupon.campaign_name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#4A4656]">
                            Min. {formatSenToRm(coupon.minimum_spend_sen)} ·{" "}
                            {coupon.eligible_listing_types
                              .map((t) => LISTING_TYPES[t] ?? t)
                              .join(", ")}
                          </p>
                          <p className="mt-0.5 text-[10px] text-[#6B6779]">
                            Expires {formatRewardDate(coupon.expires_at)}
                          </p>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            isSelected
                              ? "bg-[#4E2A84] text-white"
                              : "bg-[#F0EEF3] text-[#4E2A84]"
                          }`}
                        >
                          {isSelected ? (
                            <>
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>Applied</span>
                            </>
                          ) : (
                            <span>Apply</span>
                          )}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-[#4A4656]">
              None of your wallet coupons match the items in this checkout.
            </p>
          )}

          {ineligible.length > 0 ? (
            <details className="rounded-lg border border-[#E2E0EB] bg-white px-2.5 py-2">
              <summary className="cursor-pointer text-[11px] font-semibold text-[#4A4656]">
                Unavailable for this checkout ({ineligible.length})
              </summary>
              <ul className="mt-2 space-y-1.5 border-t border-[#F0EEF3] pt-2">
                {ineligible.map((coupon: CheckoutCouponOption) => (
                  <li
                    key={coupon.id}
                    className="rounded-lg bg-[#F7F7F9] px-2.5 py-2 text-[11px] text-[#4A4656]"
                  >
                    <p className="font-semibold text-[#14121A]">
                      {formatSenToRm(coupon.discount_sen)} OFF · {coupon.campaign_name}
                    </p>
                    <p className="mt-0.5 text-[#B54708]">
                      {coupon.ineligibility_reason || "Not eligible for this checkout."}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </section>
  );
}
