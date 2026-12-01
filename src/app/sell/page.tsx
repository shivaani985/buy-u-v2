import type { Metadata } from "next";
import { SellerGate } from "@/components/seller/SellerGate";
import { SellListingForm } from "@/components/seller/SellListingForm";
import { getSellFormOptions } from "@/lib/seller/data";
import {
  evaluateSellerEligibility,
  type SellListingKind,
} from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Create Listing",
  description:
    "Create and publish a campus listing or student service on Buy-U UMSKAL.",
};

const VALID_SELL_TYPES = new Set<SellListingKind>([
  "preloved",
  "business",
  "food",
  "service",
]);

export default async function SellPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const [params, session] = await Promise.all([
    searchParams,
    getSessionSummary(),
  ]);
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/sell" />;
  }

  const rawType = (params.type ?? "").trim().toLowerCase() as SellListingKind;
  const initialListingType: SellListingKind = VALID_SELL_TYPES.has(rawType)
    ? rawType
    : "preloved";

  const { categories, collectionAreas, storefront } =
    await getSellFormOptions(session);

  const sellerDisplayName =
    session.profile?.display_name ||
    session.profile?.full_name ||
    session.email?.split("@")[0] ||
    "UMS Student";

  return (
    <SellListingForm
      categories={categories}
      collectionAreas={collectionAreas}
      storefrontName={storefront?.shopName ?? null}
      sellerDisplayName={sellerDisplayName}
      initialListingType={initialListingType}
    />
  );
}
