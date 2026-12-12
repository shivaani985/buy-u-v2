"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Clock,
  Hourglass,
  Layers,
  LayoutGrid,
  Package,
  Search,
  ShieldAlert,
  ShoppingBag,
  X,
  XCircle,
} from "lucide-react";
import { formatSenToRm } from "@/lib/format";
import { formatMytDateTime } from "@/lib/financials/policy";
import {
  getOrderPresentation,
  isUnpaidOrderCancellable,
  ORDER_STATUS_TABS,
  type OrderTab,
  type OrderTypeFilter,
} from "@/lib/orders/lifecycle";
import { orderListQuery } from "@/lib/orders/navigation";
import {
  OrderBadge,
  OrderItems,
  orderButton,
  orderPrimary,
  type OrderDisplayItem,
} from "@/components/orders/OrderDisplay";
import {
  OrderContact,
  PaymentControls,
} from "@/components/orders/OrderControls";
import {
  useOrderClock,
  useOrderRefresh,
} from "@/components/orders/useOrderClock";

export interface OrderListEntry {
  id: string;
  code: string;
  name: string;
  sellerLogoUrl?: string | null;
  status: string;
  createdAt: string;
  subtotal?: number;
  discount?: number;
  amount: number;
  deadline: string | null;
  paymentStatus?: string | null;
  hasFinancialIssue?: boolean;
  refundStatus?: string | null;
  items: OrderDisplayItem[];
  isService?: boolean;
  canReview?: boolean;
  completionMethod?: string | null;
  hasEditableReview?: boolean;
  repurchase?: OrderDisplayItem["repurchase"];
  recipientId?: string;
  listingId?: string | null;
  checkout?: {
    groups: Array<{ id: string; name: string; items: OrderDisplayItem[] }>;
    subtotal: number;
    discount?: number;
    fee: number;
    childCodes: string[];
  };
}

const types: Array<{ id: OrderTypeFilter; label: string; icon: typeof Package }> = [
  { id: "all", label: "All Types", icon: LayoutGrid },
  { id: "products", label: "Products", icon: Package },
  { id: "services", label: "Services", icon: Briefcase },
];

const statusIcons: Record<OrderTab, typeof Layers> = {
  all: Layers,
  "to-pay": Clock,
  "in-progress": Hourglass,
  completed: CheckCircle2,
  "refund-dispute": ShieldAlert,
  cancelled: XCircle,
};

function getInitials(name: string): string {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "BU"
  );
}

