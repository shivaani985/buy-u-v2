"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  KeyRound,
  MessageCircle,
  MoreHorizontal,
  Package,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { startConversationAction } from "@/app/messages/actions";
import { SellerCompleteOrder } from "@/components/orders/SellerCompleteOrder";
import {
  useOrderClock,
  useOrderRefresh,
} from "@/components/orders/useOrderClock";
import { ListingImage } from "@/components/shared/ListingImage";
import { formatMytDateTime } from "@/lib/financials/policy";
import {
  formatCollectionNotStartedMessage,
  getOrderPresentation,
  getPreorderCollectionStart,
  isBeforePreorderCollectionStart,
  type OrderTab,
  type OrderTypeFilter,
} from "@/lib/orders/lifecycle";
import type { SellerOrderView } from "@/lib/orders/seller-data";
import { paginateItems } from "@/lib/seller/listings-filter";

interface SellerOrdersClientProps {
  orders: SellerOrderView[];
  serverNow: number;
  mode: "unified" | "legacy" | "unavailable";
}

const SELLER_STATUS_TABS: Array<{ key: OrderTab; label: string }> = [
  { key: "all", label: "All" },
  { key: "to-pay", label: "Awaiting Payment" },
  { key: "in-progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
  { key: "refund-dispute", label: "Refund & Dispute" },
  { key: "cancelled", label: "Cancelled" },
];

const TYPE_OPTIONS: Array<{ value: OrderTypeFilter; label: string }> = [
  { value: "all", label: "All Types" },
  { value: "products", label: "Products" },
  { value: "services", label: "Services" },
];

const SORT_OPTIONS: Array<{ value: "newest" | "oldest"; label: string }> = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
];

const VALID_TABS = new Set<string>(SELLER_STATUS_TABS.map((t) => t.key));

function formatRm(sen: number): string {
  return (Math.max(0, sen) / 100).toFixed(2);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "UM";
}

function getOrderTypeDisplay(order: SellerOrderView): {
  label: "Food" | "Service" | "Product";
  sublabel?: string;
  pillClass: string;
} {
  if (order.isServiceOrder || order.items.some((i) => i.isService)) {
    return {
      label: "Service",
      pillClass: "bg-[#E4F0FC] text-[#14538A]",
    };
  }
  const foodItem = order.items.find((i) => i.isFood);
  if (foodItem) {
    const mode =
      foodItem.availabilityMode === "pre_order"
        ? "Pre-order Food"
        : foodItem.availabilityMode === "packaged" || foodItem.availabilityMode === "ready"
          ? "Packaged Food"
          : undefined;
    return {
      label: "Food",
      sublabel: mode,
      pillClass: "bg-[#DDF5F2] text-[#006B6E]",
    };
  }
  return {
    label: "Product",
    pillClass: "bg-[#EDE5F6] text-[#4E2A84]",
  };
}

function getSoftStatusPillClass(
  tab: Exclude<OrderTab, "all">,
  label: string
): string {
  const lower = label.toLowerCase();
  if (lower.includes("refunded")) return "bg-[#F0EEF3] text-[#4A4656]";
  if (lower.includes("refund") || lower.includes("dispute")) {
    return "bg-[#FEF3E6] text-[#B54708]";
  }
  if (lower.includes("payment under review")) {
    return "bg-[#FEF3E6] text-[#B54708]";
  }
  if (tab === "completed") return "bg-[#ECFDF3] text-[#027A48]";
  if (tab === "in-progress") return "bg-[#E4F0FC] text-[#14538A]";
  if (tab === "to-pay") return "bg-[#FEF3E6] text-[#B54708]";
  if (tab === "cancelled") return "bg-[#FEF2F2] text-[#B42318]";
  return "bg-[#F0EEF3] text-[#4A4656]";
}

