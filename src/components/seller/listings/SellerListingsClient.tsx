"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  LayoutGrid,
  MoreHorizontal,
  Package,
  PackageX,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Store,
  Tag,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import {
  closeFoodPreorderAction,
  deleteListingAction,
} from "@/app/seller/actions";
import { ListingImage } from "@/components/shared/ListingImage";
import { formatFoodDate } from "@/lib/food";
import { formatRelativeTime } from "@/lib/format";
import type { SellerListingSummary } from "@/lib/seller/data";
import {
  filterAndSortSellerListings,
  formatListingPriceRange,
  getEffectiveListingStatus,
  getListingTypeSecondaryLabel,
  paginateItems,
  type ListingSortKey,
  type ListingStatusFilter,
  type ListingTypeTab,
} from "@/lib/seller/listings-filter";

interface SellerListingsClientProps {
  listings: SellerListingSummary[];
  counts: {
    total: number;
    published: number;
    draft: number;
    soldOut: number;
  };
  initialStatusFilter?: ListingStatusFilter;
  initialTypeTab?: ListingTypeTab;
  loadError?: string;
}

const TYPE_TABS: Array<{
  key: ListingTypeTab;
  label: string;
  icon: typeof LayoutGrid;
}> = [
  { key: "all", label: "All Listings", icon: LayoutGrid },
  { key: "business", label: "Student Business", icon: Store },
  { key: "preloved", label: "Pre-loved", icon: Tag },
  { key: "food", label: "Food", icon: Utensils },
  { key: "service", label: "Services", icon: Briefcase },
];

const STATUS_OPTIONS: Array<{ value: ListingStatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "published", label: "Published" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
  { value: "available", label: "Available" },
  { value: "out_of_stock", label: "Out of Stock" },
  { value: "preorder_open", label: "Pre-order Open" },
  { value: "preorder_closed", label: "Pre-order Closed" },
];

const SORT_OPTIONS: Array<{ value: ListingSortKey; label: string }> = [
  { value: "updated_desc", label: "Recently Updated" },
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "stock_asc", label: "Stock: Low to High" },
  { value: "stock_desc", label: "Stock: High to Low" },
];

function getStatusBadgeClass(
  tone: "success" | "warning" | "danger" | "info" | "neutral"
): string {
  switch (tone) {
    case "success":
      return "bg-[#ECFDF3] text-[#027A48]";
    case "danger":
      return "bg-[#FEF2F2] text-[#B42318]";
    case "warning":
      return "bg-[#FEF3E6] text-[#B54708]";
    case "info":
      return "bg-[#E4F0FC] text-[#14538A]";
    default:
      return "bg-[#F0EEF3] text-[#4A4656]";
  }
}

