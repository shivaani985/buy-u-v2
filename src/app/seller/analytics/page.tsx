import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, RefreshCw } from "lucide-react";
import { SellerAnalyticsClient } from "@/components/analytics/SellerAnalyticsClient";
import { SellerGate } from "@/components/seller/SellerGate";
import {
  bucketSellerSalesTrend,
  computeSellerAnalytics,
  resolveSellerReportingWindow,
} from "@/lib/analytics/metrics";
import { loadSellerAnalyticsDataset } from "@/lib/analytics/seller-data";
import { formatSellerReportingPeriod } from "@/lib/analytics/seller-report";
import { resolvePublicStorageUrl } from "@/lib/format";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = {
  title: "Seller Analytics",
  description: "Understand your sales, earnings and listing performance.",
};

export const dynamic = "force-dynamic";

export default async function SellerAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{
    range?: string | string[];
    start?: string | string[];
    end?: string | string[];
  }>;
}) {
  const [session, sp] = await Promise.all([getSessionSummary(), searchParams]);
  const elig = evaluateSellerEligibility(session);

  if (!elig.eligible) {
    return <SellerGate eligibility={elig} nextPath="/seller/analytics" />;
  }
  const sellerId = session.profile?.id;
  if (!sellerId) {
    return null;
  }

  const customStart =
    typeof sp.start === "string" ? sp.start.trim() : undefined;
  const customEnd = typeof sp.end === "string" ? sp.end.trim() : undefined;
  const window = Array.isArray(sp.range)
    ? null
    : resolveSellerReportingWindow(sp.range, undefined, customStart, customEnd);
  const service = getServerServiceClient();
  const dataset =
    window && service
      ? await loadSellerAnalyticsDataset(service, sellerId)
      : null;
  const analytics =
    window && dataset ? computeSellerAnalytics(sellerId, dataset, window) : null;

  const supabaseUrl = getPublicSupabaseEnv()?.url ?? null;
  const listingMetaById: Record<
    string,
    { imageUrl: string | null; isFood: boolean }
  > = {};
  if (dataset) {
    for (const listing of dataset.listings) {
      if (listing.seller_id !== sellerId) continue;
      const firstPath = Array.isArray(listing.image_paths)
        ? listing.image_paths[0]
        : null;
      listingMetaById[listing.id] = {
        imageUrl: resolvePublicStorageUrl("listings", firstPath, supabaseUrl),
        isFood: Boolean(listing.is_food),
      };
    }
  }

  const retry = new URLSearchParams({ range: window?.key ?? "30d" });
  if (window?.key === "custom" && customStart && customEnd) {
    retry.set("start", customStart);
    retry.set("end", customEnd);
  }

  if (!window || !analytics) {
    const isInvalidCustom = !window;
    return (
      <div
        role="status"
        className="rounded-[18px] border border-[#ECEAF2] bg-white p-6 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
            <AlertCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-[16px] font-semibold text-[#14121A]">
              {isInvalidCustom
                ? "Invalid custom reporting dates"
                : "Analytics data is temporarily unavailable"}
            </h2>
            <p className="mt-1 text-[13.5px] text-[#5B5668]">
              {isInvalidCustom
                ? "Choose a valid calendar start and end date (end date on or after start date) to view your custom report."
                : "We could not load a complete seller reporting snapshot right now. No figures were approximated or shown as RM 0.00."}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Link
                href={
                  isInvalidCustom
                    ? "/seller/analytics?range=30d"
                    : `/seller/analytics?${retry.toString()}`
                }
                className="bu-press inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#381C63]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isInvalidCustom ? "Show Last 30 Days" : "Try again"}</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <SellerAnalyticsClient
      key={retry.toString()}
      range={window.key}
      customStart={window.key === "custom" ? customStart : null}
      customEnd={window.key === "custom" ? customEnd : null}
      period={formatSellerReportingPeriod(window)}
      windowStartMs={window.startMs}
      windowEndMs={window.endMs}
      asOf={window.key === "custom" ? null : window.endMs}
      analytics={analytics}
      trend={bucketSellerSalesTrend(analytics.salesTrend, window)}
      listingMetaById={listingMetaById}
    />
  );
}
