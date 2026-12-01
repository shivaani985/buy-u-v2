import type { Metadata } from "next";
import { SellerGate } from "@/components/seller/SellerGate";
import { SellerListingsClient } from "@/components/seller/listings/SellerListingsClient";
import { getSellerHubData } from "@/lib/seller/data";
import type {
  ListingStatusFilter,
  ListingTypeTab,
} from "@/lib/seller/listings-filter";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "My Listings — Seller Hub",
  description:
    "Manage your campus products, student business items, food, services, and inventory on Buy-U.",
};

export const dynamic = "force-dynamic";

const VALID_TYPE_TABS = new Set<ListingTypeTab>([
  "all",
  "business",
  "preloved",
  "food",
  "service",
]);

interface SellerListingsPageProps {
  searchParams: Promise<{ status?: string; stock?: string; type?: string }>;
}

export default async function SellerListingsPage({
  searchParams,
}: SellerListingsPageProps) {
  const [params, session] = await Promise.all([
    searchParams,
    getSessionSummary(),
  ]);
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/seller/listings" />;
  }

  const hub = await getSellerHubData(session, "7d");

  const initialStatusFilter: ListingStatusFilter =
    params.stock === "out"
      ? "out_of_stock"
      : params.status === "published" ||
          params.status === "draft" ||
          params.status === "archived" ||
          params.status === "available" ||
          params.status === "out_of_stock" ||
          params.status === "preorder_open" ||
          params.status === "preorder_closed"
        ? params.status
        : "all";

  const rawType = (params.type ?? "").toLowerCase() as ListingTypeTab;
  const initialTypeTab: ListingTypeTab = VALID_TYPE_TABS.has(rawType)
    ? rawType
    : "all";

  return (
    <SellerListingsClient
      listings={hub.listings}
      counts={{
        total: hub.counts.total,
        published: hub.counts.published,
        draft: hub.counts.draft,
        soldOut: hub.counts.soldOut,
      }}
      initialStatusFilter={initialStatusFilter}
      initialTypeTab={initialTypeTab}
      loadError={hub.error}
    />
  );
}