function CompactSelect<T extends string>({
  prefix,
  value,
  options,
  onChange,
}: {
  prefix?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [open]);

  const activeLabel =
    options.find((o) => o.value === value)?.label ?? options[0]?.label ?? "";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((p) => !p)}
        className="bu-press inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 text-[13px] text-[#14121A] transition-colors hover:border-[#4E2A84]/40 hover:bg-white"
      >
        <span className="whitespace-nowrap">
          {prefix ? <span className="text-[#6B6779]">{prefix}: </span> : null}
          <span className="font-semibold">{activeLabel}</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#6B6779] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul
          role="listbox"
          className="anim-popover-in absolute right-0 z-30 mt-1.5 min-w-[170px] origin-top-right rounded-xl border border-[#E2E0EB] bg-white p-1 shadow-[0_10px_28px_rgba(20,18,26,0.12)]"
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                    selected
                      ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                      : "font-medium text-[#14121A] hover:bg-[#F5F3FA]"
                  }`}
                >
                  <span>{opt.label}</span>
                  {selected ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function OrderRowActions({
  order,
  detailHref,
  tab,
  mode,
  now,
  onOpenPin,
  onContactError,
}: {
  order: SellerOrderView;
  detailHref: string;
  tab: Exclude<OrderTab, "all">;
  mode: "unified" | "legacy" | "unavailable";
  now: number;
  onOpenPin: (order: SellerOrderView) => void;
  onContactError: (msg: string) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [contactBusy, setContactBusy] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(
    null
  );
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onClickOutside(e: MouseEvent) {
      const t = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(t) &&
        menuRef.current &&
        !menuRef.current.contains(t)
      ) {
        setOpen(false);
      }
    }
    function onScrollOrResize() {
      setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open]);

  function handleToggle() {
    if (open) {
      setOpen(false);
      return;
    }
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const menuW = 216;
      const estMenuH = 190;
      const openAbove =
        window.innerHeight - rect.bottom < estMenuH && rect.top > estMenuH;
      const top = openAbove
        ? Math.max(8, rect.top - estMenuH)
        : rect.bottom + 6;
      const left = Math.max(
        8,
        Math.min(window.innerWidth - menuW - 8, rect.right - menuW)
      );
      setMenuPos({ top, left });
    }
    setOpen(true);
  }

  const canContact =
    tab === "in-progress" && order.paymentVerified && Boolean(order.buyerId);
  const canComplete =
    tab === "in-progress" &&
    order.paymentVerified &&
    order.status === "paid" &&
    !order.hasActiveDispute &&
    mode !== "unavailable";
  const collectionStart = getPreorderCollectionStart(order.items);
  const beforeCollection = isBeforePreorderCollectionStart(collectionStart, now);
  const canViewDispute =
    tab === "refund-dispute" &&
    order.hasActiveDispute &&
    order.paymentStatus !== "late_payment_review";

  async function handleContactBuyer() {
    if (contactBusy) return;
    setContactBusy(true);
    try {
      const res = await startConversationAction({
        sellerId: order.buyerId,
        orderId: order.id,
      });
      if (res.ok && res.href) {
        setOpen(false);
        router.push(res.href);
      } else {
        onContactError(res.error ?? "Could not open this conversation.");
      }
    } catch {
      onContactError("Could not open this conversation.");
    } finally {
      setContactBusy(false);
    }
  }

  return (
    <div className="relative inline-block text-left">
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for order ${order.orderCode}`}
        className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#5B5668] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A]"
      >
        <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>

      {open && menuPos ? (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: menuPos.top, left: menuPos.left }}
          className="anim-popover-in fixed z-50 w-54 origin-top-right rounded-2xl border border-[#E2E0EB] bg-white p-1.5 shadow-[0_12px_32px_rgba(20,18,26,0.16)]"
        >
          <Link
            href={detailHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
          >
            <ExternalLink
              className="h-4 w-4 text-[#6B6779]"
              aria-hidden="true"
            />
            <span>View Details</span>
          </Link>

          {canComplete ? (
            <button
              type="button"
              role="menuitem"
              disabled={beforeCollection}
              title={
                beforeCollection
                  ? formatCollectionNotStartedMessage(collectionStart)
                  : undefined
              }
              onClick={() => {
                if (beforeCollection) return;
                setOpen(false);
                onOpenPin(order);
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-[#4E2A84] hover:bg-[#EDE5F6]/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>
                {mode === "legacy" ? "Verify PIN" : "Complete Order"}
              </span>
            </button>
          ) : null}

          {canContact ? (
            <button
              type="button"
              role="menuitem"
              disabled={contactBusy}
              onClick={handleContactBuyer}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84] disabled:opacity-60"
            >
              <MessageCircle
                className="h-4 w-4 text-[#6B6779]"
                aria-hidden="true"
              />
              <span>{contactBusy ? "Opening chat…" : "Contact Buyer"}</span>
            </button>
          ) : null}

          {canViewDispute ? (
            <Link
              href={`${detailHref}#dispute`}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#B54708] hover:bg-[#FEF3E6]"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>View Dispute</span>
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SellerOrdersClient({
  orders,
  mode,
  serverNow,
}: SellerOrdersClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const now = useOrderClock(serverNow);

  const hasLiveOrders = orders.some(
    (o) =>
      ["paid", "handed_over", "pending_payment", "disputed"].includes(
        o.status
      ) || o.paymentStatus === "late_payment_review"
  );
  useOrderRefresh(hasLiveOrders);

  const rawStatus = searchParams.get("status") ?? "all";
  const statusTab: OrderTab = VALID_TABS.has(rawStatus)
    ? (rawStatus as OrderTab)
    : "all";
  const rawType = searchParams.get("type") ?? "all";
  const typeFilter: OrderTypeFilter =
    rawType === "products" || rawType === "services" ? rawType : "all";
  const query = (searchParams.get("q") ?? "").slice(0, 200);
  const sort: "newest" | "oldest" =
    searchParams.get("sort") === "oldest" ? "oldest" : "newest";
  const rawPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  const [pinOrder, setPinOrder] = useState<SellerOrderView | null>(null);
  const [feedback, setFeedback] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  function updateQuery(patch: {
    status?: OrderTab;
    type?: OrderTypeFilter;
    q?: string;
    sort?: "newest" | "oldest";
    page?: number;
  }) {
    const next = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string | undefined, def: string) => {
      if (v === undefined) return;
      if (!v || v === def) next.delete(k);
      else next.set(k, v.slice(0, 200));
    };
    setOrDel("status", patch.status, "all");
    setOrDel("type", patch.type, "all");
    setOrDel("q", patch.q, "");
    setOrDel("sort", patch.sort, "newest");
    if (patch.page !== undefined) {
      if (patch.page <= 1) next.delete("page");
      else next.set("page", String(patch.page));
    }
    const qs = next.toString();
    router.replace(qs ? `/seller/orders?${qs}` : "/seller/orders", {
      scroll: false,
    });
  }

  function clearFilters() {
    router.replace("/seller/orders", { scroll: false });
  }

  const enriched = useMemo(
    () =>
      orders.map((order) => {
        const presentation = getOrderPresentation(
          {
            status: order.status,
            paymentStatus: order.paymentStatus,
            paymentDeadline: order.paymentDeadline,
            hasFinancialIssue: order.hasActiveDispute,
            refundStatus: order.refund?.status ?? null,
            isService: order.isServiceOrder,
            completionMethod: order.completionMethod ?? null,
          },
          now
        );
        return { order, presentation };
      }),
    [orders, now]
  );

  // Filter by search + type first so tab counts stay accurate under search & type filters
  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter(({ order }) => {
      if (typeFilter === "products") {
        const hasProduct =
          order.items.length > 0
            ? order.items.some((i) => !i.isService)
            : !order.isServiceOrder;
        if (!hasProduct) return false;
      } else if (typeFilter === "services") {
        const hasService =
          order.items.length > 0
            ? order.items.some((i) => i.isService)
            : order.isServiceOrder;
        if (!hasService) return false;
      }

      if (q) {
        const haystack = [
          order.orderCode,
          order.buyerName,
          ...order.items.flatMap((i) => [i.title, i.variantLabel ?? ""]),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [enriched, query, typeFilter]);

  const tabCounts = useMemo(() => {
    const counts: Record<OrderTab, number> = {
      all: baseFiltered.length,
      "to-pay": 0,
      "in-progress": 0,
      completed: 0,
      "refund-dispute": 0,
      cancelled: 0,
    };
    for (const row of baseFiltered) {
      counts[row.presentation.tab] += 1;
    }
    return counts;
  }, [baseFiltered]);

  const sortedVisible = useMemo(() => {
    const byTab =
      statusTab === "all"
        ? baseFiltered
        : baseFiltered.filter((row) => row.presentation.tab === statusTab);

    return [...byTab].sort((a, b) => {
      const diff = Date.parse(a.order.createdAt) - Date.parse(b.order.createdAt);
      return sort === "oldest" ? diff : -diff;
    });
  }, [baseFiltered, statusTab, sort]);

  const paginated = useMemo(
    () => paginateItems(sortedVisible, requestedPage, 10),
    [sortedVisible, requestedPage]
  );

  const currentQueryString = searchParams.toString();
  const hasActiveFilters =
    statusTab !== "all" ||
    typeFilter !== "all" ||
    query.trim() !== "" ||
    sort !== "newest";

  const pageNumbers = useMemo(() => {
    const arr: number[] = [];
    for (let i = 1; i <= paginated.totalPages; i += 1) arr.push(i);
    return arr;
  }, [paginated.totalPages]);

  return (
    <div className="space-y-4">
      {feedback ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#027A48]/25 bg-[#ECFDF3] px-4 py-3 text-sm font-medium text-[#027A48]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback("")}
            aria-label="Dismiss notification"
            className="cursor-pointer rounded-lg p-1 hover:bg-white/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#B42318]/25 bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B42318]"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg("")}
            aria-label="Dismiss error"
            className="cursor-pointer rounded-lg p-1 hover:bg-white/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* 1. Six Status Tabs (No duplicate summary KPI cards) */}
      <div
        role="tablist"
        aria-label="Filter orders by status"
        className="no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5"
      >
        {SELLER_STATUS_TABS.map((tab) => {
          const active = statusTab === tab.key;
          const count = tabCounts[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => updateQuery({ status: tab.key, page: 1 })}
              className={`bu-press inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold transition-colors duration-150 ${
                active
                  ? "bg-[#4E2A84] text-white shadow-[0_4px_12px_rgba(78,42,132,0.2)]"
                  : "border border-[#ECEAF2] bg-white text-[#14121A] shadow-[0_2px_6px_rgba(20,18,26,0.03)] hover:border-[#4E2A84]/35 hover:text-[#4E2A84]"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`tabular-price inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-[#F0EEF3] text-[#4A4656]"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. Full-Width White Order Table Card */}
      <div className="rounded-[20px] border border-[#ECEAF2] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
        {/* Search, Type & Sort Toolbar */}
        <div className="flex flex-col gap-3 border-b border-[#F0EEF3] p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-[440px]">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#7A7589]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => updateQuery({ q: e.target.value, page: 1 })}
              placeholder="Search by order code, item, or customer..."
              aria-label="Search orders"
              className="h-10 w-full rounded-xl border border-transparent bg-[#F5F4F8] pr-9 pl-10 text-[13.5px] text-[#14121A] placeholder:text-[#7A7589] transition-colors focus:border-[#4E2A84]/45 focus:bg-white"
            />
            {query ? (
              <button
                type="button"
                onClick={() => updateQuery({ q: "", page: 1 })}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[#7A7589] hover:bg-[#E6E3EE] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CompactSelect
              value={typeFilter}
              options={TYPE_OPTIONS}
              onChange={(next) => updateQuery({ type: next, page: 1 })}
            />
            <CompactSelect
              prefix="Sort by"
              value={sort}
              options={SORT_OPTIONS}
              onChange={(next) => updateQuery({ sort: next, page: 1 })}
            />
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-[#4E2A84] hover:bg-[#F5F3FA]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Empty State vs. Table + Mobile Cards */}
        {paginated.totalCount === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F0FA] text-[#4E2A84]">
              <Package className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-3.5 text-[16px] font-semibold text-[#14121A]">
              {orders.length === 0
                ? "No orders yet"
                : "No orders match your filters"}
            </h2>
            <p className="mt-1 max-w-sm text-[13.5px] text-[#6B6779]">
              {orders.length === 0
                ? "Orders from UMS students and staff will appear here."
                : "Try clearing your search or switching status tabs."}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="bu-press mt-4 inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] hover:border-[#4E2A84]/40 hover:text-[#4E2A84]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Desktop 7-Column Table (No Updated column per Decision 1) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#F0EEF3] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#7A7589]">
                    <th className="py-3 pr-3 pl-5">Order</th>
                    <th className="px-3 py-3">Customer</th>
                    <th className="px-3 py-3">Items</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Amount (RM)</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="py-3 pr-5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEF3] text-[13.5px]">
                  {paginated.items.map(({ order, presentation }) => {
                    const detailHref = currentQueryString
                      ? `/seller/orders/${order.id}?${currentQueryString}`
                      : `/seller/orders/${order.id}`;
                    const firstItem = order.items[0];
                    const extraItems = Math.max(0, order.items.length - 1);
                    const typeInfo = getOrderTypeDisplay(order);
                    const hasPartialRefund =
                      order.refund?.status === "succeeded" &&
                      presentation.status !== "refunded";

                    return (
                      <tr
                        key={order.id}
                        className="transition-colors duration-100 hover:bg-[#FAF9FC]"
                      >
                        {/* 1. ORDER */}
                        <td className="py-3 pr-3 pl-5 whitespace-nowrap">
                          <Link
                            href={detailHref}
                            aria-label={`View details for ${order.orderCode}`}
                            className="font-mono text-[13px] font-semibold text-[#4E2A84] hover:underline"
                          >
                            #{order.orderCode}
                          </Link>
                          <p className="mt-0.5 text-[11.5px] text-[#7A7589]">
                            {formatMytDateTime(order.createdAt)}
                          </p>
                        </td>

                        {/* 2. CUSTOMER */}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EDE5F6] text-[11px] font-bold text-[#4E2A84]">
                              {getInitials(order.buyerName)}
                            </span>
                            <span className="max-w-[140px] truncate font-medium text-[#14121A]">
                              {order.buyerName}
                            </span>
                          </div>
                        </td>

                        {/* 3. ITEMS */}
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F4F8]">
                              <ListingImage
                                src={firstItem?.imageUrl ?? null}
                                alt={firstItem?.title ?? "Order item"}
                                fallback={
                                  <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                                    <Package
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                  </div>
                                }
                              />
                            </div>
                            <div className="min-w-0">
                              <Link
                                href={detailHref}
                                className="block max-w-[230px] truncate font-semibold text-[#14121A] hover:text-[#4E2A84]"
                              >
                                {firstItem?.title ?? "Campus Order"}
                              </Link>
                              <p className="truncate text-[12px] text-[#6B6779]">
                                {firstItem
                                  ? `${firstItem.quantity} × RM ${formatRm(firstItem.unitSen)}`
                                  : null}
                                {firstItem?.variantLabel
                                  ? ` · ${firstItem.variantLabel}`
                                  : null}
                                {extraItems > 0
                                  ? ` · +${extraItems} more ${extraItems === 1 ? "item" : "items"}`
                                  : null}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* 4. TYPE */}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${typeInfo.pillClass}`}
                          >
                            {typeInfo.label}
                          </span>
                          {typeInfo.sublabel ? (
                            <p className="mt-0.5 text-[11px] text-[#6B6779]">
                              {typeInfo.sublabel}
                            </p>
                          ) : null}
                        </td>

                        {/* 5. AMOUNT (RM) */}
                        <td className="tabular-price px-3 py-3 font-semibold whitespace-nowrap text-[#14121A]">
                          {formatRm(order.subtotalSen)}
                        </td>

                        {/* 6. STATUS */}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${getSoftStatusPillClass(
                              presentation.tab,
                              presentation.badge.label
                            )}`}
                          >
                            {presentation.badge.label}
                          </span>
                          {hasPartialRefund ? (
                            <p className="mt-1 text-[11px] font-medium text-[#B54708]">
                              Partial refund recorded
                            </p>
                          ) : null}
                        </td>

                        {/* 7. ACTIONS */}
                        <td className="py-3 pr-5 pl-3 text-right">
                          <OrderRowActions
                            order={order}
                            detailHref={detailHref}
                            tab={presentation.tab}
                            mode={mode}
                            now={now}
                            onOpenPin={setPinOrder}
                            onContactError={setErrorMsg}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Compact Card List */}
            <div className="divide-y divide-[#F0EEF3] md:hidden">
              {paginated.items.map(({ order, presentation }) => {
                const detailHref = currentQueryString
                  ? `/seller/orders/${order.id}?${currentQueryString}`
                  : `/seller/orders/${order.id}`;
                const firstItem = order.items[0];
                const extraItems = Math.max(0, order.items.length - 1);
                const typeInfo = getOrderTypeDisplay(order);
                const hasPartialRefund =
                  order.refund?.status === "succeeded" &&
                  presentation.status !== "refunded";

                return (
                  <div key={order.id} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={detailHref}
                          className="font-mono text-[13px] font-semibold text-[#4E2A84] hover:underline"
                        >
                          #{order.orderCode}
                        </Link>
                        <p className="text-[11.5px] text-[#7A7589]">
                          {order.buyerName} · {formatMytDateTime(order.createdAt)}
                        </p>
                      </div>
                      <OrderRowActions
                        order={order}
                        detailHref={detailHref}
                        tab={presentation.tab}
                        mode={mode}
                        now={now}
                        onOpenPin={setPinOrder}
                        onContactError={setErrorMsg}
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F4F8]">
                        <ListingImage
                          src={firstItem?.imageUrl ?? null}
                          alt={firstItem?.title ?? "Order item"}
                          fallback={
                            <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                              <Package className="h-4 w-4" aria-hidden="true" />
                            </div>
                          }
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={detailHref}
                          className="block truncate text-[13.5px] font-semibold text-[#14121A]"
                        >
                          {firstItem?.title ?? "Campus Order"}
                        </Link>
                        <p className="truncate text-[12px] text-[#6B6779]">
                          {firstItem
                            ? `${firstItem.quantity} × RM ${formatRm(firstItem.unitSen)}`
                            : null}
                          {extraItems > 0 ? ` · +${extraItems} more` : null}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${typeInfo.pillClass}`}
                        >
                          {typeInfo.sublabel ?? typeInfo.label}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getSoftStatusPillClass(
                            presentation.tab,
                            presentation.badge.label
                          )}`}
                        >
                          {presentation.badge.label}
                        </span>
                        {hasPartialRefund ? (
                          <span className="text-[11px] font-medium text-[#B54708]">
                            Partial refund
                          </span>
                        ) : null}
                      </div>
                      <span className="tabular-price text-[14px] font-bold text-[#14121A]">
                        RM {formatRm(order.subtotalSen)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EEF3] px-5 py-3.5 text-[13px] text-[#6B6779]">
              <p className="tabular-price">
                Showing {paginated.startIndex}–{paginated.endIndex} of{" "}
                {paginated.totalCount}{" "}
                {paginated.totalCount === 1 ? "order" : "orders"}
              </p>

              <nav
                aria-label="Orders pagination"
                className="flex items-center gap-1"
              >
                <button
                  type="button"
                  disabled={paginated.page <= 1}
                  onClick={() =>
                    updateQuery({ page: Math.max(1, paginated.page - 1) })
                  }
                  aria-label="Previous page"
                  className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#4A4656] transition-colors hover:bg-[#F5F3FA] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>

                {pageNumbers.map((num) => (
                  <button
                    key={num}
                    type="button"
                    aria-current={num === paginated.page ? "page" : undefined}
                    onClick={() => updateQuery({ page: num })}
                    className={`bu-press tabular-price flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg px-2 text-[13px] font-semibold transition-colors ${
                      num === paginated.page
                        ? "bg-[#4E2A84] text-white shadow-xs"
                        : "text-[#4A4656] hover:bg-[#F5F3FA]"
                    }`}
                  >
                    {num}
                  </button>
                ))}

                <button
                  type="button"
                  disabled={paginated.page >= paginated.totalPages}
                  onClick={() =>
                    updateQuery({
                      page: Math.min(paginated.totalPages, paginated.page + 1),
                    })
                  }
                  aria-label="Next page"
                  className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#4A4656] transition-colors hover:bg-[#F5F3FA] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </nav>
            </div>
          </>
        )}
      </div>

      {/* Reused Completion PIN Modal triggered from 3-dot Action Menu */}
      {pinOrder ? (
        <SellerCompleteOrder
          key={pinOrder.id}
          id={pinOrder.id}
          code={pinOrder.orderCode}
          mode={mode}
          lockedUntil={pinOrder.pinLockedUntil}
          failedAttempts={pinOrder.pinFailedAttempts}
          now={now}
          eligible={true}
          collectionStart={getPreorderCollectionStart(pinOrder.items)}
          defaultOpen={true}
          hideTrigger={true}
          onClose={() => setPinOrder(null)}
          onSuccess={(msg) => {
            setPinOrder(null);
            setFeedback(msg);
          }}
        />
      ) : null}
    </div>
  );
}
