import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, Lock } from "lucide-react";
import { OrdersClient } from "@/components/orders/OrdersClient";
import { getBuyerOrdersData } from "@/lib/orders/data";
import { getSessionSummary } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "My Orders",
  description: "Track payments, purchases and services.",
};

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const session = await getSessionSummary();
  const { eligibility, pendingCheckouts, orders, error, serverNow } =
    await getBuyerOrdersData(session);

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-10">
        {!eligibility.eligible ? (
          <section className="rounded-2xl border border-[#E2E0EB] bg-white p-6 sm:p-8">
            <div className="flex items-start gap-3">
              <Lock
                className="mt-0.5 h-5 w-5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <div>
                <h1 className="text-base font-bold text-[#14121A]">
                  {eligibility.code === "unauthenticated"
                    ? "Sign in to view your orders"
                    : "Buyer access required"}
                </h1>
                <p className="mt-1 text-sm text-[#6B6779]">
                  {eligibility.reason}
                </p>
                {eligibility.code === "unauthenticated" ? (
                  <Link
                    href="/login?next=%2Forders"
                    className="mt-4 inline-flex items-center rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#381C63]"
                  >
                    Sign In with UMS Email
                  </Link>
                ) : null}
              </div>
            </div>
          </section>
        ) : error ? (
          <section
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-[#F5C2C0] bg-[#FFF8F8] p-6"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-[#B42318]"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-[#4A4656]">{error}</p>
          </section>
        ) : (
          <OrdersClient pendingCheckouts={pendingCheckouts} orders={orders} serverNow={serverNow} />
        )}
      </div>
    </div>
  );
}
