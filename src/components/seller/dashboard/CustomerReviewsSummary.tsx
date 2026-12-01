import Link from "next/link";
import { ArrowRight, Star } from "lucide-react";

interface CustomerReviewsSummaryProps {
  averageRating: number;
  verifiedReviewCount: number;
}

export function CustomerReviewsSummary({
  averageRating,
  verifiedReviewCount,
}: CustomerReviewsSummaryProps) {
  const clampedRating = Math.max(0, Math.min(5, averageRating));

  return (
    <section
      aria-labelledby="customer-reviews-heading"
      className="rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Star
            className="h-[18px] w-[18px] text-[#4E2A84]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <h2
            id="customer-reviews-heading"
            className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
          >
            Customer reviews
          </h2>
        </div>

        <Link
          href="/seller/reviews"
          className="group inline-flex items-center gap-1 text-[13px] font-semibold text-[#4E2A84] hover:text-[#381C63]"
        >
          <span>View all</span>
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>

      {verifiedReviewCount === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 py-5 text-center">
          <p className="text-[13.5px] font-semibold text-[#14121A]">
            No verified reviews yet
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B6779]">
            Ratings from completed orders will appear here.
          </p>
        </div>
      ) : (
        <div className="mt-4 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-baseline gap-1">
              <span className="tabular-price text-[30px] font-bold leading-none tracking-[-0.03em] text-[#14121A]">
                {clampedRating.toFixed(1)}
              </span>
              <span className="text-[14px] font-medium text-[#7A7589]">/ 5</span>
            </div>

            {/* Accurate 5-star fill representation */}
            <div
              className="mt-2 flex items-center gap-1"
              role="img"
              aria-label={`Rated ${clampedRating.toFixed(1)} out of 5 stars`}
            >
              {[1, 2, 3, 4, 5].map((starIndex) => {
                const fillPct = Math.max(
                  0,
                  Math.min(100, (clampedRating - (starIndex - 1)) * 100)
                );
                return (
                  <span
                    key={starIndex}
                    className="relative inline-block h-[18px] w-[18px]"
                  >
                    <Star
                      className="h-[18px] w-[18px] text-[#E2E0EB]"
                      fill="#E2E0EB"
                      aria-hidden="true"
                    />
                    {fillPct > 0 ? (
                      <span
                        className="absolute inset-y-0 left-0 overflow-hidden"
                        style={{ width: `${fillPct}%` }}
                      >
                        <Star
                          className="h-[18px] w-[18px] text-[#4E2A84]"
                          fill="#4E2A84"
                          aria-hidden="true"
                        />
                      </span>
                    ) : null}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="border-l border-[#F0EEF3] pl-5 text-left">
            <p className="tabular-price text-[24px] font-bold leading-none text-[#14121A]">
              {verifiedReviewCount}
            </p>
            <p className="mt-1 text-[12px] text-[#6B6779]">
              verified {verifiedReviewCount === 1 ? "review" : "reviews"}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