function formatMytExact(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function FilterDropdown<T extends string>({
  prefix,
  value,
  options,
  onChange,
}: {
  prefix: string;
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
          <span className="text-[#6B6779]">{prefix}: </span>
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
          aria-label={prefix}
          className="anim-popover-in absolute right-0 z-30 mt-1.5 max-h-64 min-w-[190px] origin-top-right overflow-y-auto rounded-xl border border-[#E2E0EB] bg-white p-1 shadow-[0_10px_28px_rgba(20,18,26,0.12)]"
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
                  <span className="truncate">{opt.label}</span>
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

function RowActionsMenu({
  item,
  onRequestDelete,
  onRequestClosePreorder,
}: {
  item: SellerListingSummary;
  onRequestDelete: (item: SellerListingSummary) => void;
  onRequestClosePreorder: (item: SellerListingSummary) => void;
}) {
  const [open, setOpen] = useState(false);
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
      const menuW = 208;
      const estMenuH = 220;
      const openAbove = window.innerHeight - rect.bottom < estMenuH && rect.top > estMenuH;
      const top = openAbove ? Math.max(8, rect.top - estMenuH) : rect.bottom + 6;
      const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.right - menuW));
      setMenuPos({ top, left });
    }
    setOpen(true);
  }

  const isDraft = (item.status ?? "").toLowerCase() === "draft";
  const isPublished = (item.status ?? "").toLowerCase() === "published";
  const isService = item.kind === "service";

  return (
    <div className="relative inline-block text-left">
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${item.title}`}
        className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#5B5668] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A]"
      >
        <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>

      {open && menuPos ? (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: menuPos.top, left: menuPos.left }}
          className="anim-popover-in fixed z-50 w-52 origin-top-right rounded-2xl border border-[#E2E0EB] bg-white p-1.5 shadow-[0_12px_32px_rgba(20,18,26,0.16)]"
        >
          <Link
            href={`/sell/${encodeURIComponent(item.id)}`}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
          >
            <Pencil className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
            <span>{isDraft ? "Continue Editing" : "Edit Listing"}</span>
          </Link>

          {isPublished ? (
            <Link
              href={`/listings/${encodeURIComponent(item.id)}`}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            >
              <ExternalLink
                className="h-4 w-4 text-[#6B6779]"
                aria-hidden="true"
              />
              <span>View Listing</span>
            </Link>
          ) : null}

          {!isService && !isDraft ? (
            <Link
              href={`/sell/${encodeURIComponent(item.id)}#inventory-section`}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            >
              <SlidersHorizontal
                className="h-4 w-4 text-[#6B6779]"
                aria-hidden="true"
              />
              <span>Manage Stock</span>
            </Link>
          ) : null}

          {isPublished ? (
            <Link
              href="/seller/analytics"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            >
              <BarChart3
                className="h-4 w-4 text-[#6B6779]"
                aria-hidden="true"
              />
              <span>View Performance</span>
            </Link>
          ) : null}

          {item.canCloseFood ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onRequestClosePreorder(item);
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[#B54708] hover:bg-[#FEF3E6]"
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>Close Pre-order</span>
            </button>
          ) : null}

          <div className="my-1 border-t border-[#F0EEF3]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRequestDelete(item);
            }}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[#B42318] hover:bg-[#FEF2F2]"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>{isDraft ? "Delete Draft" : "Delete Listing"}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SellerListingsClient({
  listings,
  counts,
  initialStatusFilter = "all",
  initialTypeTab = "all",
  loadError,
}: SellerListingsClientProps) {
  const router = useRouter();
  const [typeTab, setTypeTab] = useState<ListingTypeTab>(initialTypeTab);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<ListingStatusFilter>(initialStatusFilter);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sort, setSort] = useState<ListingSortKey>("updated_desc");
  const [page, setPage] = useState(1);

  const [deleteTarget, setDeleteTarget] =
    useState<SellerListingSummary | null>(null);
  const [closePreorderTarget, setClosePreorderTarget] =
    useState<SellerListingSummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isMutating, startTransition] = useTransition();

  // Build specific Category dropdown options from the seller's actual listings
  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of listings) {
      if (item.categoryId && item.categoryName) {
        map.set(item.categoryId, item.categoryName);
      }
    }
    const entries = Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [{ value: "", label: "All" }, ...entries];
  }, [listings]);

  const filteredListings = useMemo(
    () =>
      filterAndSortSellerListings(listings, {
        typeTab,
        query,
        statusFilter,
        categoryFilter,
        sort,
      }),
    [listings, typeTab, query, statusFilter, categoryFilter, sort]
  );

  const paginated = useMemo(
    () => paginateItems(filteredListings, page, 10),
    [filteredListings, page]
  );

  const hasActiveFilters =
    typeTab !== "all" ||
    query.trim() !== "" ||
    statusFilter !== "all" ||
    categoryFilter !== "" ||
    sort !== "updated_desc";

  function resetFilters() {
    setTypeTab("all");
    setQuery("");
    setStatusFilter("all");
    setCategoryFilter("");
    setSort("updated_desc");
    setPage(1);
  }

  function handleSummaryShortcut(nextStatus: ListingStatusFilter) {
    setTypeTab("all");
    setQuery("");
    setCategoryFilter("");
    setStatusFilter(nextStatus);
    setPage(1);
  }

  function handleConfirmDelete() {
    if (!deleteTarget || isMutating) return;
    setActionError(null);
    const targetId = deleteTarget.id;
    startTransition(async () => {
      const res = await deleteListingAction(targetId);
      if (res.ok) {
        setDeleteTarget(null);
        router.refresh();
      } else {
        setActionError(res.message || "Unable to delete listing.");
      }
    });
  }

  function handleConfirmClosePreorder() {
    if (!closePreorderTarget || isMutating) return;
    setActionError(null);
    const targetId = closePreorderTarget.id;
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("listingId", targetId);
        await closeFoodPreorderAction(fd);
        setClosePreorderTarget(null);
        router.refresh();
      } catch {
        setActionError("Unable to close food pre-order right now.");
      }
    });
  }

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    for (let i = 1; i <= paginated.totalPages; i += 1) {
      pages.push(i);
    }
    return pages;
  }, [paginated.totalPages]);

  return (
    <div className="space-y-4">
      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B42318]/25 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B42318]"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="cursor-pointer rounded-lg bg-white px-3 py-1 text-xs font-semibold text-[#B42318] shadow-xs hover:bg-[#FEF2F2]"
          >
            Try Again
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#B42318]/25 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B42318]"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="cursor-pointer rounded-lg p-1 hover:bg-white/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* 1. Four Summary Cards (Independent of table search/filter, clickable shortcuts) */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => handleSummaryShortcut("all")}
          className="bu-press flex h-full cursor-pointer items-start gap-3.5 rounded-[18px] bg-[#4E2A84] p-4 text-left text-white shadow-[0_8px_24px_rgba(78,42,132,0.22)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#442375] sm:p-5"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
            <Layers className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-white/85">
              Total listings
            </p>
            <p className="tabular-price mt-0.5 text-[28px] font-bold leading-tight tracking-[-0.025em] text-white">
              {counts.total}
            </p>
            <p className="mt-1 text-[12px] text-white/75">
              All non-deleted listings
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSummaryShortcut("published")}
          className={`bu-card bu-press flex h-full cursor-pointer items-start gap-3.5 rounded-[18px] border bg-white p-4 text-left shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-all duration-150 sm:p-5 ${
            statusFilter === "published"
              ? "border-[#4E2A84] ring-1 ring-[#4E2A84]/20"
              : "border-[#ECEAF2] hover:border-[#4E2A84]/35"
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F0FA] text-[#4E2A84]">
            <CheckCircle2
              className="h-5 w-5"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[#5B5668]">
              Published listings
            </p>
            <p className="tabular-price mt-0.5 text-[28px] font-bold leading-tight tracking-[-0.025em] text-[#14121A]">
              {counts.published}
            </p>
            <p className="mt-1 text-[12px] text-[#6B6779]">
              Published catalogue listings
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSummaryShortcut("draft")}
          className={`bu-card bu-press flex h-full cursor-pointer items-start gap-3.5 rounded-[18px] border bg-white p-4 text-left shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-all duration-150 sm:p-5 ${
            statusFilter === "draft"
              ? "border-[#4E2A84] ring-1 ring-[#4E2A84]/20"
              : "border-[#ECEAF2] hover:border-[#4E2A84]/35"
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F0FA] text-[#4E2A84]">
            <FileText className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[#5B5668]">Drafts</p>
            <p className="tabular-price mt-0.5 text-[28px] font-bold leading-tight tracking-[-0.025em] text-[#14121A]">
              {counts.draft}
            </p>
            <p className="mt-1 text-[12px] text-[#6B6779]">Not yet published</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSummaryShortcut("out_of_stock")}
          className={`bu-card bu-press flex h-full cursor-pointer items-start gap-3.5 rounded-[18px] border bg-white p-4 text-left shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-all duration-150 sm:p-5 ${
            statusFilter === "out_of_stock"
              ? "border-[#4E2A84] ring-1 ring-[#4E2A84]/20"
              : "border-[#ECEAF2] hover:border-[#4E2A84]/35"
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F0FA] text-[#4E2A84]">
            <PackageX className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[#5B5668]">
              Out of stock
            </p>
            <p className="tabular-price mt-0.5 text-[28px] font-bold leading-tight tracking-[-0.025em] text-[#14121A]">
              {counts.soldOut}
            </p>
            <p
              className={`mt-1 text-[12px] ${
                counts.soldOut > 0
                  ? "font-medium text-[#B54708]"
                  : "text-[#6B6779]"
              }`}
            >
              Listings requiring attention
            </p>
          </div>
        </button>
      </div>

      {/* 2. Five Listing Type Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Filter listings by type"
        className="no-scrollbar flex items-center gap-2.5 overflow-x-auto py-0.5"
      >
        {TYPE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = typeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTypeTab(tab.key);
                setPage(1);
              }}
              className={`bu-press inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 text-[13.5px] font-semibold transition-colors duration-150 ${
                active
                  ? "bg-[#4E2A84] text-white shadow-[0_4px_12px_rgba(78,42,132,0.2)]"
                  : "border border-[#ECEAF2] bg-white text-[#14121A] shadow-[0_2px_6px_rgba(20,18,26,0.03)] hover:border-[#4E2A84]/35 hover:text-[#4E2A84]"
              }`}
            >
              <Icon
                className={`h-4 w-4 ${active ? "text-white" : "text-[#5B5668]"}`}
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 3. Full-Width White Table Card (Search/Filter Toolbar + Table + Pagination) */}
      <div className="rounded-[20px] border border-[#ECEAF2] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
        {/* Compact Search & Filter Toolbar */}
        <div className="flex flex-col gap-3 border-b border-[#F0EEF3] p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-[420px]">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#7A7589]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search your listings..."
              aria-label="Search your listings"
              className="h-10 w-full rounded-xl border border-transparent bg-[#F5F4F8] pr-9 pl-10 text-[13.5px] text-[#14121A] placeholder:text-[#7A7589] transition-colors focus:border-[#4E2A84]/45 focus:bg-white"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[#7A7589] hover:bg-[#E6E3EE] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <FilterDropdown
              prefix="Status"
              value={statusFilter}
              options={STATUS_OPTIONS}
              onChange={(next) => {
                setStatusFilter(next);
                setPage(1);
              }}
            />

            <FilterDropdown
              prefix="Category"
              value={categoryFilter}
              options={categoryOptions}
              onChange={(next) => {
                setCategoryFilter(next);
                setPage(1);
              }}
            />

            <FilterDropdown
              prefix="Sort by"
              value={sort}
              options={SORT_OPTIONS}
              onChange={(next) => {
                setSort(next);
                setPage(1);
              }}
            />

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-[#4E2A84] hover:bg-[#F5F3FA]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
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
              {listings.length === 0
                ? "You haven't created any listings yet"
                : statusFilter === "draft"
                  ? "No saved drafts"
                  : statusFilter === "out_of_stock"
                    ? "No out-of-stock listings"
                    : "No matching listings found"}
            </h2>
            <p className="mt-1 max-w-sm text-[13.5px] text-[#6B6779]">
              {listings.length === 0
                ? "Post your first campus product, pre-loved item, food batch, or student service."
                : "Try clearing your search or switching category and status filters."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] hover:border-[#4E2A84]/40 hover:text-[#4E2A84]"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Clear Filters</span>
                </button>
              ) : null}
              <Link
                href="/sell"
                className="bu-press inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 text-[13.5px] font-semibold text-white hover:bg-[#381C63]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Listing</span>
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop 7-Column Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#F0EEF3] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#7A7589]">
                    <th className="py-3 pr-3 pl-5">Listing</th>
                    <th className="px-3 py-3">Category</th>
                    <th className="px-3 py-3">Price (RM)</th>
                    <th className="px-3 py-3">Stock</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Updated</th>
                    <th className="py-3 pr-5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEF3] text-[13.5px]">
                  {paginated.items.map((item) => {
                    const eff = getEffectiveListingStatus(item);
                    const secondaryType = getListingTypeSecondaryLabel(item);
                    const priceText = formatListingPriceRange(item);
                    const isService = item.kind === "service";

                    return (
                      <tr
                        key={item.id}
                        className="transition-colors duration-100 hover:bg-[#FAF9FC]"
                      >
                        {/* 1. LISTING */}
                        <td className="py-3 pr-3 pl-5">
                          <div className="flex items-center gap-3">
                            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F4F8]">
                              <ListingImage
                                src={item.imageUrl}
                                alt={item.title}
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
                                href={`/sell/${encodeURIComponent(item.id)}`}
                                className="block max-w-[260px] truncate font-semibold text-[#14121A] hover:text-[#4E2A84]"
                              >
                                {item.title}
                              </Link>
                              <p className="truncate text-[12px] text-[#6B6779]">
                                {secondaryType}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* 2. CATEGORY (Exact specific seller-selected taxonomy) */}
                        <td className="px-3 py-3">
                          <span className="inline-flex items-center rounded-full bg-[#EDE5F6]/80 px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-[#4E2A84]">
                            {item.categoryName}
                          </span>
                        </td>

                        {/* 3. PRICE (RM) */}
                        <td className="tabular-price px-3 py-3 font-semibold whitespace-nowrap text-[#14121A]">
                          {priceText}
                        </td>

                        {/* 4. STOCK */}
                        <td
                          className="tabular-price px-3 py-3 font-medium whitespace-nowrap text-[#14121A]"
                          title={
                            !isService && item.reservedQuantity > 0
                              ? `${item.availableStock} available · ${item.reservedQuantity} reserved in active checkouts`
                              : undefined
                          }
                        >
                          {isService ? (
                            <span className="text-[#7A7589]">—</span>
                          ) : (
                            <span>
                              {item.availableStock}
                              {item.reservedQuantity > 0 ? (
                                <span className="ml-1 text-[11px] font-normal text-[#7A7589]">
                                  ({item.reservedQuantity} res.)
                                </span>
                              ) : null}
                            </span>
                          )}
                        </td>

                        {/* 5. STATUS */}
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap ${getStatusBadgeClass(
                              eff.tone
                            )}`}
                          >
                            {eff.label}
                          </span>
                          {item.isFood && item.foodCutoff ? (
                            <p className="mt-1 text-[11px] text-[#6B6779]">
                              Cutoff: {formatFoodDate(item.foodCutoff)}
                            </p>
                          ) : null}
                        </td>

                        {/* 6. UPDATED */}
                        <td
                          className="px-3 py-3 text-[13px] whitespace-nowrap text-[#6B6779]"
                          title={`Last updated ${formatMytExact(item.updatedAt)} (MYT)`}
                        >
                          {formatRelativeTime(item.updatedAt)}
                        </td>

                        {/* 7. ACTIONS */}
                        <td className="py-3 pr-5 pl-3 text-right">
                          <RowActionsMenu
                            item={item}
                            onRequestDelete={setDeleteTarget}
                            onRequestClosePreorder={setClosePreorderTarget}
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
              {paginated.items.map((item) => {
                const eff = getEffectiveListingStatus(item);
                const secondaryType = getListingTypeSecondaryLabel(item);
                const priceText = formatListingPriceRange(item);
                const isService = item.kind === "service";

                return (
                  <div key={item.id} className="flex gap-3 p-4">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F5F4F8]">
                      <ListingImage
                        src={item.imageUrl}
                        alt={item.title}
                        fallback={
                          <div className="flex h-full w-full items-center justify-center text-[#9B96A8]">
                            <Package className="h-5 w-5" aria-hidden="true" />
                          </div>
                        }
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/sell/${encodeURIComponent(item.id)}`}
                            className="block truncate text-[14px] font-semibold text-[#14121A]"
                          >
                            {item.title}
                          </Link>
                          <p className="text-[12px] text-[#6B6779]">
                            {secondaryType}
                          </p>
                        </div>
                        <RowActionsMenu
                          item={item}
                          onRequestDelete={setDeleteTarget}
                          onRequestClosePreorder={setClosePreorderTarget}
                        />
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full bg-[#EDE5F6]/80 px-2 py-0.5 text-[11px] font-medium text-[#4E2A84]">
                          {item.categoryName}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClass(
                            eff.tone
                          )}`}
                        >
                          {eff.label}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[12.5px]">
                        <span className="tabular-price font-semibold text-[#14121A]">
                          RM {priceText}
                          <span className="ml-2 font-normal text-[#6B6779]">
                            {isService ? "Service" : `Stock: ${item.availableStock}`}
                          </span>
                        </span>
                        <span className="text-[11.5px] text-[#7A7589]">
                          {formatRelativeTime(item.updatedAt)}
                        </span>
                      </div>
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
                {paginated.totalCount === 1 ? "listing" : "listings"}
              </p>

              <nav
                aria-label="Listings pagination"
                className="flex items-center gap-1"
              >
                <button
                  type="button"
                  disabled={paginated.page <= 1}
                  onClick={() => setPage(Math.max(1, paginated.page - 1))}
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
                    onClick={() => setPage(num)}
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
                    setPage(Math.min(paginated.totalPages, paginated.page + 1))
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

      {/* Accessible Delete Confirmation Modal */}
      {deleteTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-listing-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Cancel deletion"
            onClick={() => !isMutating && setDeleteTarget(null)}
            className="anim-backdrop-in fixed inset-0 bg-[#14121A]/40 backdrop-blur-[2px]"
          />
          <div className="anim-popover-in relative z-10 w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_50px_rgba(20,18,26,0.2)]">
            <h2
              id="delete-listing-title"
              className="text-[18px] font-bold text-[#14121A]"
            >
              Delete &ldquo;{deleteTarget.title}&rdquo;?
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[#4A4656]">
              This removes the listing from your catalogue. Listings with active
              orders or pending reservations are protected by server validation.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isMutating}
                onClick={() => setDeleteTarget(null)}
                className="bu-press h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] hover:bg-[#F7F7F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={handleConfirmDelete}
                className="bu-press h-10 cursor-pointer rounded-xl bg-[#B42318] px-4 text-[13.5px] font-semibold text-white hover:bg-[#911C13] disabled:opacity-60"
              >
                {isMutating ? "Deleting..." : "Delete Listing"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Accessible Close Food Pre-order Confirmation Modal */}
      {closePreorderTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-preorder-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Cancel closing pre-order"
            onClick={() => !isMutating && setClosePreorderTarget(null)}
            className="anim-backdrop-in fixed inset-0 bg-[#14121A]/40 backdrop-blur-[2px]"
          />
          <div className="anim-popover-in relative z-10 w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_50px_rgba(20,18,26,0.2)]">
            <h2
              id="close-preorder-title"
              className="text-[18px] font-bold text-[#14121A]"
            >
              Close pre-order for &ldquo;{closePreorderTarget.title}&rdquo;?
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[#4A4656]">
              New buyers will no longer be able to place pre-orders for this
              batch. Existing paid orders remain unaffected.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isMutating}
                onClick={() => setClosePreorderTarget(null)}
                className="bu-press h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] hover:bg-[#F7F7F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={handleConfirmClosePreorder}
                className="bu-press h-10 cursor-pointer rounded-xl bg-[#4E2A84] px-4 text-[13.5px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-60"
              >
                {isMutating ? "Closing..." : "Close Pre-order"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
