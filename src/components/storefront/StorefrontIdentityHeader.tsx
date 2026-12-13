import type { ReactNode } from "react";
import {
  BadgeCheck,
  Clock,
  MapPin,
  ShoppingBag,
  Star,
} from "lucide-react";
import { REVIEW_STAR_COLOR } from "@/lib/reviews/validation";

interface StorefrontIdentityHeaderProps {
  variant: "preview" | "public";
  shopName: string;
  description: string;
  businessInfo?: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  isVerifiedStudent?: boolean;
  faculty?: string | null;
  isOpen: boolean;
  /** Public-only trust metrics */
  averageRating?: number | null;
  reviewCount?: number;
  completedOrdersCount?: number;
  campusLabel?: string;
  /** Right-side buyer action buttons (Report / Block) on public storefront */
  actions?: ReactNode;
}

// UI: STOREFRONT BANNER & LOGO — Seller shop banner, logo, and status header (/store/[sellerId])
export function StorefrontIdentityHeader({
  variant,
  shopName,
  description,
  businessInfo,
  logoUrl,
  bannerUrl,
  isVerifiedStudent = true,
  faculty,
  isOpen,
  averageRating = null,
  reviewCount = 0,
  completedOrdersCount = 0,
  campusLabel = "UMSKAL Campus",
  actions,
}: StorefrontIdentityHeaderProps) {
  const displayTitle = shopName.trim() || "Your Campus Storefront";
  const initials = displayTitle
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "BU";

  const isPreview = variant === "preview";

  return (
    <div
      className={`overflow-hidden border border-[#ECEAF2] bg-white ${
        isPreview
          ? "rounded-[18px] shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          : "rounded-[20px] shadow-[0_2px_10px_rgba(20,18,26,0.04)]"
      }`}
    >
      {/* 4:1 Storefront Banner (matches 4:1 banner adjustment frame) */}
      {bannerUrl ? (
        <div className="aspect-[4/1] w-full overflow-hidden bg-[#F0EEF3]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={bannerUrl}
            alt={`${displayTitle} banner`}
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className={`w-full bg-[#EDE5F6] ${isPreview ? "h-12" : "h-16 sm:h-20"}`}
        />
      )}

      {/* Storefront Identity Content */}
      <div className={isPreview ? "p-4 sm:p-5" : "p-5 sm:p-6"}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5 sm:gap-4">
            {/* 1:1 Logo Avatar */}
            {logoUrl ? (
              <div
                className={`shrink-0 overflow-hidden rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] ${
                  isPreview ? "h-14 w-14" : "h-16 w-16 sm:h-[72px] sm:w-[72px]"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logoUrl}
                  alt={`${displayTitle} logo`}
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <span
                aria-hidden="true"
                className={`flex shrink-0 items-center justify-center rounded-2xl bg-[#4E2A84] font-bold text-white ${
                  isPreview
                    ? "h-14 w-14 text-[17px]"
                    : "h-16 w-16 text-[20px] sm:h-[72px] sm:w-[72px]"
                }`}
              >
                {initials}
              </span>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {isPreview ? (
                  <h3 className="truncate text-[18px] font-bold tracking-[-0.015em] text-[#14121A]">
                    {displayTitle}
                  </h3>
                ) : (
                  <h1 className="text-[24px] font-bold leading-tight tracking-[-0.025em] text-[#14121A] sm:text-[28px]">
                    {displayTitle}
                  </h1>
                )}

                {isVerifiedStudent ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#DDF5F2] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#008386]">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isPreview ? "Verified Student" : "Verified UMS Student"}
                    </span>
                  </span>
                ) : null}

                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                    isOpen
                      ? "bg-[#ECFDF3] text-[#027A48]"
                      : "bg-[#FEF2F2] text-[#B42318]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      isOpen ? "bg-[#027A48]" : "bg-[#B42318]"
                    }`}
                  />
                  <span>{isOpen ? "Open" : "Closed"}</span>
                </span>
              </div>

              {faculty ? (
                <p className="mt-1 text-[12.5px] font-medium text-[#5B5668]">
                  {faculty}
                </p>
              ) : null}

              <p className="mt-2 max-w-2xl whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#4A4656]">
                {description.trim() ||
                  (isPreview
                    ? "No storefront bio added yet. Write a short description so UMS buyers know what you offer."
                    : "Campus student seller at Universiti Malaysia Sabah (UMSKAL).")}
              </p>

              {businessInfo?.trim() ? (
                <p className="mt-2 inline-flex items-start gap-1.5 whitespace-pre-wrap break-words text-[12.5px] font-medium text-[#4E2A84]">
                  <Clock
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{businessInfo.trim()}</span>
                </p>
              ) : null}

              {/* Public Trust Row */}
              {!isPreview ? (
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-[#5B5668]">
                  <span className="tabular-price inline-flex items-center gap-1.5 font-medium text-[#14121A]">
                    <Star
                      className="h-4 w-4 shrink-0"
                      style={
                        averageRating !== null
                          ? { color: REVIEW_STAR_COLOR, fill: REVIEW_STAR_COLOR }
                          : { color: "#C5C1D0" }
                      }
                      aria-hidden="true"
                    />
                    {averageRating !== null ? (
                      <span>
                        <strong>{averageRating.toFixed(1)}</strong> ({reviewCount}{" "}
                        verified {reviewCount === 1 ? "review" : "reviews"})
                      </span>
                    ) : (
                      <span className="text-[#6B6779]">Not rated yet</span>
                    )}
                  </span>

                  <span className="tabular-price inline-flex items-center gap-1.5">
                    <ShoppingBag
                      className="h-3.5 w-3.5 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                    <span>
                      {completedOrdersCount} completed{" "}
                      {completedOrdersCount === 1 ? "order" : "orders"}
                    </span>
                  </span>

                  <span className="inline-flex items-center gap-1.5">
                    <MapPin
                      className="h-3.5 w-3.5 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                    <span>{campusLabel}</span>
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {actions ? <div className="shrink-0">{actions}</div> : null}
        </div>
      </div>
    </div>
  );
}
