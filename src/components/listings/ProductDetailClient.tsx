"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Heart,
  MessageCircle,
  Minus,
  Pencil,
  Plus,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Star,
  Tag,
  X,
  ZoomIn,
} from "lucide-react";
import {
  addToCartAction,
  toggleFavouriteAction,
  type AddToCartActionState,
} from "@/app/listings/actions";
import { foodAvailability, formatFoodDate } from "@/lib/food";
import { startConversationAction } from "@/app/messages/actions";
import {
  editVerifiedReviewAction,
  submitVerifiedReviewAction,
} from "@/app/marketplace-actions";
import { ReviewCard } from "@/components/reviews/ReviewCard";
import { ReviewDialog } from "@/components/reviews/ReviewDialog";
import { ListingImage } from "@/components/shared/ListingImage";
import { ReportDialog } from "@/components/shared/ReportDialog";
import type { ProductDetail } from "@/lib/buyer/data";
import type { BuyerEligibilityResult } from "@/lib/buyer/validation";
import {
  formatListingType,
  formatSenToRm,
} from "@/lib/format";
import { isBargainingEligibleListing } from "@/lib/messages/offers";
import { formatServiceModeLabel } from "@/lib/orders/service-attachments";
import type {
  ListingRatingAndSoldMetrics,
  PublicReviewItem,
} from "@/lib/reviews/presentation";
import { REVIEW_STAR_COLOR } from "@/lib/reviews/validation";
import {
  formatVariationOptionLabel,
  resolveBuyerVariationState,
} from "@/lib/seller/variations";

export interface WriteReviewOrderContext {
  orderId: string;
  orderCode: string;
  listingId: string;
  itemTitle: string;
  variantLabel: string | null;
  imageUrl: string | null;
  isService: boolean;
}

interface ProductDetailClientProps {
  product: ProductDetail;
  buyerEligibility: BuyerEligibilityResult;
  ratingMetrics: ListingRatingAndSoldMetrics;
  listingReviews: PublicReviewItem[];
  preselectedVariantId?: string | null;
  prevVariantLabel?: string | null;
  writeReviewOrder?: WriteReviewOrderContext | null;
}

const INITIAL_CART_STATE: AddToCartActionState = { status: "idle" };

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsed);
}

function formatAvailabilityMode(mode: string | null): string | null {
  if (!mode) return null;
  if (mode === "ready" || mode === "ready_now") return "Packaged Food";
  if (mode === "pre_order") return "Pre-Order";
  return mode.replace(/_/g, " ");
}

