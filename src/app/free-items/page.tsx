import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, Gift, Lock } from "lucide-react";
import { FreeItemsClient } from "@/components/free-items/FreeItemsClient";
import { isValidUuid } from "@/lib/buyer/validation";
import { getFreeNoticeboardData } from "@/lib/marketplace/free-noticeboard-data";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Free Items",
  description: "Find campus giveaways and share useful items with the UMS community.",
};

export const dynamic = "force-dynamic";

export default async function FreeItemsPage({ searchParams }: {
  searchParams: Promise<{ post?: string | string[] }>;
}) {
  const [session, params] = await Promise.all([getSessionSummary(), searchParams]);
  const data = await getFreeNoticeboardData(session);
  const focusedId = typeof params.post === "string" && isValidUuid(params.post) ? params.post : undefined;
  const next = focusedId ? `/free-items?post=${focusedId}` : "/free-items";

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-10">
        {data.buyer.eligible && data.buyer.userId && !data.error ? (
          <FreeItemsClient
            posts={data.posts}
            notifiedPostIds={data.notifiedPostIds}
            identity={data.identity}
            donorEligible={data.seller.eligible}
            userId={data.buyer.userId}
            serverNow={data.serverNow}
            focusedId={focusedId}
          />
        ) : (
          <section
            role={data.error ? "alert" : undefined}
            className={`mx-auto max-w-2xl rounded-2xl border p-6 sm:p-8 ${
              data.error
                ? "border-[#F5C2C0] bg-[#FFF8F8]"
                : "border-[#E2E0EB] bg-white"
            }`}
          >
            <div className="flex items-start gap-3.5">
              <span
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  data.error
                    ? "bg-[#FEF2F2] text-[#B42318]"
                    : session.isAuthenticated
                      ? "bg-[#F4F0FA] text-[#4E2A84]"
                      : "bg-[#E8F6F6] text-[#008285]"
                }`}
              >
                {data.error ? (
                  <AlertCircle className="h-5 w-5" aria-hidden="true" />
                ) : session.isAuthenticated ? (
                  <Lock className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Gift className="h-5 w-5" aria-hidden="true" />
                )}
              </span>
              <div>
                <h1 className="text-xl font-extrabold tracking-[-0.02em] text-[#14121A] sm:text-2xl">
                  Free Items
                </h1>
                <p className="mt-1 text-sm text-[#6B6779]">
                  Give what you don&apos;t need. Take what you can use.
                </p>
                <p className="mt-3 text-sm text-[#4A4656]">
                  {data.error ||
                    (session.isAuthenticated
                      ? data.buyer.reason ||
                        "Eligible UMS membership is required to browse."
                      : "Sign in with your UMS account to browse campus giveaways and view pickup locations.")}
                </p>
                {!session.isAuthenticated ? (
                  <Link
                    href={`/login?next=${encodeURIComponent(next)}`}
                    className="mt-4 inline-flex min-h-10 items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#381C63]"
                  >
                    Sign In with UMS Email
                  </Link>
                ) : null}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
