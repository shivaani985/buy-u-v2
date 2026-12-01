import Link from "next/link";
import { ArrowRight, Package, Tag } from "lucide-react";
import { ListingImage } from "@/components/shared/ListingImage";
import type { SalesRange } from "@/lib/seller/financials";
import type { OverviewTopListing } from "@/lib/seller/overview-data";

interface TopListingsPanelProps {
  listings: OverviewTopListing[];
  range: SalesRange;
  unavailable?: boolean;
}

function formatRm(sen: number): string {
  return `RM ${(Math.max(0, sen) / 100).toFixed(2)}`;
}

function getRangeCaption(range: SalesRange): string {
  if (range === "30d") return "Last 30 days";
  if (range === "all") return "All time";
  return "Last 7 days";
}

export function TopListingsPanel({ listings, range, unavailable = false }: TopListingsPanelProps) {
  const maxRevenueSen = Math.max(...listings.map((l) => l.netRevenueSen), 1);

  return (
    <section
      aria-labelledby="top-listings-heading"
      className="flex h-full flex-col rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Tag
            className="h-[18px] w-[18px] shrink-0 text-[#4E2A84]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <h2
            id="top-listings-heading"
            className="whitespace-nowrap text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
          >
            Top listings
          </h2>
          <span className="whitespace-nowrap rounded-full bg-[#F5F3FA] px-2 py-0.5 text-[11px] font-medium text-[#6B6779]">
            {getRangeCaption(range)}
          </span>
        </div>

        <Link
          href={`/seller/analytics?range=${range}`}
          className="group inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-semibold text-[#4E2A84] hover:text-[#381C63]"
        >
          <span>View all</span>
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>

      {listings.length === 0 ? (
        <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 py-8 text-center">
          <Tag className="h-6 w-6 text-[#9B96A8]" aria-hidden="true" />
          <p className="mt-2 text-[13.5px] font-semibold text-[#14121A]">
            {unavailable ? "Listing revenue is temporarily unavailable." : `No listing revenue in ${getRangeCaption(range).toLowerCase()}`}
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B6779]">
            {unavailable ? "Refresh to try again." : "Top-performing listings by net revenue will appear here."}
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-4">
          {listings.map((item) => {
            const pct = Math.max(
              8,
              Math.round((item.netRevenueSen / maxRevenueSen) * 100)
            );
            return (
              <li key={item.listingId} className="flex items-center gap-3">
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F3FA]">
                  <ListingImage
                    src={item.imageUrl}
                    alt={item.title}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                        <Package className="h-4 w-4" aria-hidden="true" />
                      </div>
                    }
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
                      {item.title}
                    </p>
                    <span className="tabular-price shrink-0 text-[13.5px] font-semibold text-[#14121A]">
                      {formatRm(item.netRevenueSen)}
                    </span>
                  </div>
                  <div
                    className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F0EEF3]"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full rounded-full bg-[#4E2A84] transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
