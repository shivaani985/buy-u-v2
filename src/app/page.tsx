import Link from "next/link";
import { Suspense } from "react";
import { Info } from "lucide-react";
import { CategoryGrid } from "@/components/home/CategoryGrid";
import { HomeListingSection } from "@/components/home/HomeListingSection";
import { InterestReminderModal } from "@/components/home/InterestReminderModal";
import { SearchHero } from "@/components/home/SearchHero";
import { SellerCta } from "@/components/home/SellerCta";
import { LandingPage } from "@/components/landing/LandingPage";
import { HomeContentLoading } from "@/components/loading/marketplace";
import { getCategories, getListings } from "@/lib/catalog";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { uniqueHomeListings } from "@/lib/home";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import type { Listing } from "@/types/marketplace";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";

interface HomePageProps {
  searchParams: Promise<{ demo?: string }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const useDemo = params.demo === "1";

  const session = await getSessionSummary();
  if (!session.isAuthenticated) return <LandingPage />;

  return (
    <div className="min-h-screen bg-[#F7F7F9]">
      {useDemo ? (
        <div className="mx-auto w-full max-w-[1440px] px-4 pt-3 sm:px-5 lg:px-6">
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#1D70B8]/30 bg-[#E4F0FC] px-4 py-2.5 text-xs font-semibold text-[#14538A]"
          >
            <span className="inline-flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
              Explicit Demo Preview (?demo=1) — sample catalog items shown,
              never mixed with live Supabase inventory.
            </span>
            <Link
              href="/"
              className="rounded-full border border-[#1D70B8] bg-white px-3 py-1 text-xs font-semibold text-[#14538A] hover:bg-[#1D70B8] hover:text-white"
            >
              Return to Live Mode
            </Link>
          </div>
        </div>
      ) : null}

      <SearchHero session={session} useDemo={useDemo} />
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-14 sm:px-5 lg:px-6">
        <Suspense fallback={<HomeContentLoading />}>
          <HomeContent session={session} useDemo={useDemo} />
        </Suspense>
      </div>
    </div>
  );
}

async function HomeContent({ session, useDemo }: {
  session: Awaited<ReturnType<typeof getSessionSummary>>;
  useDemo: boolean;
}) {
  const isStaff = session.profile?.university_role?.toLowerCase() === "staff";

  const [categoriesResult, listingsResult] = await Promise.all([
    getCategories({ useDemo }),
    getListings({ useDemo }),
  ]);

  let favouriteIds: string[] = [];
  let recommendations: Listing[] = [];
  let showInterestReminder = false;
  if (!useDemo && session.isActiveMember && session.profile?.id) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const buyerEligible = evaluateBuyerEligibility(session).eligible;
      const checkInterests = buyerEligible && !session.isActiveAdmin;
      const [favRes, interestCheckRes] = await Promise.all([
        supabase
          .from("favourites")
          .select("listing_id")
          .eq("user_id", session.profile.id),
        checkInterests
          ? supabase
              .from("user_category_interests")
              .select("category_id")
              .eq("user_id", session.profile.id)
              .limit(1)
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (favRes.data) {
        favouriteIds = (favRes.data as { listing_id: string }[]).map(
          (r) => r.listing_id
        );
      }
      // LOGIC: INTEREST PERSONALISATION REMINDER
      // Show only to eligible non-admin members whose interest query succeeded with zero saved interests.
      if (
        checkInterests &&
        !interestCheckRes.error &&
        Array.isArray(interestCheckRes.data) &&
        interestCheckRes.data.length === 0
      ) {
        showInterestReminder = true;
      }
      if (listingsResult.source === "supabase" && buyerEligible) {
        const latest = uniqueHomeListings(listingsResult.data).slice(0, 6).map((item) => item.id);
        // LOGIC: RECOMMENDATIONS — Calls Supabase RPC get_member_recommendations using member category interests
        let ranked = await supabase.rpc("get_member_recommendations", { p_exclude: latest });
        // A small catalogue may have no other eligible cards beyond Latest on Campus.
        if (!ranked.error && ranked.data?.length === 0 && latest.length > 0) {
          ranked = await supabase.rpc("get_member_recommendations", { p_exclude: [] });
        }
        const ids = (ranked.error ? [] : ranked.data ?? []).map((row: { listing_id: string }) => row.listing_id);
        if (ids.length > 0) {
          const hydrated = await getListings({}, undefined, ids);
          if (hydrated.source === "supabase") {
            const rows = new Map(hydrated.data.map((item) => [item.id, item]));
            recommendations = ids.flatMap((id: string) => {
              const item = rows.get(id);
              return item && (item.listingType === "service" || (item.availableStock ?? 0) > 0) ? [item] : [];
            });
          }
        }
      }
    }
  }

  return (
    <>
      {showInterestReminder && session.profile?.id ? (
        <InterestReminderModal userId={session.profile.id} />
      ) : null}
      <CategoryGrid categories={categoriesResult.data} source={categoriesResult.source} useDemo={useDemo} />
      <HomeListingSection
        listings={listingsResult.data}
        source={listingsResult.source}
        notice={listingsResult.notice}
        useDemo={useDemo}
        favouriteIds={favouriteIds}
        canFavourite={session.isActiveMember}
        canPurchase={session.isActiveMember}
        currentUserId={session.profile?.id ?? null}
        recommendations={recommendations}
      />
      {isStaff ? (
        <SellerCta marketplaceHref={useDemo ? "/marketplace?demo=1" : "/marketplace"} />
      ) : evaluateSellerEligibility(session).eligible ? (
        <SellerCta />
      ) : null}
    </>
  );
}
