import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { EditListingForm } from "@/components/seller/EditListingForm";
import { SellerGate } from "@/components/seller/SellerGate";
import { getSellerListingForEdit } from "@/lib/seller/data";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Edit Listing",
  description:
    "Edit your Buy-U campus listing, manage variants, inventory, photos, and publication status.",
};

interface EditListingPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditListingPage({ params }: EditListingPageProps) {
  const { id } = await params;
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath={`/sell/${id}`} />;
  }

  const loaded = await getSellerListingForEdit(session, id);

  if (loaded.status !== "ok") {
    return (
      <div className="mx-auto max-w-xl py-8">
        <div className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-8">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#B42318]">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>
              {loaded.status === "forbidden"
                ? "Ownership Required"
                : "Listing Unavailable"}
            </span>
          </div>
          <h2 className="mt-2 text-xl font-bold tracking-[-0.02em] text-[#14121A]">
            {loaded.status === "forbidden"
              ? "Cannot Edit This Listing"
              : "Listing Not Found"}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#4A4656]">
            {loaded.message}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/seller/listings"
              className="bu-press inline-flex items-center gap-2 rounded-xl bg-[#4E2A84] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#381C63]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Listings</span>
            </Link>
            <Link
              href="/sell"
              className="bu-press inline-flex items-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 py-2.5 text-sm font-semibold text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84]"
            >
              <span>Create New Listing</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const sellerDisplayName =
    session.profile?.display_name ||
    session.profile?.full_name ||
    session.email?.split("@")[0] ||
    "UMS Student";

  return (
    <div className="space-y-4">
      <Link
        href="/seller/listings"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4E2A84] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Listings</span>
      </Link>

      <EditListingForm
        listing={loaded.listing}
        categories={loaded.categories}
        collectionAreas={loaded.collectionAreas}
        sellerDisplayName={sellerDisplayName}
      />
    </div>
  );
}
