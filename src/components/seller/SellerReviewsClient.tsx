"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  Loader2,
  MessageSquare,
  Package,
  Pencil,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  UserRound,
  X,
} from "lucide-react";
import { respondToReviewAction } from "@/app/marketplace-actions";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { formatMytDateTime } from "@/lib/financials/policy";
import {
  filterSortPaginateSellerReviews,
  SELLER_REVIEW_RESPONSE_MAX,
  SELLER_REVIEW_RESPONSE_MIN,
  type SellerReviewedListingInfo,
  type SellerReviewFilterTab,
  type SellerReviewItem,
  type SellerReviewSortOption,
  type SellerReviewStats,
} from "@/lib/reviews/seller-reviews";
import { REVIEW_STAR_COLOR } from "@/lib/reviews/validation";

export type { SellerReviewItem };

interface SellerReviewsClientProps {
  available: boolean;
  unavailableReason?: string;
  reviews: SellerReviewItem[];
  stats: SellerReviewStats;
}

const PAGE_SIZE = 10;

function formatMytDateOnly(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function FractionalStars({
  rating,
  sizeClass = "h-4 w-4",
}: {
  rating: number;
  sizeClass?: string;
}) {
  const clamped = Math.max(0, Math.min(5, rating));
  return (
    <span
      className="inline-flex items-center gap-0.5"
      aria-label={`${clamped.toFixed(1)} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((starIndex) => {
        const fillPercent = Math.max(
          0,
          Math.min(100, (clamped - (starIndex - 1)) * 100)
        );
        return (
          <span key={starIndex} className={`relative inline-block ${sizeClass}`}>
            <Star
              className={`${sizeClass} text-[#E2E0EB]`}
              fill="#E2E0EB"
              aria-hidden="true"
            />
            {fillPercent > 0 ? (
              <span
                className="absolute inset-0 overflow-hidden"
                style={{ width: `${fillPercent}%` }}
              >
                <Star
                  className={sizeClass}
                  style={{ color: REVIEW_STAR_COLOR }}
                  fill={REVIEW_STAR_COLOR}
                  aria-hidden="true"
                />
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

function ReviewedListingRow({
  item,
  label,
}: {
  item: SellerReviewedListingInfo;
  label: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      {item.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.thumbnailUrl}
          alt={item.title}
          className="h-12 w-12 shrink-0 rounded-xl border border-[#ECEAF2] object-cover bg-[#F7F7F9]"
        />
      ) : (
        <div
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#ECEAF2] bg-[#F0EEF3] text-[#7A7589]"
          aria-hidden="true"
        >
          <Package className="h-5 w-5" />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-[#7A7589]">{label}</p>
        {item.href ? (
          <Link
            href={item.href}
            className="group inline-flex max-w-full items-center gap-1 text-[13.5px] font-semibold text-[#14121A] transition-colors hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
          >
            <span className="truncate">{item.title}</span>
            <ExternalLink
              className="h-3.5 w-3.5 shrink-0 text-[#9B96A8] transition-colors group-hover:text-[#4E2A84]"
              aria-hidden="true"
            />
          </Link>
        ) : (
          <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
            {item.title}
            {item.isDeleted ? (
              <span className="ml-1.5 text-[11px] font-medium text-[#7A7589]">
                (No longer listed)
              </span>
            ) : null}
          </p>
        )}

        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#5B5668]">
          {item.listingTypeLabel ? <span>{item.listingTypeLabel}</span> : null}
          {item.listingTypeLabel && item.variationLabel ? (
            <span aria-hidden="true">·</span>
          ) : null}
          {item.variationLabel ? (
            <span className="truncate">{item.variationLabel}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function SellerReviewsClient({
  available,
  unavailableReason,
  reviews,
  stats,
}: SellerReviewsClientProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const lightboxTriggerRef = useRef<HTMLButtonElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);

  const [tab, setTab] = useState<SellerReviewFilterTab>("all");
  const [starFilter, setStarFilter] = useState<number | null>(null);
  const [sort, setSort] = useState<SellerReviewSortOption>("newest");
  const [page, setPage] = useState(1);

  const [openReplyId, setOpenReplyId] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [feedbackById, setFeedbackById] = useState<
    Record<string, { type: "success" | "error"; text: string }>
  >({});

  const [lightbox, setLightbox] = useState<{
    url: string;
    alt: string;
  } | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    lightboxCloseRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setLightbox(null);
        lightboxTriggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);

  const paginated = useMemo(
    () =>
      filterSortPaginateSellerReviews(reviews, {
        tab,
        starFilter,
        sort,
        page,
        pageSize: PAGE_SIZE,
      }),
    [reviews, tab, starFilter, sort, page]
  );

  function openReplyForm(review: SellerReviewItem) {
    setOpenReplyId(review.id);
    setReplyDrafts((prev) => ({
      ...prev,
      [review.id]: prev[review.id] ?? review.sellerResponse ?? "",
    }));
    setFeedbackById((prev) => {
      const next = { ...prev };
      delete next[review.id];
      return next;
    });
  }

  function closeReplyForm(reviewId: string) {
    if (submittingId === reviewId) return;
    setOpenReplyId(null);
  }

  async function handleSubmitReply(reviewId: string) {
    if (inFlightRef.current) return;
    const text = (replyDrafts[reviewId] ?? "").trim();
    if (text.length < SELLER_REVIEW_RESPONSE_MIN) {
      setFeedbackById((prev) => ({
        ...prev,
        [reviewId]: {
          type: "error",
          text: `Reply must be at least ${SELLER_REVIEW_RESPONSE_MIN} characters.`,
        },
      }));
      return;
    }
    if (text.length > SELLER_REVIEW_RESPONSE_MAX) {
      setFeedbackById((prev) => ({
        ...prev,
        [reviewId]: {
          type: "error",
          text: `Reply must be ${SELLER_REVIEW_RESPONSE_MAX} characters or fewer.`,
        },
      }));
      return;
    }

    inFlightRef.current = true;
    setSubmittingId(reviewId);
    setFeedbackById((prev) => {
      const next = { ...prev };
      delete next[reviewId];
      return next;
    });

    try {
      const res = await respondToReviewAction({ reviewId, response: text });
      setFeedbackById((prev) => ({
        ...prev,
        [reviewId]: {
          type: res.ok ? "success" : "error",
          text: res.message,
        },
      }));
      if (res.ok) {
        setOpenReplyId(null);
        router.refresh();
      }
    } catch {
      setFeedbackById((prev) => ({
        ...prev,
        [reviewId]: {
          type: "error",
          text: "Could not save your reply right now. Please try again.",
        },
      }));
    } finally {
      inFlightRef.current = false;
      setSubmittingId(null);
    }
  }

  const hasActiveFilters = tab !== "all" || starFilter !== null;

  return (
    <div className="space-y-4">
      {/* Unavailable Data Alert */}
      {!available ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3.5 text-[13px] text-[#B42318]"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {unavailableReason ||
                "Verified seller reviews are temporarily unavailable."}
            </span>
          </span>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-white px-3 text-[12.5px] font-semibold text-[#B42318] hover:bg-[#FFF5F5]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : null}

      {/* Top Row: Two Adjacent Summary Cards (R12) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Card 1: Overall Seller Rating */}
        <section
          aria-labelledby="overall-rating-heading"
          className="rounded-[18px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-5"
        >
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EDE5F6] text-[#4E2A84]">
              <Star className="h-6 w-6 fill-[#4E2A84]" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2
                id="overall-rating-heading"
                className="text-[13.5px] font-medium text-[#4A4656]"
              >
                Overall Seller Rating
              </h2>
              {!available ? (
                <p className="mt-1.5 text-[24px] font-bold leading-tight text-[#14121A]">
                  Unavailable
                </p>
              ) : stats.averageRating !== null ? (
                <>
                  <p className="tabular-price mt-1 text-[34px] font-bold leading-[1.1] tracking-[-0.03em] text-[#14121A]">
                    {stats.averageRating.toFixed(1)}{" "}
                    <span className="text-[22px] font-semibold text-[#6B6779]">
                      / 5
                    </span>
                  </p>
                  <div className="mt-2">
                    <FractionalStars
                      rating={stats.averageRating}
                      sizeClass="h-5 w-5"
                    />
                  </div>
                  <p className="mt-2 text-[13px] text-[#4A4656]">
                    Based on {stats.totalReviews} verified{" "}
                    {stats.totalReviews === 1 ? "review" : "reviews"}
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-1.5 text-[22px] font-bold leading-tight text-[#14121A]">
                    No ratings yet
                  </p>
                  <p className="mt-1.5 text-[13px] text-[#4A4656]">
                    Verified buyer ratings will appear here after completed
                    orders are reviewed.
                  </p>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Card 2: Rating Distribution */}
        <section
          aria-labelledby="rating-distribution-heading"
          className="rounded-[18px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-7"
        >
          <h2
            id="rating-distribution-heading"
            className="text-[15.5px] font-semibold text-[#14121A]"
          >
            Rating Distribution
          </h2>
          <div className="mt-3.5 space-y-2.5">
            {([5, 4, 3, 2, 1] as const).map((star) => {
              const count = available ? stats.distribution[star] : 0;
              const pct =
                available && stats.totalReviews > 0
                  ? Math.round((count / stats.totalReviews) * 100)
                  : 0;
              const isSelected = starFilter === star;
              return (
                <button
                  key={star}
                  type="button"
                  disabled={!available}
                  onClick={() => {
                    setStarFilter(isSelected ? null : star);
                    setPage(1);
                  }}
                  aria-pressed={isSelected}
                  className={`group flex w-full cursor-pointer items-center gap-3 rounded-lg px-1.5 py-0.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-default ${
                    isSelected ? "bg-[#F5F0FC]" : "hover:bg-[#F7F7F9]"
                  }`}
                >
                  <span className="tabular-price flex w-9 shrink-0 items-center gap-1 text-[13px] font-semibold text-[#14121A]">
                    <span>{star}</span>
                    <Star
                      className="h-3.5 w-3.5"
                      style={{ color: REVIEW_STAR_COLOR }}
                      fill={REVIEW_STAR_COLOR}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#F0EEF3]">
                    <span
                      className="block h-full rounded-full bg-[#4E2A84] transition-[width] duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                  <span className="tabular-price w-8 shrink-0 text-right text-[13px] font-medium text-[#4A4656]">
                    {available ? count : "—"}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Main Customer Reviews Management Container */}
      <section
        aria-labelledby="customer-reviews-heading"
        className="rounded-[18px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      >
        {/* Header + Controls */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id="customer-reviews-heading"
              className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
            >
              Customer Reviews ({available ? stats.totalReviews : "—"})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Star rating filter */}
            <label className="sr-only" htmlFor="reviews-star-filter">
              Filter by star rating
            </label>
            <div className="relative inline-flex items-center">
              <SlidersHorizontal
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6B6779]"
                aria-hidden="true"
              />
              <select
                id="reviews-star-filter"
                value={starFilter === null ? "all" : String(starFilter)}
                onChange={(e) => {
                  const v = e.target.value;
                  setStarFilter(v === "all" ? null : Number(v));
                  setPage(1);
                }}
                className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white pl-8 pr-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
              >
                <option value="all">All Stars</option>
                <option value="5">5 Stars</option>
                <option value="4">4 Stars</option>
                <option value="3">3 Stars</option>
                <option value="2">2 Stars</option>
                <option value="1">1 Star</option>
              </select>
            </div>

            {/* Sort selector */}
            <label className="sr-only" htmlFor="reviews-sort-select">
              Sort reviews
            </label>
            <select
              id="reviews-sort-select"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as SellerReviewSortOption);
                setPage(1);
              }}
              className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="highest">Highest Rating</option>
              <option value="lowest">Lowest Rating</option>
            </select>
          </div>
        </div>

        {/* Filter Pills: All Reviews & Replied (optional browsing only) */}
        <div
          role="tablist"
          aria-label="Filter reviews"
          className="mt-3.5 flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            onClick={() => {
              setTab("all");
              setPage(1);
            }}
            className={`bu-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors ${
              tab === "all"
                ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                : "bg-[#F0EEF3] text-[#4A4656] hover:bg-[#E7E3EF] hover:text-[#14121A]"
            }`}
          >
            <span>All Reviews</span>
            <span
              className={`tabular-price inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold ${
                tab === "all"
                  ? "bg-white/20 text-white"
                  : "bg-white text-[#4E2A84]"
              }`}
            >
              {available ? stats.totalReviews : "—"}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "replied"}
            onClick={() => {
              setTab("replied");
              setPage(1);
            }}
            className={`bu-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors ${
              tab === "replied"
                ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                : "bg-[#F0EEF3] text-[#4A4656] hover:bg-[#E7E3EF] hover:text-[#14121A]"
            }`}
          >
            <span>Replied</span>
            <span
              className={`tabular-price inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold ${
                tab === "replied"
                  ? "bg-white/20 text-white"
                  : "bg-white text-[#4A4656]"
              }`}
            >
              {available ? stats.repliedCount : "—"}
            </span>
          </button>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={() => {
                setTab("all");
                setStarFilter(null);
                setPage(1);
              }}
              className="ml-1 cursor-pointer text-[12.5px] font-semibold text-[#4E2A84] hover:text-[#381C63] hover:underline"
            >
              Clear filters
            </button>
          ) : null}
        </div>

        {/* Review List Body */}
        <div className="mt-4 space-y-3.5">
          {!available ? (
            <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#F7F7F9] px-5 py-10 text-center">
              <p className="text-[14px] font-semibold text-[#14121A]">
                Could not load customer reviews
              </p>
              <p className="mt-1 text-[13px] text-[#4A4656]">
                Refresh to retrieve your verified buyer reviews.
              </p>
            </div>
          ) : stats.totalReviews === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#F7F7F9] px-5 py-10 text-center">
              <p className="text-[14px] font-semibold text-[#14121A]">
                No verified reviews yet
              </p>
              <p className="mt-1 text-[13px] text-[#4A4656]">
                Reviews from buyers with completed orders will appear here.
              </p>
            </div>
          ) : paginated.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#F7F7F9] px-5 py-10 text-center">
              <p className="text-[14px] font-semibold text-[#14121A]">
                No reviews match your current filters
              </p>
              <button
                type="button"
                onClick={() => {
                  setTab("all");
                  setStarFilter(null);
                  setPage(1);
                }}
                className="bu-press mt-3 inline-flex h-9 cursor-pointer items-center rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
              >
                Show all reviews
              </button>
            </div>
          ) : (
            paginated.items.map((review) => {
              const isReplying = openReplyId === review.id;
              const draft = replyDrafts[review.id] ?? "";
              const feedback = feedbackById[review.id];
              const isSubmitting = submittingId === review.id;
              const imageMedia = review.media.filter((m) => m.kind === "image");
              const videoMedia = review.media.filter((m) => m.kind === "video");

              return (
                <article
                  key={review.id}
                  className="rounded-2xl border border-[#E2E0EB] bg-white p-4 sm:p-5"
                >
                  {/* Reviewer Header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      {review.isAnonymous ? (
                        <div
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EDE5F6] text-[#4E2A84]"
                          aria-hidden="true"
                        >
                          <UserRound className="h-5 w-5" />
                        </div>
                      ) : (
                        <MemberAvatar name={review.reviewerDisplayName} src={review.reviewerAvatarUrl} className="size-10 text-xs" />
                      )}

                      <div>
                        <p className="text-[14px] font-semibold text-[#14121A]">
                          {review.reviewerDisplayName}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px]">
                          <span className="inline-flex items-center gap-1 font-medium text-[#008285]">
                            <ShieldCheck
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>
                              {review.isVerifiedService
                                ? "Verified Service"
                                : "Verified Purchase"}
                            </span>
                          </span>
                          {review.isEdited ? (
                            <span className="rounded-full bg-[#F0EEF3] px-2 py-0.5 text-[11px] font-medium text-[#4A4656]">
                              Edited
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <time
                      dateTime={review.createdAt}
                      title={formatMytDateTime(review.createdAt) ?? undefined}
                      className="text-[12.5px] text-[#6B6779]"
                    >
                      {formatMytDateOnly(review.createdAt)}
                    </time>
                  </div>

                  {/* Rating + Comment */}
                  <div className="mt-3 flex items-center gap-2">
                    <FractionalStars rating={review.rating} sizeClass="h-4 w-4" />
                    <span className="tabular-price text-[13.5px] font-bold text-[#14121A]">
                      {review.rating.toFixed(1)}
                    </span>
                  </div>

                  {review.comment ? (
                    <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-[#14121A]">
                      {review.comment}
                    </p>
                  ) : null}

                  {/* Review Photos & Video */}
                  {imageMedia.length > 0 || videoMedia.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {imageMedia.map((img, idx) => (
                        <button
                          key={img.url}
                          type="button"
                          onClick={(e) => {
                            lightboxTriggerRef.current = e.currentTarget;
                            setLightbox({
                              url: img.url,
                              alt: `Review photo ${idx + 1} from ${review.reviewerDisplayName}`,
                            });
                          }}
                          className="group relative h-16 w-16 cursor-pointer overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
                          aria-label={`View review photo ${idx + 1}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={img.url}
                            alt={`Review photo ${idx + 1}`}
                            className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
                          />
                        </button>
                      ))}
                      {videoMedia.map((vid) => (
                        <video
                          key={vid.url}
                          src={vid.url}
                          controls
                          preload="metadata"
                          className="h-16 w-24 rounded-xl border border-[#E2E0EB] bg-black object-cover"
                        />
                      ))}
                    </div>
                  ) : null}

                  {/* Reviewed Listing Context + Optional Reply Trigger */}
                  <div className="mt-3.5 rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      {review.reviewedListing ? (
                        <ReviewedListingRow
                          item={review.reviewedListing}
                          label="Reviewed listing"
                        />
                      ) : review.orderContextItems.length > 0 ? (
                        <div className="min-w-0 flex-1 space-y-2.5">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6B6779]">
                            Purchased items in reviewed order
                          </p>
                          <div className="space-y-2">
                            {review.orderContextItems.map((item, i) => (
                              <ReviewedListingRow
                                key={`${item.listingId ?? "item"}-${i}`}
                                item={item}
                                label={`Item ${i + 1}`}
                              />
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2.5 text-[12.5px] text-[#6B6779]">
                          <Package className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Historical listing details unavailable</span>
                        </div>
                      )}

                      {!review.sellerResponse && !isReplying ? (
                        <button
                          type="button"
                          onClick={() => openReplyForm(review)}
                          className="bu-press inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#D8D0E8] bg-white px-3.5 text-[13px] font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#F7F4FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
                        >
                          <MessageSquare
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>Reply to Review</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Existing Seller Reply */}
                  {review.sellerResponse && !isReplying ? (
                    <div className="mt-3 rounded-xl border border-[#E6DDF5] bg-[#F7F4FC] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4E2A84]">
                          <CornerDownRight
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>Your Reply</span>
                        </span>
                        <div className="flex items-center gap-3">
                          {review.sellerRespondedAt ? (
                            <time
                              dateTime={review.sellerRespondedAt}
                              title={formatMytDateTime(review.sellerRespondedAt) ?? undefined}
                              className="text-[12px] text-[#6B6779]"
                            >
                              {formatMytDateOnly(review.sellerRespondedAt)}
                            </time>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => openReplyForm(review)}
                            className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-semibold text-[#4E2A84] hover:text-[#381C63] hover:underline"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Edit Reply</span>
                          </button>
                        </div>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#14121A]">
                        {review.sellerResponse}
                      </p>
                    </div>
                  ) : null}

                  {/* Inline Optional Reply Form */}
                  {isReplying ? (
                    <div className="mt-3 rounded-xl border border-[#DDD4EE] bg-[#FAF8FD] p-3.5">
                      <label
                        htmlFor={`reply-input-${review.id}`}
                        className="block text-[12.5px] font-semibold text-[#14121A]"
                      >
                        {review.sellerResponse
                          ? "Edit Your Public Reply"
                          : "Write a Public Reply"}
                      </label>
                      <textarea
                        id={`reply-input-${review.id}`}
                        rows={3}
                        maxLength={SELLER_REVIEW_RESPONSE_MAX}
                        value={draft}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [review.id]: e.target.value,
                          }))
                        }
                        placeholder="Thank the buyer or clarify details politely..."
                        className="mt-1.5 w-full rounded-xl border border-[#DFDCE8] bg-white px-3 py-2 text-[13.5px] text-[#14121A] placeholder:text-[#8A8599] focus:border-[#4E2A84] focus:outline-none"
                      />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#6B6779]">
                        <span>
                          Visible publicly on your storefront and listing page.
                        </span>
                        <span className="tabular-price">
                          {draft.trim().length} / {SELLER_REVIEW_RESPONSE_MAX}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => closeReplyForm(review.id)}
                          className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[13px] font-semibold text-[#4A4656] hover:bg-[#F7F7F9] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={
                            isSubmitting ||
                            draft.trim().length < SELLER_REVIEW_RESPONSE_MIN
                          }
                          onClick={() => handleSubmitReply(review.id)}
                          className="bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isSubmitting ? (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>
                            {review.sellerResponse
                              ? "Save Reply"
                              : "Submit Reply"}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Per-Review Feedback */}
                  {feedback ? (
                    <p
                      role={feedback.type === "success" ? "status" : "alert"}
                      className={`mt-2.5 flex items-center gap-1.5 text-[12.5px] font-semibold ${
                        feedback.type === "success"
                          ? "text-[#027A48]"
                          : "text-[#B42318]"
                      }`}
                    >
                      {feedback.type === "success" ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{feedback.text}</span>
                    </p>
                  ) : null}
                </article>
              );
            })
          )}
        </div>

        {/* Pagination Footer (10 per page) */}
        {available && paginated.totalFiltered > 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EEF3] pt-3.5 text-[12.5px] text-[#6B6779]">
            <span className="tabular-price">
              Showing {paginated.startItem}&ndash;{paginated.endItem} of{" "}
              {paginated.totalFiltered}{" "}
              {paginated.totalFiltered === 1 ? "review" : "reviews"}
            </span>
            {paginated.totalPages > 1 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={paginated.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 font-semibold text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <span className="tabular-price font-medium text-[#14121A]">
                  Page {paginated.page} of {paginated.totalPages}
                </span>
                <button
                  type="button"
                  disabled={paginated.page >= paginated.totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(paginated.totalPages, p + 1))
                  }
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 font-semibold text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Accessible Review Photo Lightbox */}
      {lightbox ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Review photo preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/75 p-4"
          onClick={() => {
            setLightbox(null);
            lightboxTriggerRef.current?.focus();
          }}
        >
          <div
            className="relative max-h-[90vh] max-w-3xl overflow-hidden rounded-2xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              ref={lightboxCloseRef}
              type="button"
              aria-label="Close photo preview"
              onClick={() => {
                setLightbox(null);
                lightboxTriggerRef.current?.focus();
              }}
              className="absolute top-3 right-3 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-[#14121A]/75 text-white hover:bg-[#14121A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightbox.url}
              alt={lightbox.alt}
              className="max-h-[82vh] max-w-full rounded-xl object-contain"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