export function OrderList({
  entries,
  serverNow,
}: {
  entries: OrderListEntry[];
  serverNow: number;
}) {
  const [notice, setNotice] = useState("");
  const [cancelledIds, setCancelledIds] = useState<Set<string>>(
    () => new Set()
  );
  const pathname = usePathname();
  const params = useSearchParams();
  const now = useOrderClock(serverNow);
  useOrderRefresh(
    entries.some(
      (entry) =>
        ["paid", "handed_over", "pending_payment", "disputed"].includes(
          entry.status
        ) || entry.paymentStatus === "late_payment_review"
    )
  );

  const tab =
    ORDER_STATUS_TABS.find((value) => value.key === params.get("status"))
      ?.key ?? "all";
  const type =
    types.find((value) => value.id === params.get("type"))?.id ?? "all";
  const search = params.get("q") ?? "";
  const oldest = params.get("sort") === "oldest";
  const listQuery = orderListQuery(Object.fromEntries(params)).toString();
  const listSuffix = listQuery ? `?${listQuery}` : "";
  const hasActiveFilters =
    tab !== "all" || type !== "all" || search.trim().length > 0 || oldest;

  function update(key: "status" | "type" | "q" | "sort", value: string) {
    const query = orderListQuery(Object.fromEntries(params));
    const isDefault =
      ((key === "status" || key === "type") && value === "all") ||
      (key === "sort" && value === "newest");
    if (value && !isDefault) query.set(key, value.slice(0, 200));
    else query.delete(key);
    const next = query.toString();
    window.history.replaceState(
      null,
      "",
      next ? `${pathname}?${next}` : pathname
    );
  }

  function clearAllFilters() {
    window.history.replaceState(null, "", pathname);
  }

  const presentedAll = entries.map((entry) => {
    const effectiveStatus = cancelledIds.has(entry.id)
      ? "cancelled"
      : entry.status;
    return {
      entry:
        effectiveStatus === entry.status
          ? entry
          : { ...entry, status: effectiveStatus },
      presentation: getOrderPresentation(
        {
          status: effectiveStatus,
          paymentStatus: entry.paymentStatus,
          paymentDeadline: entry.deadline,
          hasFinancialIssue: entry.hasFinancialIssue,
          refundStatus: entry.refundStatus,
          isService: entry.isService,
          completionMethod: entry.completionMethod,
        },
        now
      ),
    };
  });

  const term = search.trim().toLowerCase();
  const rows = presentedAll.filter(({ entry }) => {
    const matchesType =
      type === "all" ||
      (entry.items.length
        ? entry.items.some((item) => item.isService === (type === "services"))
        : Boolean(entry.isService) === (type === "services"));
    return (
      matchesType &&
      [
        entry.code,
        entry.name,
        ...entry.items.flatMap((item) => [item.title, item.variantLabel ?? ""]),
        ...(entry.checkout?.groups.map((group) => group.name) ?? []),
        ...(entry.checkout?.childCodes ?? []),
      ].some((value) => value.toLowerCase().includes(term))
    );
  });

  const counts = new Map<OrderTab, number>([["all", rows.length]]);
  for (const { presentation } of rows) {
    counts.set(presentation.tab, (counts.get(presentation.tab) ?? 0) + 1);
  }
  const visible = rows
    .filter(({ presentation }) => tab === "all" || presentation.tab === tab)
    .sort(
      (a, b) =>
        (Date.parse(a.entry.createdAt) - Date.parse(b.entry.createdAt)) *
        (oldest ? 1 : -1)
    );

  return (
    <div className="min-w-0 space-y-6">
      {/* Clean Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-[#14121A] sm:text-3xl">
          My Orders
        </h1>

        <Link
          href="/marketplace"
          className="inline-flex items-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 py-2 text-xs font-bold text-[#14121A] transition hover:border-[#4E2A84] hover:text-[#4E2A84] sm:text-sm"
        >
          <ShoppingBag className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
          <span>Browse Marketplace</span>
        </Link>
      </div>

      {/* Concept D: Left Sticky Filter Sidebar + Right Order Feed */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-7">
        {/* Mobile Status Pills (< lg) */}
        <div className="lg:hidden">
          <div
            role="group"
            aria-label="Order status"
            className="no-scrollbar flex max-w-full items-center gap-2 overflow-x-auto pb-1"
          >
            {ORDER_STATUS_TABS.map(({ key, label }) => {
              const active = tab === key;
              const count = counts.get(key) ?? 0;
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={active}
                  onClick={() => update("status", key)}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                    active
                      ? "bg-[#4E2A84] text-white"
                      : "border border-[#E2E0EB] bg-white text-[#14121A] hover:border-[#4E2A84]/50"
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`tabular-nums inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-[#F3F1F8] text-[#4A4656]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop Left Sticky Filter Sidebar (lg+) */}
        <aside
          aria-label="Filter orders"
          className="hidden rounded-2xl border border-[#E2E0EB] bg-white p-4 lg:sticky lg:top-20 lg:col-span-3 lg:block"
        >
          <div>
            <p className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-[#6B6779]">
              Status
            </p>
            <div
              role="group"
              aria-label="Order status"
              className="mt-2 space-y-1"
            >
              {ORDER_STATUS_TABS.map(({ key, label }) => {
                const active = tab === key;
                const count = counts.get(key) ?? 0;
                const StatusIcon = statusIcons[key];
                return (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={active}
                    onClick={() => update("status", key)}
                    className={`group flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${
                      active
                        ? "bg-[#4E2A84] font-bold text-white"
                        : "font-medium text-[#14121A] hover:bg-[#F4F0FA] hover:text-[#4E2A84]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <StatusIcon
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          active
                            ? "text-white"
                            : "text-[#6B6779] group-hover:text-[#4E2A84]"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    <span
                      className={`tabular-nums inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold leading-none ${
                        active
                          ? "bg-white/20 text-white"
                          : "bg-[#F3F1F8] text-[#4A4656]"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 border-t border-[#ECEAF3] pt-4">
            <p className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-[#6B6779]">
              Order Type
            </p>
            <div
              role="group"
              aria-label="Order type"
              className="mt-2 space-y-1"
            >
              {types.map(({ id, label, icon: TypeIcon }) => {
                const active = type === id;
                return (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={active}
                    onClick={() => update("type", id)}
                    className={`group flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                      active
                        ? "bg-[#F4F0FA] font-bold text-[#4E2A84]"
                        : "font-medium text-[#4A4656] hover:bg-[#F7F7F9] hover:text-[#14121A]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <TypeIcon
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          active
                            ? "text-[#4E2A84]"
                            : "text-[#6B6779] group-hover:text-[#14121A]"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </span>
                    {active ? (
                      <span
                        className="h-2 w-2 rounded-full bg-[#4E2A84]"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {hasActiveFilters ? (
            <div className="mt-4 border-t border-[#ECEAF3] pt-3">
              <button
                type="button"
                onClick={clearAllFilters}
                className="w-full cursor-pointer rounded-xl px-3 py-2 text-center text-xs font-bold text-[#6B6779] transition hover:bg-[#F7F7F9] hover:text-[#4E2A84]"
              >
                Reset all filters
              </button>
            </div>
          ) : null}
        </aside>

        {/* Right Main Order Feed */}
        <div className="min-w-0 space-y-4 lg:col-span-9">
          {/* Search & Sort Toolbar */}
          <section
            aria-label="Search and sort orders"
            className="space-y-3 rounded-2xl border border-[#E2E0EB] bg-white p-3.5"
          >
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#DCD9E6] bg-[#FBFBFD] px-3.5 transition-colors focus-within:border-[#4E2A84] focus-within:bg-white">
                <Search
                  className="size-4 shrink-0 text-[#6B6779]"
                  aria-hidden="true"
                />
                <span className="sr-only">Search orders</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => update("q", event.target.value)}
                  placeholder="Search by order code, item, or seller..."
                  className="min-h-10 min-w-0 flex-1 bg-transparent text-sm text-[#14121A] placeholder:text-[#858094] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => update("q", "")}
                    aria-label="Clear search"
                    className="cursor-pointer rounded-md p-1 text-[#6B6779] hover:bg-[#F3F1F8] hover:text-[#14121A]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </label>

              <label className="shrink-0">
                <span className="sr-only">Sort orders</span>
                <select
                  value={oldest ? "oldest" : "newest"}
                  onChange={(event) => update("sort", event.target.value)}
                  className="min-h-10 w-full cursor-pointer rounded-xl border border-[#DCD9E6] bg-white px-3.5 py-2 text-xs font-bold text-[#14121A] focus:border-[#4E2A84] focus:outline-none sm:w-auto sm:text-sm"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </label>
            </div>

            {/* Mobile Type Toggle (< lg) */}
            <div
              role="group"
              aria-label="Order type"
              className="inline-flex w-full items-center rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-1 lg:hidden"
            >
              {types.map(({ id, label }) => {
                const active = type === id;
                return (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={active}
                    onClick={() => update("type", id)}
                    className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                      active
                        ? "bg-white text-[#4E2A84] shadow-xs"
                        : "text-[#6B6779] hover:text-[#14121A]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </section>

          {notice ? (
            <p
              role="status"
              className="rounded-xl border border-[#B8E6E6] bg-[#EFFBFB] px-4 py-3 text-sm font-semibold text-[#008285]"
            >
              {notice}
            </p>
          ) : null}

          {/* Order Cards or Empty State */}
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#E2E0EB] bg-white px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E5DFF2] bg-[#F4F0FA] text-[#4E2A84]">
                <Package className="size-6" aria-hidden="true" />
              </span>
              <div>
                <p className="text-base font-bold text-[#14121A]">
                  {entries.length
                    ? "No orders match your filters"
                    : "No orders yet"}
                </p>
                <p className="mt-1 text-xs text-[#6B6779] sm:text-sm">
                  {entries.length
                    ? "Try clearing your search or switching status filters."
                    : "Items, food, and campus services you purchase will show up here."}
                </p>
              </div>
              {entries.length ? (
                <button
                  type="button"
                  className={orderButton}
                  onClick={clearAllFilters}
                >
                  Clear filters
                </button>
              ) : (
                <Link href="/marketplace" className={orderPrimary}>
                  <span>Browse Marketplace</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {visible.map(({ entry, presentation }) => {
                const reviewing =
                  entry.paymentStatus === "late_payment_review";
                const inProgress = presentation.tab === "in-progress";
                const details = `${pathname}/${entry.checkout ? "checkout/" : ""}${entry.id}${listSuffix}`;
                const itemCount = entry.items.reduce(
                  (count, item) => count + item.quantity,
                  0
                );
                const sellerCount = new Set(
                  entry.checkout?.groups.map((group) => group.id)
                ).size;
                const hasServiceItem =
                  Boolean(entry.isService) ||
                  entry.items.some((item) => item.isService);

                const showPaymentControls =
                  presentation.tab === "to-pay" || reviewing;
                const showContact = inProgress && Boolean(entry.recipientId);
                const showWriteReview =
                  Boolean(entry.canReview) && presentation.tab === "completed";
                const showEditReview =
                  !showWriteReview &&
                  Boolean(entry.hasEditableReview) &&
                  presentation.tab === "completed";
                const showRepurchase =
                  presentation.tab === "completed" && Boolean(entry.repurchase);
                const showDispute =
                  !reviewing &&
                  presentation.tab === "refund-dispute" &&
                  Boolean(entry.hasFinancialIssue);
                const hasFooterActions =
                  showPaymentControls ||
                  showContact ||
                  showWriteReview ||
                  showEditReview ||
                  showRepurchase ||
                  showDispute;

                return (
                  <article
                    key={entry.id}
                    className="overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white transition-colors hover:border-[#CFCBD9]"
                  >
                    {/* Soft Lavender Shop Header (matches Checkout Review Option A) */}
                    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5DFF2] bg-[#F4F0FA] px-4 py-3.5 sm:px-5">
                      <div className="flex min-w-0 items-center gap-3">
                        {!entry.checkout && entry.sellerLogoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={entry.sellerLogoUrl}
                            alt={entry.name}
                            className="h-9 w-9 shrink-0 rounded-full border border-white bg-white object-cover shadow-xs"
                          />
                        ) : (
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5DFF2] bg-white text-xs font-extrabold text-[#4E2A84]">
                            {entry.checkout ? (
                              <ShoppingBag
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              getInitials(entry.name)
                            )}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="break-words text-sm font-bold text-[#14121A]">
                              {entry.name}
                            </h2>
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                                hasServiceItem
                                  ? "bg-[#E8F6F6] text-[#008285]"
                                  : "border border-[#E5DFF2] bg-white text-[#4E2A84]"
                              }`}
                            >
                              {entry.checkout && itemCount > 1
                                ? "Multi-item"
                                : hasServiceItem
                                  ? "Service"
                                  : "Product"}
                            </span>
                          </div>
                          <p className="mt-0.5 break-words text-xs text-[#4A4656]">
                            <span className="font-mono font-bold text-[#4E2A84]">
                              #{entry.code}
                            </span>{" "}
                            &middot; {formatMytDateTime(entry.createdAt)}
                            {entry.checkout
                              ? ` · ${sellerCount} ${sellerCount === 1 ? "seller" : "sellers"} · ${itemCount} ${itemCount === 1 ? "item" : "items"}`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {entry.refundStatus === "succeeded" &&
                        presentation.status !== "refunded" ? (
                          <span className="inline-flex items-center rounded-full border border-[#E2E0EB] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#4A4656]">
                            Partial refund
                          </span>
                        ) : null}
                        <OrderBadge badge={presentation.badge} />
                        <Link
                          href={details}
                          aria-label={`View details for ${entry.code}`}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#4E2A84] transition hover:underline"
                        >
                          <span>Details</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </header>

                    {/* White Item Body */}
                    <div className="divide-y divide-[#ECEAF3] px-4 sm:px-5">
                      {entry.checkout ? (
                        entry.checkout.groups.map((group) => (
                          <div key={group.id} className="py-2">
                            <h3 className="pt-1 text-xs font-bold text-[#4A4656]">
                              {group.name}
                            </h3>
                            <OrderItems items={group.items} compact />
                          </div>
                        ))
                      ) : (
                        <OrderItems items={entry.items} compact />
                      )}
                    </div>

                    {/* Clean Footer (Total + Real Actions Only) */}
                    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEAF3] bg-[#FAF9FD] px-4 py-3 sm:px-5">
                      <div className="text-xs text-[#6B6779]">
                        {entry.checkout ? (
                          <p className="mb-0.5">
                            Subtotal {formatSenToRm(entry.checkout.subtotal)}
                            {entry.checkout.discount && entry.checkout.discount > 0 ? (
                              <>
                                {" "}&middot;{" "}
                                <span className="font-semibold text-[#008386]">
                                  Coupon - {formatSenToRm(entry.checkout.discount)}
                                </span>
                              </>
                            ) : null}{" "}
                            &middot; FPX fee{" "}
                            {formatSenToRm(entry.checkout.fee)}
                          </p>
                        ) : entry.discount && entry.discount > 0 ? (
                          <p className="mb-0.5">
                            Subtotal {formatSenToRm(entry.subtotal ?? entry.amount + entry.discount)}{" "}
                            &middot;{" "}
                            <span className="font-semibold text-[#008386]">
                              Coupon - {formatSenToRm(entry.discount)}
                            </span>
                          </p>
                        ) : null}
                        <p className="flex items-baseline gap-2">
                          <span className="font-semibold">
                            {entry.checkout
                              ? "Checkout total"
                              : "Order amount"}
                          </span>
                          <strong className="tabular-price text-base font-extrabold text-[#4E2A84]">
                            {formatSenToRm(entry.amount)}
                          </strong>
                        </p>
                      </div>

                      {hasFooterActions ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {showPaymentControls ? (
                            <PaymentControls
                              checkoutId={
                                entry.checkout ? entry.id : undefined
                              }
                              orderId={entry.checkout ? undefined : entry.id}
                              orderCode={entry.code}
                              deadline={entry.deadline}
                              now={now}
                              underReview={reviewing}
                              canPay={!reviewing}
                              canCancel={isUnpaidOrderCancellable(
                                {
                                  status: entry.status,
                                  paymentStatus: entry.paymentStatus,
                                  paymentDeadline: entry.deadline,
                                  hasFinancialIssue: entry.hasFinancialIssue,
                                  refundStatus: entry.refundStatus,
                                },
                                now
                              )}
                              isSharedCheckout={Boolean(
                                entry.checkout &&
                                  entry.checkout.groups.length > 1
                              )}
                              onCancelled={(msg) => {
                                setCancelledIds((prev) => {
                                  const next = new Set(prev);
                                  next.add(entry.id);
                                  return next;
                                });
                                setNotice(msg);
                              }}
                            />
                          ) : null}
                          {showContact && entry.recipientId ? (
                            <OrderContact
                              orderId={entry.id}
                              recipientId={entry.recipientId}
                            />
                          ) : null}
                          {showWriteReview ? (
                            <Link
                              href={`${details}${listSuffix ? "&" : "?"}review=1#reviews`}
                              className={orderButton}
                            >
                              Write Review
                            </Link>
                          ) : showEditReview ? (
                            <Link
                              href={`${details}#reviews`}
                              className={orderButton}
                            >
                              Edit Review
                            </Link>
                          ) : null}
                          {showRepurchase && entry.repurchase ? (
                            entry.repurchase.href ? (
                              <Link
                                href={entry.repurchase.href}
                                className={orderPrimary}
                              >
                                {entry.repurchase.buttonLabel}
                              </Link>
                            ) : (
                              <span
                                aria-disabled="true"
                                title={entry.repurchase.reason}
                                className="inline-flex min-h-10 cursor-not-allowed items-center justify-center rounded-xl border border-[#E2E0EB] bg-[#F3F1F8] px-3.5 py-2 text-xs font-bold text-[#858094] sm:text-sm"
                              >
                                {entry.repurchase.buttonLabel}
                              </span>
                            )
                          ) : null}
                          {showDispute ? (
                            <Link
                              href={`${details}#dispute`}
                              className={orderButton}
                            >
                              View Dispute
                            </Link>
                          ) : null}
                        </div>
                      ) : null}
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
