"use client";

import type { PointerEventHandler, RefObject } from "react";
import { Briefcase, Heart, Package, Plus, Utensils } from "lucide-react";
import { formatSenToRm } from "@/lib/format";
import type { SellListingKind } from "@/lib/seller/validation";

const PREVIEW_TYPE_LABEL: Record<SellListingKind, string> = {
  preloved: "Pre-loved",
  business: "Student Business",
  food: "Campus Food",
  service: "Services",
};

export interface CoverFramingControls {
  previewBoxRef: RefObject<HTMLDivElement | null>;
  isDraggingCover: boolean;
  coverZoom: number;
  isCoverAdjusted: boolean;
  coverFrameMetrics: {
    drawnW: number;
    drawnH: number;
    dx: number;
    dy: number;
  } | null;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onPointerMove: PointerEventHandler<HTMLDivElement>;
  onPointerUp: PointerEventHandler<HTMLDivElement>;
  onImageLoad: (naturalWidth: number, naturalHeight: number) => void;
  onZoomChange: (zoom: number) => void;
  onReset: () => void;
}

interface ListingCardPreviewProps {
  coverUrl: string | null;
  title: string;
  listingType: SellListingKind;
  categoryName: string;
  areaName?: string;
  condition?: string;
  priceSen: number;
  hasPriceRange?: boolean;
  isPreOrder?: boolean;
  isSoldOut?: boolean;
  sellerDisplayName?: string;
  timestampLabel?: string;
  coverFraming?: CoverFramingControls;
}

export function ListingCardPreview({
  coverUrl,
  title,
  listingType,
  categoryName,
  priceSen,
  hasPriceRange = false,
  isPreOrder = false,
  isSoldOut = false,
}: ListingCardPreviewProps) {
  const isService = listingType === "service";
  const isFood = listingType === "food";

  const typeLabel = PREVIEW_TYPE_LABEL[listingType];
  const cat = categoryName.trim();
  const subtitle = isFood
    ? typeLabel
    : !cat || cat.toLowerCase() === typeLabel.toLowerCase()
      ? typeLabel
      : `${typeLabel} · ${cat}`;

  const availabilityBadge = isService
    ? { label: "Service", cls: "bg-[#E4F0FC]/95 text-[#14538A] ring-1 ring-[#1D70B8]/20" }
    : isSoldOut
      ? { label: "Sold out", cls: "bg-[#3F3B4A]/90 text-white" }
      : isFood && isPreOrder
        ? { label: "Pre-order", cls: "bg-[#E4F0FC]/95 text-[#14538A] ring-1 ring-[#1D70B8]/20" }
        : null;

  const FallbackIcon = isFood ? Utensils : isService ? Briefcase : Package;

  return (
    <aside className="lg:sticky lg:top-6">
      <div className="rounded-[20px] border border-[#E2E0EB] bg-white p-4 shadow-[0_2px_10px_rgba(20,18,26,0.04)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#6B6779]">
          Live Card Preview
        </p>
        <p className="mt-0.5 text-xs text-[#7A7588]">
          How your listing appears to UMS buyers
        </p>

        {/* Synced 1:1 with R02 Revised MarketplaceListingCard */}
        <article className="mt-3.5 flex flex-col overflow-hidden rounded-[20px] border border-[#ECEAF2] bg-white p-2.5 shadow-[0_2px_8px_rgba(20,18,26,0.05)]">
          <div className="relative aspect-[1/0.94] w-full overflow-hidden rounded-[15px] bg-[#F3F1F7] select-none">
            {coverUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={coverUrl}
                alt={title || "Listing preview"}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#F3F1F7] p-4 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#4E2A84] shadow-[0_2px_8px_rgba(20,18,26,0.05)]">
                  <FallbackIcon
                    className="h-5 w-5"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </div>
                <span className="line-clamp-1 text-[11.5px] font-medium text-[#6B6779]">
                  {cat || "Cover photo preview"}
                </span>
              </div>
            )}

            {availabilityBadge ? (
              <span
                className={`pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none backdrop-blur-xs ${availabilityBadge.cls}`}
              >
                {availabilityBadge.label}
              </span>
            ) : null}

            <span
              aria-hidden="true"
              className="absolute top-2.5 right-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-[#4A4656] shadow-[0_2px_8px_rgba(20,18,26,0.08)]"
            >
              <Heart className="h-4 w-4" strokeWidth={1.9} />
            </span>
          </div>

          <div className="flex flex-1 flex-col px-1 pt-2.5 pb-0.5">
            <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-[1.32] tracking-[-0.01em] text-[#14121A]">
              {title.trim() || "Your listing title will appear here"}
            </h3>
            <p className="mt-0.5 truncate text-[12px] font-normal text-[#6B6779]">
              {subtitle}
            </p>

            <div className="mt-auto pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="tabular-price min-w-0 truncate text-[16px] font-bold leading-tight tracking-[-0.015em] text-[#14121A]">
                  {hasPriceRange ? (
                    <span className="mr-0.5 text-[12px] font-semibold text-[#5B5668]">
                      From
                    </span>
                  ) : null}
                  {priceSen > 0 ? formatSenToRm(priceSen) : "RM 0.00"}
                </p>
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                    isSoldOut
                      ? "bg-[#F0EEF3] text-[#A29CB0]"
                      : "bg-[#4E2A84] text-white shadow-[0_2px_6px_rgba(78,42,132,0.28)]"
                  }`}
                >
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                </span>
              </div>
            </div>
          </div>
        </article>
      </div>
    </aside>
  );
}
