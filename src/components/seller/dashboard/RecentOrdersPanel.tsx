import Link from "next/link";
import { ArrowRight, ListOrdered, Package } from "lucide-react";
import { ListingImage } from "@/components/shared/ListingImage";
import type { OverviewRecentOrder } from "@/lib/seller/overview-data";

interface RecentOrdersPanelProps {
  orders: OverviewRecentOrder[];
}

function formatRm(sen: number): string {
  return `RM ${(Math.max(0, sen) / 100).toFixed(2)}`;
}

function getStatusPillClasses(tab: string, label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes("refund")) {
    return "bg-[#F0EEF3] text-[#4A4656]";
  }
  if (tab === "completed") {
    return "bg-[#ECFDF3] text-[#027A48]";
  }
  if (tab === "in-progress") {
    return "bg-[#EDE5F6] text-[#4E2A84]";
  }
  if (tab === "refund-dispute") {
    return "bg-[#FEF2F2] text-[#B42318]";
  }
  if (tab === "to-pay") {
    return "bg-[#FEF3E6] text-[#B54708]";
  }
  return "bg-[#F0EEF3] text-[#4A4656]";
}

export function RecentOrdersPanel({ orders }: RecentOrdersPanelProps) {
  return (
    <section
      aria-labelledby="recent-orders-heading"
      className="flex h-full flex-col rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListOrdered
            className="h-[18px] w-[18px] text-[#4E2A84]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <h2
            id="recent-orders-heading"
            className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
          >
            Recent orders
          </h2>
        </div>

        <Link
          href="/seller/orders"
          className="group inline-flex items-center gap-1 text-[13px] font-semibold text-[#4E2A84] hover:text-[#381C63]"
        >
          <span>View all</span>
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>

      {orders.length === 0 ? (
        <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 py-8 text-center">
          <Package className="h-6 w-6 text-[#9B96A8]" aria-hidden="true" />
          <p className="mt-2 text-[13.5px] font-semibold text-[#14121A]">
            No orders yet
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B6779]">
            Buyer orders for your listings will appear here.
          </p>
        </div>
      ) : (
        <ul className="mt-3.5 divide-y divide-[#F0EEF3]">
          {orders.map((order) => (
            <li key={order.id}>
              <Link
                href={`/seller/orders/${order.id}`}
                className="group flex items-center justify-between gap-3 rounded-xl px-1.5 py-2.5 transition-colors duration-150 hover:bg-[#FAF9FC]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F3FA]">
                    <ListingImage
                      src={order.thumbnailUrl}
                      alt={order.title}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                          <Package className="h-4 w-4" aria-hidden="true" />
                        </div>
                      }
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#14121A] group-hover:text-[#4E2A84]">
                      {order.title}
                      {order.extraItemCount > 0 ? (
                        <span className="ml-1 text-[12px] font-normal text-[#6B6779]">
                          +{order.extraItemCount} more
                        </span>
                      ) : null}
                    </p>
                    <p className="truncate font-mono text-[11.5px] text-[#7A7589]">
                      #{order.orderCode}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="tabular-price text-[13.5px] font-semibold text-[#14121A]">
                    {formatRm(order.amountSen)}
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${getStatusPillClasses(
                      order.statusTab,
                      order.statusLabel
                    )}`}
                  >
                    {order.statusLabel}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
