import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { SellerGate } from "@/components/seller/SellerGate";
import {
  StorefrontForm,
  type StorefrontPreviewListing,
} from "@/components/seller/StorefrontForm";
import { getSellerHubData } from "@/lib/seller/data";
import { getEffectiveListingStatus } from "@/lib/seller/listings-filter";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Storefront",
  description: "Customize your public UMS shop profile and availability.",
};

export const dynamic = "force-dynamic";

interface StorefrontPageProps {
  searchParams: Promise<{ initialized?: string }>;
}

export default async function SellerStorefrontPage({
  searchParams,
}: StorefrontPageProps) {
  const params = await searchParams;
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return (
      <SellerGate eligibility={eligibility} nextPath="/seller/storefront" />
    );
  }

  const sellerId = session.profile?.id ?? "";
  const hub = await getSellerHubData(session);
  const fallbackName =
    session.profile?.display_name ||
    session.profile?.full_name ||
    session.email?.split("@")[0] ||
    "Campus Storefront";

  // Representative up to 3 actual published listings for the live editor preview
  const previewListings: StorefrontPreviewListing[] = hub.listings
    .filter((l) => l.status === "published")
    .slice(0, 3)
    .map((l) => {
      const eff = getEffectiveListingStatus(l);
      const isService = l.kind === "service";
      let availabilityText = eff.label;
      if (!isService && eff.isAvailable && !l.isFood) {
        availabilityText = `${l.availableStock} in stock`;
      }
      return {
        id: l.id,
        title: l.title,
        imageUrl: l.imageUrl,
        priceSen: l.minPriceSen ?? l.priceSen,
        hasPriceRange:
          Boolean(l.hasVariants) &&
          typeof l.minPriceSen === "number" &&
          typeof l.maxPriceSen === "number" &&
          l.maxPriceSen > l.minPriceSen,
        isService,
        availabilityText,
      };
    });

  return (
    <div className="space-y-4">
      {params.initialized === "1" ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[16px] border border-[#A6F4C5] bg-[#ECFDF3] px-4 py-3 text-[13px] font-semibold text-[#027A48]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Your campus storefront has been initialized! Customize your name,
            bio, and branding below.
          </span>
        </div>
      ) : null}

      <StorefrontForm
        sellerId={sellerId}
        initialShopName={hub.storefront?.shopName || fallbackName}
        initialDescription={hub.storefront?.description || ""}
        initialLogoUrl={hub.storefront?.logoUrl ?? null}
        initialBannerUrl={hub.storefront?.bannerUrl ?? null}
        initialBusinessInfo={hub.storefront?.businessInfo ?? ""}
        initialIsOpen={hub.storefront?.isOpen ?? true}
        faculty={session.profile?.faculty ?? null}
        publishedCount={hub.counts.published}
        previewListings={previewListings}
      />
    </div>
  );
}
