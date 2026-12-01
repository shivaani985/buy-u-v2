import Link from "next/link";
import {
  CheckCircle2,
  ChevronRight,
  PackageX,
  ShieldAlert,
  ShoppingBag,
  Zap,
} from "lucide-react";

interface NeedsAttentionPanelProps {
  inProgressOrderCount: number;
  openDisputesCount: number | null;
  unresolvedDisputesCount: number | null;
  outOfStockCount: number;
}

export function NeedsAttentionPanel({
  inProgressOrderCount,
  openDisputesCount,
  unresolvedDisputesCount,
  outOfStockCount,
}: NeedsAttentionPanelProps) {
  const disputeCount = unresolvedDisputesCount;
  const disputeLabel =
    disputeCount === null || disputeCount > (openDisputesCount ?? 0)
      ? "Unresolved disputes"
      : "Open disputes";

  const allClear =
    inProgressOrderCount === 0 && disputeCount === 0 && outOfStockCount === 0;

  const items = [
    {
      href: "/seller/orders",
      icon: ShoppingBag,
      iconBg: "bg-[#F4F0FA] text-[#4E2A84]",
      label: "Orders in progress",
      description: "Manage order fulfilment",
      count: inProgressOrderCount,
      countClass:
        inProgressOrderCount > 0 ? "text-[#4E2A84]" : "text-[#7A7589]",
    },
    {
      href: "/seller/disputes",
      icon: ShieldAlert,
      iconBg: "bg-[#FEF2F2] text-[#B42318]",
      label: disputeLabel,
      description: disputeCount === null ? "Could not load dispute count" : "Review unresolved cases",
      count: disputeCount ?? "Unavailable",
      countClass: disputeCount === null || disputeCount > 0 ? "text-[#B42318]" : "text-[#7A7589]",
    },
    {
      href: "/seller/listings?stock=out",
      icon: PackageX,
      iconBg: "bg-[#FEF3E6] text-[#B54708]",
      label: "Out of stock listings",
      description: "Restock or update availability",
      count: outOfStockCount,
      countClass: outOfStockCount > 0 ? "text-[#B54708]" : "text-[#7A7589]",
    },
  ];

  return (
    <section
      aria-labelledby="needs-attention-heading"
      className="rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      <div className="flex items-center gap-2">
        <Zap
          className="h-[18px] w-[18px] text-[#4E2A84]"
          strokeWidth={1.9}
          aria-hidden="true"
        />
        <h2
          id="needs-attention-heading"
          className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
        >
          Needs attention
        </h2>
      </div>

      {allClear ? (
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#ECFDF3] bg-[#ECFDF3]/70 p-3.5 text-[#027A48]">
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-[13.5px] font-semibold">All caught up</p>
            <p className="text-[12px] text-[#027A48]/85">
              No pending orders, unresolved disputes, or out-of-stock items.
            </p>
          </div>
        </div>
      ) : null}

      <ul className="mt-3.5 space-y-2.5">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.label}>
              <Link
                href={item.href}
                className="bu-press group flex items-center justify-between gap-3 rounded-2xl border border-[#F0EEF3] bg-[#FAF9FC] px-3.5 py-3 transition-colors duration-150 hover:border-[#4E2A84]/30 hover:bg-[#F6F3FB]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${item.iconBg}`}
                  >
                    <Icon
                      className="h-[18px] w-[18px]"
                      strokeWidth={1.85}
                      aria-hidden="true"
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#14121A] group-hover:text-[#4E2A84]">
                      {item.label}
                    </p>
                    <p className="truncate text-[12px] text-[#6B6779]">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`tabular-price text-[17px] font-bold ${item.countClass}`}
                  >
                    {item.count}
                  </span>
                  <ChevronRight
                    className="h-4 w-4 text-[#9B96A8] transition-transform group-hover:translate-x-0.5 group-hover:text-[#4E2A84]"
                    aria-hidden="true"
                  />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
