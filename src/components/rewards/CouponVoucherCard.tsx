import type { ReactNode } from "react";
import { CalendarClock, Gift, Layers, Ticket } from "lucide-react";
import { formatSenToRm } from "@/lib/format";
import { formatRewardDate, LISTING_TYPES, type ListingType } from "@/lib/rewards";

export interface CouponVoucherCardProps {
  name: string;
  description?: string | null;
  discountSen: number;
  minimumSpendSen: number;
  pointsCost: number;
  eligibleListingTypes: readonly ListingType[];
  validityDays: number;
  endsAt?: string | null;
  statusNote?: string | null;
  badgeText?: string | null;
  footer?: ReactNode;
  preview?: boolean;
}

// UI: REWARDS COUPON CARD & REDEEM BUTTON — Member voucher/coupon card on /rewards
export function CouponVoucherCard({
  name,
  description,
  discountSen,
  minimumSpendSen,
  pointsCost,
  eligibleListingTypes,
  validityDays,
  endsAt,
  statusNote,
  badgeText,
  footer,
  preview = false,
}: CouponVoucherCardProps) {
  const isFree = pointsCost === 0;
  const accentBar = isFree ? "bg-[#00A3A6]" : "bg-[#4E2A84]";
  const badgeStyle = isFree
    ? "bg-[#E6F6F6] text-[#007375] border-[#B8E6E7]"
    : "bg-[#F3EEF9] text-[#4E2A84] border-[#DDD2EE]";
  const iconBox = isFree
    ? "bg-[#E6F6F6] text-[#008386]"
    : "bg-[#F3EEF9] text-[#4E2A84]";

  const validDiscount = Number.isFinite(discountSen) && discountSen > 0;
  const validMinSpend = Number.isFinite(minimumSpendSen) && minimumSpendSen >= 0;

  return (
    <article className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#E5E5EA] bg-white shadow-[0_1px_2px_rgba(29,29,31,0.04)] transition-shadow hover:shadow-[0_4px_12px_rgba(29,29,31,0.06)]">
      <div className={`h-1.5 w-full ${accentBar}`} aria-hidden="true" />
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${iconBox}`}>
              {isFree ? <Gift size={19} aria-hidden="true" /> : <Ticket size={19} aria-hidden="true" />}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}>
                  {badgeText ?? (isFree ? "Free Coupon" : `${pointsCost.toLocaleString("en-MY")} BU Points`)}
                </span>
                {preview && (
                  <span className="inline-flex items-center rounded-full bg-[#F5F5F7] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73]">
                    Live preview
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-2xl font-bold tracking-[-0.025em] text-[#1D1D1F] tabular-nums">
                {validDiscount ? `${formatSenToRm(discountSen)} OFF` : "RM — OFF"}
              </p>
              <h4 className="mt-0.5 break-words text-sm font-semibold text-[#1D1D1F]">
                {name.trim() || "Untitled campaign"}
              </h4>
            </div>
          </div>
        </div>

        {description && (
          <p className="mt-2.5 break-words text-xs leading-relaxed text-[#6E6E73]">
            {description}
          </p>
        )}

        <div className="mt-3.5 space-y-1.5 text-xs text-[#4A4656]">
          <p className="font-medium text-[#1D1D1F] tabular-nums">
            Min. spend {validMinSpend ? formatSenToRm(minimumSpendSen) : "RM —"} on eligible items
          </p>
          <p className="flex items-center gap-1.5 text-[#6E6E73]">
            <Layers size={13} className="shrink-0" aria-hidden="true" />
            <span className="break-words">
              {eligibleListingTypes.length > 0
                ? eligibleListingTypes.map((kind) => LISTING_TYPES[kind] ?? kind).join(" · ")
                : "Select at least one listing type"}
            </span>
          </p>
          <p className="flex items-center gap-1.5 text-[#6E6E73]">
            <CalendarClock size={13} className="shrink-0" aria-hidden="true" />
            <span>
              Valid {validityDays > 0 ? `${validityDays} day${validityDays === 1 ? "" : "s"}` : "—"} from claim
              {endsAt ? ` · ends ${formatRewardDate(endsAt)}` : ""}
            </span>
          </p>
        </div>

        {footer && (
          <div className="mt-4 border-t border-dashed border-[#DFDFE6] pt-3.5">
            {statusNote && <p className="mb-2 text-xs font-medium text-[#6E6E73]">{statusNote}</p>}
            {footer}
          </div>
        )}
      </div>
    </article>
  );
}
