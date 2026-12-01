import type { Metadata } from "next";
import { SellerGate } from "@/components/seller/SellerGate";
import { SellerReviewsClient } from "@/components/seller/SellerReviewsClient";
import { loadSellerReviewsDataset } from "@/lib/reviews/seller-reviews";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = {
  title: "Reviews",
  description:
    "View verified buyer ratings and respond publicly to reviews on Buy-U.",
};

export const dynamic = "force-dynamic";

export default async function SellerReviewsPage() {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/seller/reviews" />;
  }

  const sellerId = session.profile?.id;
  if (!sellerId) return null;

  const env = getPublicSupabaseEnv();
  const service = getServerServiceClient();
  const dataset = await loadSellerReviewsDataset(
    service,
    sellerId,
    env?.url ?? null
  );

  return (
    <SellerReviewsClient
      available={dataset.available}
      unavailableReason={dataset.unavailableReason}
      reviews={dataset.reviews}
      stats={dataset.stats}
    />
  );
}
