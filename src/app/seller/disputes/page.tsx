import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, Gavel, Layers, RefreshCw } from "lucide-react";
import { SellerDisputesClient } from "@/components/seller/SellerDisputesClient";
import { SellerGate } from "@/components/seller/SellerGate";
import { getSellerDisputesData } from "@/lib/disputes/data";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Seller Disputes",
  description:
    "Track disputes reported by buyers or sellers, share private evidence when a response is needed, and follow financial settlement.",
};

export const dynamic = "force-dynamic";

export default async function SellerDisputesPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string | string[] }>;
}) {
  const [session, sp] = await Promise.all([getSessionSummary(), searchParams]);
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/seller/disputes" />;
  }

  const { disputes, error, serverNow } = await getSellerDisputesData(session);
  const initialCaseId =
    typeof sp.case === "string" && sp.case.trim().length > 0
      ? sp.case.trim()
      : null;

  if (error) {
    const unavailableCards = [
      { label: "All Disputes", icon: Gavel },
      { label: "Open", icon: Clock },
      { label: "Under Review", icon: Layers },
      { label: "Resolved", icon: CheckCircle2 },
    ];
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
          {unavailableCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="flex items-center gap-3.5 rounded-[18px] border border-[#ECEAF2] bg-white p-4 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F0EEF3] text-[#6B6779]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-[12.5px] font-medium text-[#5B5668]">
                    {card.label}
                  </p>
                  <p className="mt-0.5 text-[15px] font-semibold text-[#6B6779]">
                    Unavailable
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <section
          role="alert"
          className="rounded-[18px] border border-[#ECEAF2] bg-white p-6 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
        >
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-[#14121A]">
                Could not load your disputes
              </h2>
              <p className="mt-1 text-[13.5px] text-[#5B5668]">{error}</p>
              <Link
                href="/seller/disputes"
                className="bu-press mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#381C63]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Try again</span>
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <SellerDisputesClient
      disputes={disputes}
      serverNow={serverNow ?? 0}
      initialCaseId={initialCaseId}
    />
  );
}