function getInitials(name: string): string {
  const [first, second] = name.trim().split(/\s+/).filter(Boolean);
  if (!first) return "BU";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

export function ProductDetailClient({
  product,
  buyerEligibility,
  ratingMetrics,
  listingReviews,
  preselectedVariantId = null,
  prevVariantLabel = null,
  writeReviewOrder = null,
}: ProductDetailClientProps) {
  const router = useRouter();
  const initialPreselectedVariant =
    preselectedVariantId && product.hasVariants
      ? product.variants.find(
          (v) => v.id === preselectedVariantId && v.active && v.availableStock > 0
        ) ?? null
      : null;

  const [activePhotoIndex, setActivePhotoIndex] = useState<number>(() => {
    if (initialPreselectedVariant?.imageUrl) {
      const photosInit = [...product.imageUrls];
      for (const v of product.variants) {
        if (v.imageUrl && !photosInit.includes(v.imageUrl)) photosInit.push(v.imageUrl);
      }
      const idx = photosInit.indexOf(initialPreselectedVariant.imageUrl);
      if (idx >= 0) return idx;
    }
    return 0;
  });
  const [zoomOpen, setZoomOpen] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [reviewModalMode, setReviewModalMode] = useState<
    { type: "create" } | { type: "edit"; review: PublicReviewItem } | null
  >(null);
  const [reviewActionBusy, setReviewActionBusy] = useState(false);
  const [reviewActionError, setReviewActionError] = useState<string | null>(null);
  const [reviewSuccessNotice, setReviewSuccessNotice] = useState<string | null>(null);

  const [selectedOptions, setSelectedOptions] = useState<
    Record<string, string | null>
  >(() =>
    initialPreselectedVariant ? { ...initialPreselectedVariant.optionValues } : {}
  );
  const showUnavailablePrevVariantBanner = Boolean(
    (preselectedVariantId && !initialPreselectedVariant && product.hasVariants) ||
      (prevVariantLabel && product.hasVariants)
  );
  const [quantity, setQuantity] = useState(1);

  const [isFavourited, setIsFavourited] = useState(product.isFavourited);
  const [favBurstKey, setFavBurstKey] = useState(0);
  const [favFeedback, setFavFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isFavPending, startFavTransition] = useTransition();
  const [chatError, setChatError] = useState<string | null>(null);
  const [isChatPending, startChatTransition] = useTransition();
  const [isBargainPending, startBargainTransition] = useTransition();
  const [reportOpen, setReportOpen] = useState(false);

  const [cartState, cartFormAction, isCartPending] = useActionState(
    addToCartAction,
    INITIAL_CART_STATE
  );

  useEffect(() => {
    if (cartState.status === "success") {
      router.refresh();
    }
  }, [cartState, router]);

  const variationState =
    product.hasVariants && product.variants.length > 0
      ? resolveBuyerVariationState({
          optionGroups: product.optionGroups,
          variants: product.variants,
          selectedOptions,
          variationPhotoGroup: product.variationPhotoGroup,
          fallbackPriceSen: product.priceSen,
        })
      : null;

  const activeVariant = product.hasVariants
    ? variationState?.resolvedVariant
      ? product.variants.find((v) => v.id === variationState.resolvedVariant!.id) ??
        null
      : null
    : null;

  const activePriceSen = activeVariant
    ? activeVariant.priceSen
    : variationState
      ? variationState.priceDisplay.minSen
      : product.priceSen;

  const isPhysicalProduct =
    product.kind === "pre_loved" || product.kind === "business";
  const isService = product.kind === "service";
  const isServicePaused = isService && product.acceptingRequests === false;
  const isPurchasable = isPhysicalProduct || isService;
  const isPublished = product.status === "published";

  const activeAvailableStock = isService
    ? isServicePaused
      ? 0
      : 99
    : !isPhysicalProduct
      ? null
      : product.hasVariants
        ? activeVariant
          ? activeVariant.availableStock
          : product.availableStock ?? 0
        : Math.max(0, product.quantity - Math.max(0, product.reservedQuantity));

  const activeCartKey = product.hasVariants
    ? activeVariant?.id ?? "none"
    : "default";
  const inCartForSelection =
    cartState.status === "success" &&
    cartState.variantKey === activeCartKey &&
    typeof cartState.nextQuantity === "number"
      ? Math.max(
          product.cartQuantities[activeCartKey] ?? 0,
          cartState.nextQuantity
        )
      : product.cartQuantities[activeCartKey] ?? 0;

  const maxAddable =
    activeAvailableStock === null
      ? 0
      : product.hasVariants && !activeVariant
        ? 0
        : Math.max(0, activeAvailableStock - inCartForSelection);

  const clampedQuantity =
    maxAddable > 0 ? Math.min(Math.max(1, quantity), maxAddable) : 1;

  const canFavourite =
    !product.isDemo &&
    !product.isFreeNotice &&
    buyerEligibility.eligible &&
    (isPublished || isFavourited);

  const [foodClock, setFoodClock] = useState(product.food?.viewedAt ?? 0);
  const foodCutoff = product.food?.preorderCloseAt;
  useEffect(() => {
    if (!foodCutoff) return;
    const cutoff = Date.parse(foodCutoff);
    if (!Number.isFinite(cutoff) || foodClock >= cutoff) return;
    const delay = Math.max(0, Math.min(cutoff - Date.now(), 2147483647));
    const timer = window.setTimeout(() => setFoodClock(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [foodCutoff, foodClock]);
  const foodState = product.food
    ? foodAvailability(product.food, product.quantity ?? 0, product.reservedQuantity,
        Math.max(product.food.viewedAt ?? 0, foodClock))
    : null;
  const foodUnavailable = foodState !== null && foodState !== "Packaged Food" && foodState !== "Pre-order Open";

  const canAddToCart =
    !product.isDemo &&
    !product.isFreeNotice &&
    isPurchasable &&
    !foodUnavailable &&
    !isServicePaused &&
    isPublished &&
    !product.isOwner &&
    buyerEligibility.eligible &&
    (!product.hasVariants || Boolean(activeVariant && activeVariant.active)) &&
    maxAddable > 0;

  // Merge cover/gallery photos with any unique variant photos for smooth switching
  const photos = [...product.imageUrls];
  for (const v of product.variants) {
    if (v.imageUrl && !photos.includes(v.imageUrl)) {
      photos.push(v.imageUrl);
    }
  }
  const safePhotoIndex =
    photos.length > 0 ? Math.min(activePhotoIndex, photos.length - 1) : 0;
  const activePhotoUrl = photos[safePhotoIndex] ?? null;

  function syncPhotoWithVariationSelection(nextOptions: Record<string, string | null>) {
    if (!product.hasVariants || product.variants.length === 0) return;
    const nextState = resolveBuyerVariationState({
      optionGroups: product.optionGroups,
      variants: product.variants,
      selectedOptions: nextOptions,
      variationPhotoGroup: product.variationPhotoGroup,
      fallbackPriceSen: product.priceSen,
    });
    if (nextState.activeImageUrl) {
      const idx = photos.indexOf(nextState.activeImageUrl);
      if (idx >= 0) setActivePhotoIndex(idx);
    } else {
      setActivePhotoIndex(0);
    }
  }

  function handleSelectOption(groupName: string, optionValue: string) {
    const current = selectedOptions[groupName] ?? null;
    const isSame =
      current !== null &&
      current.toLowerCase() === optionValue.trim().toLowerCase();
    const nextOptions: Record<string, string | null> = {
      ...selectedOptions,
      [groupName]: isSame ? null : optionValue,
    };
    setSelectedOptions(nextOptions);
    setQuantity(1);
    syncPhotoWithVariationSelection(nextOptions);
  }

  function handleClearVariations() {
    setSelectedOptions({});
    setQuantity(1);
    setActivePhotoIndex(0);
  }

  function handleToggleFavourite() {
    if (!canFavourite || isFavPending) return;
    setFavFeedback(null);
    const nextFav = !isFavourited;
    if (nextFav) {
      setFavBurstKey((k) => k + 1);
    }
    startFavTransition(async () => {
      const result = await toggleFavouriteAction(product.id);
      if (result.ok && typeof result.isFavourited === "boolean") {
        setIsFavourited(result.isFavourited);
        setFavFeedback({
          type: "success",
          text:
            result.message ??
            (result.isFavourited
              ? "Saved to Favourites."
              : "Removed from Favourites."),
        });
      } else {
        setFavFeedback({
          type: "error",
          text: result.error ?? "Could not update Favourites.",
        });
      }
    });
  }

  async function handleShare() {
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    if (!shareUrl) return;
    try {
      if (navigator.share) {
        await navigator.share({
          title: product.title,
          text: `Check out ${product.title} on Buy-U UMSKAL`,
          url: shareUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // Fallback if share cancelled or clipboard unavailable
    }
  }

  let stockStatusText = "Available";
  if (!isPublished) {
    stockStatusText =
      product.status === "archived"
        ? "Archived"
        : product.status === "draft"
          ? "Draft"
          : "Unavailable";
  } else if (product.listingType === "service") {
    stockStatusText =
      product.acceptingRequests === false
        ? "Paused"
        : "Available for Purchase";
  } else if (product.listingType === "free") {
    stockStatusText = "Free Campus Giveaway";
  } else if (activeAvailableStock !== null && activeAvailableStock <= 0) {
    stockStatusText = "Out of Stock";
  } else if (activeAvailableStock !== null) {
    stockStatusText = `${activeAvailableStock} available`;
  }

  const fallbackFrame = (
    <div className="flex h-full w-full flex-col justify-between bg-[#F4F1FA] p-6">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider">
        <span className="text-[#4E2A84]">
          {formatListingType(product.listingType)}
        </span>
        <span className="text-[#6B6779]">{product.categoryName}</span>
      </div>
      <div>
        <p className="font-editorial text-2xl font-bold italic text-[#14121A] sm:text-3xl">
          {product.title}
        </p>
        <p className="mt-2 text-xs font-medium text-[#6B6779]">
          No photo uploaded for this listing yet
        </p>
      </div>
    </div>
  );

  const storefrontTitle = product.seller.shopName || product.seller.displayName;
  const marketplaceHref = product.isDemo
    ? "/marketplace?demo=1"
    : "/marketplace";
  const showCondition =
    !product.isFood && !isService && Boolean(product.condition);
  const showPhysicalStock =
    !isService && !product.isFreeNotice && activeAvailableStock !== null;
  const ratingCountForHero =
    ratingMetrics.ratingSource === "shop"
      ? ratingMetrics.shopRatingSummary.totalReviews
      : ratingMetrics.effectiveReviewCount;

  return (
    <div className="space-y-4 pb-20 md:pb-4">
      {/* 1. Breadcrumb + Compact Share / Report Icons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-[#6B6779] sm:text-[13px]"
        >
          <Link
            href={marketplaceHref}
            className="font-medium text-[#5B5668] transition-colors hover:text-[#4E2A84]"
          >
            Marketplace
          </Link>
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-[#A59FB5]"
            aria-hidden="true"
          />
          <span className="shrink-0 font-medium text-[#5B5668]">
            {product.categoryName}
          </span>
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-[#A59FB5]"
            aria-hidden="true"
          />
          <span className="truncate font-semibold text-[#14121A]">
            {product.title}
          </span>
        </nav>

        <div className="flex items-center gap-1.5">
          {product.isDemo ? (
            <span className="rounded-full bg-[#EDF5FC] px-2.5 py-1 text-[11px] font-semibold text-[#1D70B8]">
              Demo Preview
            </span>
          ) : null}
          <button
            type="button"
            onClick={handleShare}
            aria-label={copiedShare ? "Link copied" : "Share listing"}
            title={copiedShare ? "Copied!" : "Share"}
            className="bu-press inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#5B5668] transition-colors hover:bg-white hover:text-[#4E2A84]"
          >
            {copiedShare ? (
              <Check className="h-4 w-4 text-[#008285]" aria-hidden="true" />
            ) : (
              <Share2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {!product.isOwner && !product.isDemo && buyerEligibility.eligible ? (
            <button
              type="button"
              onClick={() => {
                setReportOpen(true);
              }}
              aria-label="Report listing"
              title="Report listing"
              className="bu-press inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#5B5668] transition-colors hover:bg-[#FEF2F2] hover:text-[#BA1A1A]"
            >
              <Flag className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. Unified Hero Card: Gallery + Purchase Panel + Integrated Seller Strip */}
      <section className="rounded-[20px] border border-[#E2E0EB] bg-white p-4 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
          {/* Left 6 cols: Vertical Thumbnail Rail (Desktop) + Square Main Photo */}
          <div className="flex flex-col-reverse gap-3 sm:flex-row lg:col-span-6">
            {photos.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto pb-1 sm:w-[70px] sm:shrink-0 sm:flex-col sm:overflow-y-auto sm:pb-0">
                {photos.map((url, idx) => {
                  const isSelected = idx === safePhotoIndex;
                  return (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => setActivePhotoIndex(idx)}
                      aria-label={`View photo ${idx + 1}`}
                      aria-current={isSelected ? "true" : undefined}
                      className={`relative h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 bg-[#F7F7F9] transition-all duration-150 ${
                        isSelected
                          ? "border-[#4E2A84] shadow-xs"
                          : "border-[#E2E0EB] opacity-75 hover:opacity-100"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div
              className={`group relative aspect-[4/3] w-full flex-1 overflow-hidden rounded-2xl border border-[#F0EEF3] bg-[#F7F7F9] sm:aspect-square sm:max-h-[420px] ${
                photos.length <= 1 ? "mx-auto max-w-[420px]" : ""
              }`}
            >
              <ListingImage
                src={activePhotoUrl}
                alt={`${product.imageAlt}${photos.length > 1 ? ` — photo ${safePhotoIndex + 1} of ${photos.length}` : ""}`}
                fallback={fallbackFrame}
                fit="contain"
              />

              {/* Subtle status badge when unavailable/paused */}
              {isServicePaused ? (
                <span className="absolute top-3 left-3 rounded-full bg-[#3F3B4A]/90 px-3 py-1 text-[11px] font-semibold text-white">
                  Paused
                </span>
              ) : !isService &&
                activeAvailableStock !== null &&
                activeAvailableStock <= 0 ? (
                <span className="absolute top-3 left-3 rounded-full bg-[#3F3B4A]/90 px-3 py-1 text-[11px] font-semibold text-white">
                  Sold out
                </span>
              ) : null}

              {/* Click-to-zoom button */}
              {activePhotoUrl ? (
                <button
                  type="button"
                  onClick={() => setZoomOpen(true)}
                  aria-label="Zoom product photo"
                  className="bu-press absolute top-3 right-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-[#E2E0EB]/80 bg-white/90 text-[#14121A] shadow-xs backdrop-blur-xs transition hover:bg-white hover:text-[#4E2A84]"
                >
                  <ZoomIn className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}

              {photos.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setActivePhotoIndex((i) =>
                        i === 0 ? photos.length - 1 : i - 1
                      )
                    }
                    aria-label="Previous photo"
                    className="absolute top-1/2 left-3 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[#E2E0EB] bg-white/95 text-[#14121A] shadow-sm transition hover:border-[#4E2A84] hover:text-[#4E2A84] active:scale-95"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setActivePhotoIndex((i) =>
                        i === photos.length - 1 ? 0 : i + 1
                      )
                    }
                    aria-label="Next photo"
                    className="absolute top-1/2 right-3 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[#E2E0EB] bg-white/95 text-[#14121A] shadow-sm transition hover:border-[#4E2A84] hover:text-[#4E2A84] active:scale-95"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {/* Right 6 cols: Clean Purchase Panel */}
          <div className="flex flex-col lg:col-span-6">
            {/* Eyebrow */}
            <p className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-[#4E2A84]">
              {formatListingType(product.listingType)} · {product.categoryName}
            </p>

            {/* Title */}
            <h1 className="mt-1.5 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#14121A] sm:text-[28px]">
              {product.title}
            </h1>

            {/* Rating + Sold Line */}
            {!product.isFreeNotice ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#4A4656]">
                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById("listing-reviews-panel")
                      ?.scrollIntoView({ behavior: "smooth" })
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-[#4E2A84]"
                >
                  <Star
                    className="h-4 w-4 shrink-0"
                    style={
                      ratingMetrics.effectiveRating !== null
                        ? { color: REVIEW_STAR_COLOR, fill: REVIEW_STAR_COLOR }
                        : { color: "#C5C1D0" }
                    }
                    aria-hidden="true"
                  />
                  {ratingMetrics.effectiveRating !== null ? (
                    <>
                      <span className="tabular-price font-semibold text-[#14121A]">
                        {ratingMetrics.effectiveRating.toFixed(1)}
                      </span>
                      <span className="tabular-price text-[#6B6779]">
                        ({ratingCountForHero})
                        {ratingMetrics.ratingSource === "shop"
                          ? " · Shop rating"
                          : ""}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#6B6779]">Not rated yet</span>
                  )}
                </button>
                {ratingMetrics.totalSold > 0 ? (
                  <>
                    <span className="text-[#C5C1D0]" aria-hidden="true">
                      ·
                    </span>
                    <span className="tabular-price text-[#6B6779]">
                      {ratingMetrics.totalSold}{" "}
                      {isService ? "completed" : "sold"}
                    </span>
                  </>
                ) : null}
              </div>
            ) : null}

            {/* Prominent Price */}
            <p className="tabular-price mt-3 text-[28px] font-bold leading-none tracking-[-0.025em] text-[#4E2A84] sm:text-[32px]">
              {product.isFreeNotice
                ? "Free"
                : variationState && !variationState.priceDisplay.isExact
                  ? `${formatSenToRm(variationState.priceDisplay.minSen)} – ${formatSenToRm(variationState.priceDisplay.maxSen)}`
                  : formatSenToRm(activePriceSen)}
            </p>

            {/* Concise Metadata Line (Adapts by listing type) */}
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#5B5668]">
              <span>{product.campusArea}</span>
              {showCondition ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{product.condition}</span>
                </>
              ) : null}
              {isService && product.serviceMode ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#4E2A84]">
                    {formatServiceModeLabel(product.serviceMode)}
                  </span>
                </>
              ) : null}
              {showPhysicalStock ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      activeAvailableStock <= 0
                        ? "text-[#B42318]"
                        : "text-[#008285]"
                    }`}
                  >
                    {stockStatusText}
                  </span>
                </>
              ) : null}
            </div>

            {/* Variations Selector */}
            {showUnavailablePrevVariantBanner ? (
              <div
                role="status"
                className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-950"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <span>
                  Your previously purchased variation
                  {prevVariantLabel && prevVariantLabel !== "unavailable"
                    ? ` (${prevVariantLabel})`
                    : ""}{" "}
                  is currently unavailable. Select an available option below.
                </span>
              </div>
            ) : null}

            {variationState && variationState.groups.length > 0 ? (
              <div className="mt-4 space-y-3.5">
                {variationState.groups.map((group) => {
                  const selectedVal = group.options.find(
                    (o) => o.selected
                  )?.value;
                  return (
                    <div key={group.groupName} className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="font-semibold text-[#14121A]">
                          {group.groupName}
                          {selectedVal ? (
                            <span className="ml-1 font-normal text-[#4A4656]">
                              : {selectedVal}
                            </span>
                          ) : null}
                        </span>
                        {Object.values(selectedOptions).some(Boolean) &&
                        variationState.groups[0]?.groupName ===
                          group.groupName ? (
                          <button
                            type="button"
                            onClick={handleClearVariations}
                            className="cursor-pointer text-[12px] font-medium text-[#6B6779] hover:text-[#4E2A84] hover:underline"
                          >
                            Clear
                          </button>
                        ) : null}
                      </div>

                      {group.hasThumbnails ? (
                        <div className="flex flex-wrap gap-2">
                          {group.options.map((opt) => {
                            const isSingleSoldOut =
                              variationState.groups.length === 1 &&
                              opt.availableStock <= 0;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={!opt.enabled}
                                onClick={() =>
                                  handleSelectOption(group.groupName, opt.value)
                                }
                                aria-pressed={opt.selected}
                                className={`bu-press flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-all duration-150 ${
                                  opt.selected
                                    ? "border-[#4E2A84] bg-[#F7F4FC] ring-2 ring-[#4E2A84]/15"
                                    : opt.enabled
                                      ? "cursor-pointer border-[#E2E0EB] bg-white hover:border-[#9E97B0]"
                                      : "cursor-not-allowed border-dashed border-[#E2E0EB] bg-[#F7F7F9] opacity-45"
                                } ${isSingleSoldOut && !opt.selected ? "opacity-65" : ""}`}
                              >
                                {opt.imageUrl ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={opt.imageUrl}
                                    alt=""
                                    className="h-8 w-8 shrink-0 rounded-lg border border-[#E2E0EB] object-cover"
                                  />
                                ) : (
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F0EEF3] text-[10px] font-bold text-[#6B6779]">
                                    {opt.value.slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                                <span className="min-w-0">
                                  <span
                                    className={`block text-[12.5px] font-semibold ${
                                      opt.selected
                                        ? "text-[#4E2A84]"
                                        : "text-[#14121A]"
                                    }`}
                                  >
                                    {opt.value}
                                  </span>
                                  <span
                                    className={`block text-[10.5px] ${
                                      opt.availableStock <= 0
                                        ? "text-[#B42318]"
                                        : "text-[#6B6779]"
                                    }`}
                                  >
                                    {opt.availableStock <= 0
                                      ? "Sold out"
                                      : `${opt.availableStock} left`}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {group.options.map((opt) => {
                            const isSingleSoldOut =
                              variationState.groups.length === 1 &&
                              opt.availableStock <= 0;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={!opt.enabled}
                                onClick={() =>
                                  handleSelectOption(group.groupName, opt.value)
                                }
                                aria-pressed={opt.selected}
                                className={`bu-press inline-flex h-9 min-w-[44px] items-center justify-center gap-1 rounded-xl border px-3 text-[13px] font-semibold transition-all duration-150 ${
                                  opt.selected
                                    ? "border-[#4E2A84] bg-[#4E2A84] text-white shadow-xs"
                                    : opt.enabled
                                      ? "cursor-pointer border-[#E2E0EB] bg-white text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84]"
                                      : "cursor-not-allowed border-dashed border-[#E2E0EB] bg-[#F7F7F9] text-[#9B96A8] line-through opacity-55"
                                } ${isSingleSoldOut && !opt.selected ? "opacity-65" : ""}`}
                              >
                                <span>{opt.value}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {!variationState.isComplete &&
                variationState.selectionPrompt ? (
                  <p className="text-[12px] font-medium text-[#4E2A84]">
                    {variationState.selectionPrompt}
                  </p>
                ) : activeVariant ? (
                  <p className="text-[12px] text-[#5B5668]">
                    Selected:{" "}
                    <strong className="font-semibold text-[#14121A]">
                      {formatVariationOptionLabel(activeVariant.optionValues)}
                    </strong>{" "}
                    ·{" "}
                    <span
                      className={
                        activeVariant.availableStock > 0
                          ? "font-semibold text-[#008285]"
                          : "font-semibold text-[#B42318]"
                      }
                    >
                      {activeVariant.availableStock > 0
                        ? `${activeVariant.availableStock} left`
                        : "Sold out"}
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Action Controls */}
            <div className="mt-5 space-y-2.5">
              {product.isOwner ? (
                <div className="rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4">
                  <p className="text-[14px] font-semibold text-[#14121A]">
                    This is your listing
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#6B6779]">
                    Manage stock, variants, or pricing from Seller Hub.
                  </p>
                  <Link
                    href={`/sell/${product.id}`}
                    className="bu-press mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white hover:bg-[#381C63]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit Listing</span>
                  </Link>
                </div>
              ) : !isPublished ? (
                <div className="flex items-start gap-2.5 rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4 text-[13px] text-[#4A4656]">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#B42318]"
                    aria-hidden="true"
                  />
                  <p>
                    This listing is currently{" "}
                    <strong className="font-semibold text-[#14121A]">
                      {stockStatusText.toLowerCase()}
                    </strong>{" "}
                    and cannot be added to your cart.
                  </p>
                </div>
              ) : !isPurchasable ? (
                <div className="rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4 text-[13px] text-[#4A4656]">
                  Free campus items can be collected directly on a first-come,
                  first-served basis.
                </div>
              ) : foodUnavailable ? (
                <p
                  role="status"
                  className="rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] p-3 text-[13px] font-semibold text-[#4A4656]"
                >
                  {foodState}
                </p>
              ) : isServicePaused ? (
                <div className="flex items-start gap-2.5 rounded-2xl border border-[#F5C2C0] bg-[#FEF2F2] p-4 text-[13px] text-[#991B1B]">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#B42318]"
                    aria-hidden="true"
                  />
                  <p>
                    This service is currently paused by the seller and cannot be
                    added to your cart.
                  </p>
                </div>
              ) : (
                <form action={cartFormAction} className="space-y-2.5">
                  {product.food?.availabilityMode === "pre_order" &&
                    product.food.preorderCloseAt &&
                    product.food.pickupWindowStart &&
                    product.food.pickupWindowEnd && (
                      <div className="rounded-xl border border-[#D4E6FA] bg-[#F7FBFF] p-3 text-[12.5px] text-[#14538A]">
                        <p className="font-semibold">Pre-order Schedule</p>
                        <p className="mt-0.5">
                          Order by {formatFoodDate(product.food.preorderCloseAt)}{" "}
                          · Collect{" "}
                          {formatFoodDate(product.food.pickupWindowStart)} –{" "}
                          {formatFoodDate(product.food.pickupWindowEnd)}
                        </p>
                      </div>
                    )}
                  <input type="hidden" name="listingId" value={product.id} />
                  <input
                    type="hidden"
                    name="variantId"
                    value={activeVariant?.id ?? ""}
                  />
                  <input
                    type="hidden"
                    name="quantity"
                    value={String(clampedQuantity)}
                  />

                  <div className="flex items-center gap-2.5">
                    {/* Quantity Stepper (Physical goods & Food; omitted for Services) */}
                    {!isService ? (
                      <div className="inline-flex h-11 items-center rounded-xl border border-[#E2E0EB] bg-white">
                        <button
                          type="button"
                          onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                          disabled={!canAddToCart || clampedQuantity <= 1}
                          aria-label="Decrease quantity"
                          className="flex h-10 w-9 cursor-pointer items-center justify-center text-[#14121A] transition hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span
                          className="tabular-price min-w-[1.75rem] text-center text-[14px] font-semibold text-[#14121A]"
                          aria-live="polite"
                        >
                          {clampedQuantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setQuantity((q) => Math.min(maxAddable, q + 1))
                          }
                          disabled={
                            !canAddToCart || clampedQuantity >= maxAddable
                          }
                          aria-label="Increase quantity"
                          className="flex h-10 w-9 cursor-pointer items-center justify-center text-[#14121A] transition hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}

                    {/* UI: ADD TO CART BUTTON — Primary desktop Add to Cart CTA on /listing/[id] */}
                    <button
                      type="submit"
                      disabled={!canAddToCart || isCartPending}
                      className="bu-press inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-4 text-[14px] font-semibold text-white shadow-[0_3px_10px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:bg-[#C9C4D6] disabled:shadow-none"
                    >
                      <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                      <span className="truncate">
                        {isCartPending
                          ? "Adding..."
                          : product.isDemo
                            ? "Add to Cart (Demo)"
                            : !buyerEligibility.eligible
                              ? "Sign In to Buy"
                              : product.hasVariants && !activeVariant
                                ? "Select Variation"
                                : !isService &&
                                    activeAvailableStock !== null &&
                                    activeAvailableStock <= 0
                                  ? "Out of Stock"
                                  : maxAddable <= 0
                                    ? "Max in Cart"
                                    : "Add to Cart"}
                      </span>
                    </button>

                    {/* Outlined Square Favourite Button beside Add to Cart */}
                    {!product.isFreeNotice ? (
                      <button
                        type="button"
                        onClick={handleToggleFavourite}
                        disabled={!canFavourite || isFavPending}
                        aria-label={
                          isFavourited
                            ? "Remove from favourites"
                            : "Add to favourites"
                        }
                        aria-pressed={isFavourited}
                        className="bu-press relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white transition-colors hover:border-[#4E2A84]/50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {favBurstKey > 0 && isFavourited ? (
                          <span
                            key={`ring-${favBurstKey}`}
                            className="anim-fav-ring pointer-events-none absolute inset-0 rounded-xl border-2 border-[#E11D48]"
                            aria-hidden="true"
                          />
                        ) : null}
                        <Heart
                          key={
                            favBurstKey > 0 && isFavourited
                              ? `heart-${favBurstKey}`
                              : "heart-idle"
                          }
                          className={`h-5 w-5 transition-colors ${
                            isFavourited
                              ? "anim-fav-pop fill-[#E11D48] text-[#E11D48]"
                              : "text-[#4A4656] hover:text-[#E11D48]"
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    ) : null}
                  </div>

                  {cartState.status === "success" && cartState.message ? (
                    <div
                      role="status"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B8E3E4] bg-[#EDFAF9] px-3.5 py-2.5 text-[12.5px]"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#006A6D]">
                        <Check
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {cartState.message}
                          {inCartForSelection > 0
                            ? ` · ${inCartForSelection} in cart`
                            : ""}
                        </span>
                      </span>
                      <Link
                        href="/cart"
                        className="inline-flex items-center gap-1 font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
                      >
                        <span>View Cart</span>
                        <ArrowRight
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  ) : inCartForSelection > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 py-2 text-[12.5px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#4A4656]">
                        <ShoppingCart
                          className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                          aria-hidden="true"
                        />
                        <span>{inCartForSelection} in your cart</span>
                      </span>
                      <Link
                        href="/cart"
                        className="inline-flex items-center gap-1 font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
                      >
                        <span>View Cart</span>
                        <ArrowRight
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  ) : null}

                  {cartState.status === "error" && cartState.message ? (
                    <p
                      role="alert"
                      className="flex items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#B42318]"
                    >
                      <AlertCircle
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{cartState.message}</span>
                    </p>
                  ) : null}
                </form>
              )}

              {/* Chat with Seller (Full width, or 50/50 split with Bargain when eligible) */}
              {!product.isOwner &&
              !product.isDemo &&
              !product.isFreeNotice &&
              isPublished &&
              Boolean(product.seller.sellerId) ? (
                <div>
                  {(() => {
                    const canBargain =
                      isBargainingEligibleListing({
                        kind: product.kind,
                        isFood: product.isFood,
                        availabilityMode:
                          product.food?.availabilityMode ?? null,
                        isFreeNotice: product.isFreeNotice,
                      }) &&
                      product.allowOffers &&
                      (!product.hasVariants ||
                        Boolean(activeVariant && activeVariant.active)) &&
                      (activeAvailableStock ?? 0) >= 1;

                    return (
                      <div
                        className={`grid gap-2.5 ${
                          canBargain ? "grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={
                            !buyerEligibility.eligible ||
                            isChatPending ||
                            isBargainPending
                          }
                          onClick={() => {
                            if (
                              !buyerEligibility.eligible ||
                              isChatPending ||
                              isBargainPending
                            ) {
                              return;
                            }
                            setChatError(null);
                            startChatTransition(async () => {
                              const res = await startConversationAction({
                                sellerId: product.seller.sellerId,
                                listingId: product.id,
                                variantId: Object.values(selectedOptions).some(
                                  Boolean
                                )
                                  ? activeVariant?.id
                                  : null,
                              });
                              if (res.ok && res.href) {
                                router.push(res.href);
                              } else {
                                setChatError(
                                  res.error || "Could not open chat right now."
                                );
                              }
                            });
                          }}
                          className="bu-press flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <MessageCircle
                            className="h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {isChatPending ? "Opening..." : "Chat with Seller"}
                          </span>
                        </button>

                        {canBargain ? (
                          <button
                            type="button"
                            disabled={
                              !buyerEligibility.eligible ||
                              isChatPending ||
                              isBargainPending
                            }
                            onClick={() => {
                              if (
                                !buyerEligibility.eligible ||
                                isChatPending ||
                                isBargainPending
                              ) {
                                return;
                              }
                              setChatError(null);
                              startBargainTransition(async () => {
                                const res = await startConversationAction({
                                  sellerId: product.seller.sellerId,
                                  listingId: product.id,
                                  variantId: activeVariant?.id ?? null,
                                  openBargain: true,
                                });
                                if (res.ok && res.href) {
                                  router.push(res.href);
                                } else {
                                  setChatError(
                                    res.error ||
                                      "Could not open bargain chat right now."
                                  );
                                }
                              });
                            }}
                            className="bu-press flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#008285] bg-[#EDFAF9] px-4 text-[13.5px] font-semibold text-[#006B6D] transition-colors hover:bg-[#008285] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Tag
                              className="h-4 w-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {isBargainPending ? "Opening..." : "Bargain"}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    );
                  })()}
                  {chatError ? (
                    <p
                      role="alert"
                      className="mt-1.5 text-[12px] font-semibold text-[#B42318]"
                    >
                      {chatError}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {favFeedback ? (
                <p
                  role={favFeedback.type === "error" ? "alert" : "status"}
                  className={`text-[12px] font-semibold ${
                    favFeedback.type === "error"
                      ? "text-[#B42318]"
                      : "text-[#008285]"
                  }`}
                >
                  {favFeedback.text}
                </p>
              ) : null}

              {!buyerEligibility.eligible && !product.isDemo ? (
                <p className="text-[12px] text-[#6B6779]">
                  {buyerEligibility.reason}{" "}
                  {buyerEligibility.code === "unauthenticated" ? (
                    <Link
                      href="/login"
                      className="font-semibold text-[#4E2A84] underline underline-offset-2"
                    >
                      Sign in
                    </Link>
                  ) : null}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Integrated Seller Strip inside Hero Card */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EEF3] pt-4">
          <div className="flex min-w-0 items-center gap-3">
            {product.seller.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={product.seller.logoUrl}
                alt={storefrontTitle}
                className="h-11 w-11 shrink-0 rounded-full border border-[#E2E0EB] object-cover"
              />
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDE5F6] text-[13px] font-bold text-[#4E2A84]">
                {getInitials(storefrontTitle)}
              </div>
            )}

            <div className="min-w-0">
              <p className="truncate text-[14.5px] font-bold text-[#14121A]">
                {storefrontTitle}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-[#6B6779]">
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0 text-[#00A3A6]"
                  aria-hidden="true"
                />
                <span>{product.seller.badge}</span>
                {ratingMetrics.shopRatingSummary.averageRating !== null ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-medium text-[#4A4656]">
                      <Star
                        className="h-3.5 w-3.5"
                        style={{
                          color: REVIEW_STAR_COLOR,
                          fill: REVIEW_STAR_COLOR,
                        }}
                        aria-hidden="true"
                      />
                      {ratingMetrics.shopRatingSummary.averageRating.toFixed(1)}{" "}
                      Shop rating
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {product.seller.sellerId && !product.isDemo ? (
            <Link
              href={`/store/${encodeURIComponent(product.seller.sellerId)}`}
              className="bu-press inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#F4F1FA] px-3.5 text-[13px] font-semibold text-[#4E2A84] transition-colors hover:bg-[#EDE5F6]"
            >
              <span>View Storefront</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </section>

      {/* 3. Product Description & Details Card */}
      <section className="rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-6">
        <div>
          <h2 className="text-[16px] font-bold text-[#14121A]">
            {isService ? "Service Description" : "Product Description"}
          </h2>
          <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-[#4A4656]">
            {product.description}
          </p>
        </div>

        <div className="mt-5 border-t border-[#F0EEF3] pt-5">
          <h2 className="text-[16px] font-bold text-[#14121A]">
            {product.isFood
              ? "Food Details"
              : isService
                ? "Service Details"
                : "Product Details"}
          </h2>

          <dl className="mt-3.5 grid grid-cols-1 gap-x-8 gap-y-4 text-[13.5px] sm:grid-cols-2">
            {showCondition ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Condition
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {product.condition}
                </dd>
              </div>
            ) : null}

            <div>
              <dt className="text-[12px] font-medium text-[#6B6779]">
                Collection Area
              </dt>
              <dd className="mt-0.5 font-semibold text-[#14121A]">
                {product.campusArea}
              </dd>
            </div>

            <div>
              <dt className="text-[12px] font-medium text-[#6B6779]">
                Category
              </dt>
              <dd className="mt-0.5 font-semibold text-[#14121A]">
                {product.categoryName}
              </dd>
            </div>

            <div>
              <dt className="text-[12px] font-medium text-[#6B6779]">
                Listing Type
              </dt>
              <dd className="mt-0.5 font-semibold text-[#14121A]">
                {formatListingType(product.listingType)}
              </dd>
            </div>

            {showPhysicalStock ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Stock
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {stockStatusText}
                </dd>
              </div>
            ) : null}

            {isService && product.serviceMode ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Service Mode
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {formatServiceModeLabel(product.serviceMode)}
                </dd>
              </div>
            ) : null}

            {product.isFood && product.food?.availabilityMode ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Food Availability
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {formatAvailabilityMode(product.food.availabilityMode)}
                </dd>
              </div>
            ) : null}

            {product.isFood && product.food?.preorderCloseAt ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Pre-Order Deadline
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {formatDateTime(product.food.preorderCloseAt)}
                </dd>
              </div>
            ) : null}

            {product.isFood && product.food?.pickupWindowStart ? (
              <div>
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Collection Window
                </dt>
                <dd className="mt-0.5 font-semibold text-[#14121A]">
                  {formatDateTime(product.food.pickupWindowStart)}
                  {product.food.pickupWindowEnd
                    ? ` – ${formatDateTime(product.food.pickupWindowEnd)}`
                    : ""}
                </dd>
              </div>
            ) : null}

            {product.isFood && product.food?.pickupNote ? (
              <div className="sm:col-span-2">
                <dt className="text-[12px] font-medium text-[#6B6779]">
                  Pickup Note
                </dt>
                <dd className="mt-0.5 font-medium text-[#4A4656]">
                  {product.food.pickupNote}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </section>

      {/* 4. Customer Reviews Card (Stacked Vertically — No Tabs) */}
      <section
        id="listing-reviews-panel"
        aria-labelledby="customer-reviews-section-heading"
        className="space-y-5 rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="customer-reviews-section-heading"
            className="text-[16px] font-bold text-[#14121A]"
          >
            Customer Reviews
          </h2>

          {writeReviewOrder ? (
            <button
              type="button"
              onClick={() => {
                setReviewActionError(null);
                setReviewModalMode({ type: "create" });
              }}
              className="bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white hover:bg-[#381C63]"
            >
              <Star className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Write Review</span>
            </button>
          ) : null}
        </div>

        {reviewSuccessNotice ? (
          <p
            role="status"
            className="rounded-xl border border-[#00A3A6]/35 bg-[#EDFAF9] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#006A6D]"
          >
            {reviewSuccessNotice}
          </p>
        ) : null}

        {/* Rating Summary Row */}
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex min-w-[116px] flex-col items-center justify-center rounded-2xl bg-[#F7F7F9] px-5 py-4 text-center">
            <p className="tabular-price text-[28px] font-bold leading-none text-[#14121A]">
              {ratingMetrics.effectiveRating !== null
                ? ratingMetrics.effectiveRating.toFixed(1)
                : "—"}
            </p>
            <div className="mt-2 flex items-center justify-center gap-0.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  className="h-3.5 w-3.5"
                  style={
                    ratingMetrics.effectiveRating !== null &&
                    star <= Math.round(ratingMetrics.effectiveRating)
                      ? { color: REVIEW_STAR_COLOR, fill: REVIEW_STAR_COLOR }
                      : { color: "#D5D0E0" }
                  }
                  aria-hidden="true"
                />
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] font-medium text-[#6B6779]">
              {ratingMetrics.ratingSource === "shop"
                ? "Shop rating"
                : ratingMetrics.ratingSource === "listing"
                  ? isService
                    ? "Service rating"
                    : "Product rating"
                  : "Not rated yet"}
            </p>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            {ratingMetrics.ratingSource === "listing" ? (
              <>
                <p className="text-[14.5px] font-semibold text-[#14121A]">
                  {ratingMetrics.listingRatingSummary.totalReviews} verified{" "}
                  {ratingMetrics.listingRatingSummary.totalReviews === 1
                    ? "review"
                    : "reviews"}
                </p>
                <p className="text-[13px] text-[#6B6779]">
                  Verified feedback from buyers who completed this{" "}
                  {isService ? "service" : "listing"}.
                </p>
              </>
            ) : ratingMetrics.ratingSource === "shop" ? (
              <>
                <p className="text-[14.5px] font-semibold text-[#14121A]">
                  No {isService ? "service" : "product"} reviews yet
                </p>
                <p className="text-[13px] text-[#6B6779]">
                  Showing the seller&apos;s overall rating.
                </p>
                {product.seller.sellerId && !product.isDemo ? (
                  <Link
                    href={`/store/${encodeURIComponent(product.seller.sellerId)}`}
                    className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-[#4E2A84] hover:text-[#381C63] hover:underline"
                  >
                    <span>View Shop Reviews</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : null}
              </>
            ) : (
              <>
                <p className="text-[14.5px] font-semibold text-[#14121A]">
                  No verified reviews yet
                </p>
                <p className="text-[13px] text-[#6B6779]">
                  Reviews from verified campus buyers will appear here once
                  completed orders are rated.
                </p>
              </>
            )}
          </div>
        </div>

        {listingReviews.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 border-t border-[#F0EEF3] pt-5 md:grid-cols-2">
            {listingReviews.map((review) => (
              <ReviewCard
                key={review.id}
                review={review}
                onEdit={
                  review.canEdit
                    ? (rv) => {
                        setReviewActionError(null);
                        setReviewModalMode({ type: "edit", review: rv });
                      }
                    : undefined
                }
              />
            ))}
          </div>
        ) : null}
      </section>

      {/* 4. Photo Lightbox Zoom Modal */}
      {zoomOpen && activePhotoUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Zoomed product image"
          onClick={() => setZoomOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <button
            type="button"
            onClick={() => setZoomOpen(false)}
            aria-label="Close zoomed image"
            className="absolute right-4 top-4 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/90 text-[#14121A] shadow-md hover:bg-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={activePhotoUrl}
            alt={product.imageAlt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      ) : null}

      {/* 4b. Unified Report Dialog */}
      <ReportDialog
        open={reportOpen}
        targetKind={product.isFreeNotice ? "free_notice" : "listing"}
        targetId={product.id}
        targetLabel={product.title}
        onClose={() => setReportOpen(false)}
      />

      {/* 5. Mobile Sticky Bottom Action Bar */}
      {canAddToCart ? (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 border-t border-[#E6E3EE] bg-white/95 px-4 py-3 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] backdrop-blur-md md:hidden">
          <div>
            <p className="text-[11px] font-medium text-[#6B6779]">Total</p>
            <p className="tabular-price text-lg font-extrabold text-[#4E2A84]">
              {formatSenToRm(activePriceSen * clampedQuantity)}
            </p>
          </div>
          <form action={cartFormAction}>
            <input type="hidden" name="listingId" value={product.id} />
            <input
              type="hidden"
              name="variantId"
              value={activeVariant?.id ?? ""}
            />
            <input
              type="hidden"
              name="quantity"
              value={String(clampedQuantity)}
            />
            {/* UI: MOBILE ADD TO CART BUTTON — Sticky bottom CTA bar on mobile screens (< 1024px) */}
            <button
              type="submit"
              disabled={!canAddToCart || isCartPending}
              className="press-feedback inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-sm font-bold text-white shadow-sm hover:bg-[#381C63] disabled:opacity-60"
            >
              <ShoppingCart className="h-4 w-4" aria-hidden="true" />
              <span>{isCartPending ? "Adding..." : "Add to Cart"}</span>
            </button>
          </form>
        </div>
      ) : null}
      {/* Phase 10R: Review Write/Edit Dialog triggered from Product/Service Detail */}
      {reviewModalMode ? (
        <ReviewDialog
          key={
            reviewModalMode.type === "edit"
              ? `pdp-edit-${reviewModalMode.review.id}`
              : `pdp-new-${writeReviewOrder?.orderId ?? product.id}`
          }
          open
          orderCode={writeReviewOrder?.orderCode ?? null}
          items={[
            {
              id: product.id,
              listingId: product.id,
              title: writeReviewOrder?.itemTitle ?? product.title,
              variantLabel:
                reviewModalMode.type === "edit"
                  ? reviewModalMode.review.purchasedVariantLabel
                  : writeReviewOrder?.variantLabel ?? null,
              imageUrl: writeReviewOrder?.imageUrl ?? product.imageUrls[0] ?? null,
              isService,
            },
          ]}
          initialReview={
            reviewModalMode.type === "edit"
              ? {
                  id: reviewModalMode.review.id,
                  listingId: product.id,
                  rating: reviewModalMode.review.rating,
                  comment: reviewModalMode.review.comment,
                  isAnonymous:
                    reviewModalMode.review.ownEditableDraft?.isAnonymous ??
                    reviewModalMode.review.isAnonymous,
                  imagePaths:
                    reviewModalMode.review.ownEditableDraft?.imagePaths ?? [],
                  videoPath:
                    reviewModalMode.review.ownEditableDraft?.videoPath ?? null,
                }
              : null
          }
          submitting={reviewActionBusy}
          errorMessage={reviewActionError}
          onClose={() => {
            if (!reviewActionBusy) setReviewModalMode(null);
          }}
          onSubmit={async (payload) => {
            setReviewActionBusy(true);
            setReviewActionError(null);
            try {
              const res =
                reviewModalMode.type === "edit"
                  ? await editVerifiedReviewAction({
                      reviewId: reviewModalMode.review.id,
                      rating: payload.rating,
                      comment: payload.comment,
                      isAnonymous: payload.isAnonymous,
                      imagePaths: payload.imagePaths,
                      videoPath: payload.videoPath,
                    })
                  : writeReviewOrder
                    ? await submitVerifiedReviewAction({
                        orderId: writeReviewOrder.orderId,
                        listingId: product.id,
                        rating: payload.rating,
                        comment: payload.comment,
                        isAnonymous: payload.isAnonymous,
                        imagePaths: payload.imagePaths,
                        videoPath: payload.videoPath,
                      })
                    : { ok: false, message: "Eligible completed order not found." };

              if (!res.ok) {
                setReviewActionError(res.message);
                return;
              }
              setReviewModalMode(null);
              setReviewSuccessNotice(res.message);
              router.refresh();
            } catch {
              setReviewActionError("Network error while saving review. Please try again.");
            } finally {
              setReviewActionBusy(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
