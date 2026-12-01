import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { getOrderCompletionMode } from "@/app/orders/actions";
import { BuyerOrderDetails } from "@/components/orders/BuyerOrderDetails";
import { isValidUuid } from "@/lib/disputes/validation";
import { getBuyerOrdersData } from "@/lib/orders/data";
import { withOrderListQuery, type OrderSearchParams } from "@/lib/orders/navigation";
import { getSessionSummary } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Order Details" };

export default async function Page({ params, searchParams }: {
  params: Promise<{ orderId: string }>; searchParams: Promise<OrderSearchParams>;
}) {
  const [{ orderId }, filters, session] = await Promise.all([params, searchParams, getSessionSummary()]);
  if (!isValidUuid(orderId)) notFound();
  const { eligibility, orders, error, serverNow } = await getBuyerOrdersData(session, { orderId });
  if (eligibility.code === "unauthenticated") redirect(`/login?next=${encodeURIComponent(withOrderListQuery(`/orders/${orderId}`, filters))}`);
  if (error) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-10">
          <Link
            href={withOrderListQuery("/orders", filters)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B6779] transition hover:text-[#4E2A84]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to My Orders</span>
          </Link>
          <section
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-2xl border border-[#F5C2C0] bg-[#FFF8F8] p-6"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B42318]" aria-hidden="true" />
            <p className="text-sm font-medium text-[#4A4656]">{error}</p>
          </section>
        </div>
      </div>
    );
  }
  const order = orders[0];
  if (!order) notFound();
  if (order.checkout && order.checkout.status !== "paid") {
    redirect(withOrderListQuery(`/orders/checkout/${order.checkout.id}`, filters));
  }
  const mode = order.status === "paid" ? await getOrderCompletionMode() : "unavailable";
  return (
    <BuyerOrderDetails
      order={order}
      back={withOrderListQuery("/orders", filters)}
      mode={mode}
      serverNow={serverNow}
      startReview={filters.review === "1"}
    />
  );
}
