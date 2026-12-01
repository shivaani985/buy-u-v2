import type { SellerListingSummary } from "@/lib/seller/data";

export type ListingTypeTab = "all" | "business" | "preloved" | "food" | "service";

export type ListingStatusFilter =
  | "all"
  | "published"
  | "draft"
  | "archived"
  | "available"
  | "out_of_stock"
  | "preorder_open"
  | "preorder_closed";

export type ListingSortKey =
  | "updated_desc"
  | "newest"
  | "oldest"
  | "price_asc"
  | "price_desc"
  | "stock_asc"
  | "stock_desc";

export interface EffectiveListingStatus {
  label: string;
  tone: "success" | "warning" | "danger" | "info" | "neutral";
  isAvailable: boolean;
  isOutOfStock: boolean;
  isPreorderOpen: boolean;
  isPreorderClosed: boolean;
}

export function getListingTypeTabKey(item: SellerListingSummary): Exclude<ListingTypeTab, "all"> {
  if (item.kind === "service") return "service";
  if (item.isFood || item.kind === "food") return "food";
  if (item.kind === "preloved") return "preloved";
  return "business";
}

export function getListingTypeSecondaryLabel(item: SellerListingSummary): string {
  if (item.kind === "service") return "Services";
  if (item.isFood || item.kind === "food") {
    return item.availabilityMode === "pre_order"
      ? "Food · Pre-order"
      : "Food · Packaged";
  }
  if (item.kind === "preloved") return "Pre-loved";
  return "Student Business";
}

export function getEffectiveListingStatus(
  item: SellerListingSummary
): EffectiveListingStatus {
  const status = (item.status ?? "").toLowerCase();
  if (status === "draft") {
    return {
      label: "Draft",
      tone: "neutral",
      isAvailable: false,
      isOutOfStock: false,
      isPreorderOpen: false,
      isPreorderClosed: false,
    };
  }
  if (status === "archived" || status === "inactive") {
    return {
      label: "Archived",
      tone: "neutral",
      isAvailable: false,
      isOutOfStock: false,
      isPreorderOpen: false,
      isPreorderClosed: false,
    };
  }

  // Published service
  if (item.kind === "service") {
    return {
      label: "Service Active",
      tone: "success",
      isAvailable: true,
      isOutOfStock: false,
      isPreorderOpen: false,
      isPreorderClosed: false,
    };
  }

  // Published food with authoritative foodStatus
  if (item.isFood && item.foodStatus) {
    const fs = item.foodStatus;
    if (fs === "Pre-order Open") {
      return {
        label: "Pre-order Open",
        tone: "info",
        isAvailable: true,
        isOutOfStock: false,
        isPreorderOpen: true,
        isPreorderClosed: false,
      };
    }
    if (fs === "Pre-order Closed") {
      return {
        label: "Pre-order Closed",
        tone: "neutral",
        isAvailable: false,
        isOutOfStock: item.availableStock === 0,
        isPreorderOpen: false,
        isPreorderClosed: true,
      };
    }
    if (fs === "Sold Out" || item.availableStock === 0) {
      return {
        label: "Sold Out",
        tone: "danger",
        isAvailable: false,
        isOutOfStock: true,
        isPreorderOpen: false,
        isPreorderClosed: false,
      };
    }
    if (fs === "Temporarily Unavailable") {
      return {
        label: "Temporarily Unavailable",
        tone: "warning",
        isAvailable: false,
        isOutOfStock: item.availableStock === 0,
        isPreorderOpen: false,
        isPreorderClosed: false,
      };
    }
    return {
      label: fs === "Packaged Food" ? "Available" : fs,
      tone: "success",
      isAvailable: true,
      isOutOfStock: false,
      isPreorderOpen: false,
      isPreorderClosed: false,
    };
  }

  // Published physical product
  if (item.availableStock === 0) {
    return {
      label: "Out of Stock",
      tone: "danger",
      isAvailable: false,
      isOutOfStock: true,
      isPreorderOpen: false,
      isPreorderClosed: false,
    };
  }

  return {
    label: "Available",
    tone: "success",
    isAvailable: true,
    isOutOfStock: false,
    isPreorderOpen: false,
    isPreorderClosed: false,
  };
}

export function formatListingPriceRange(item: SellerListingSummary): string {
  const minSen = item.minPriceSen ?? item.priceSen;
  const maxSen = item.maxPriceSen ?? item.priceSen;
  const minStr = (Math.max(0, minSen) / 100).toFixed(2);
  if (item.hasVariants && maxSen > minSen) {
    const maxStr = (Math.max(0, maxSen) / 100).toFixed(2);
    return `${minStr} – ${maxStr}`;
  }
  return minStr;
}

export function filterAndSortSellerListings(
  listings: SellerListingSummary[],
  opts: {
    typeTab: ListingTypeTab;
    query: string;
    statusFilter: ListingStatusFilter;
    categoryFilter: string;
    sort: ListingSortKey;
  }
): SellerListingSummary[] {
  const q = opts.query.trim().toLowerCase();

  const filtered = listings.filter((item) => {
    // 1. Type tab
    if (opts.typeTab !== "all" && getListingTypeTabKey(item) !== opts.typeTab) {
      return false;
    }

    // 2. Specific Category filter
    if (opts.categoryFilter && item.categoryId !== opts.categoryFilter) {
      return false;
    }

    // 3. Status filter
    if (opts.statusFilter !== "all") {
      const eff = getEffectiveListingStatus(item);
      const rawStatus = (item.status ?? "").toLowerCase();
      if (opts.statusFilter === "published" && rawStatus !== "published") return false;
      if (opts.statusFilter === "draft" && rawStatus !== "draft") return false;
      if (
        opts.statusFilter === "archived" &&
        rawStatus !== "archived" &&
        rawStatus !== "inactive"
      ) {
        return false;
      }
      if (opts.statusFilter === "available" && !eff.isAvailable) return false;
      if (opts.statusFilter === "out_of_stock" && !eff.isOutOfStock) return false;
      if (opts.statusFilter === "preorder_open" && !eff.isPreorderOpen) return false;
      if (opts.statusFilter === "preorder_closed" && !eff.isPreorderClosed) return false;
    }

    // 4. Search query (title, specific category, listing type)
    if (q) {
      const haystack = [
        item.title,
        item.categoryName,
        getListingTypeSecondaryLabel(item),
        item.collectionAreaName,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    switch (opts.sort) {
      case "newest": {
        const aMs = Date.parse(a.createdAt ?? a.updatedAt) || 0;
        const bMs = Date.parse(b.createdAt ?? b.updatedAt) || 0;
        return bMs - aMs;
      }
      case "oldest": {
        const aMs = Date.parse(a.createdAt ?? a.updatedAt) || 0;
        const bMs = Date.parse(b.createdAt ?? b.updatedAt) || 0;
        return aMs - bMs;
      }
      case "price_asc":
        return (a.minPriceSen ?? a.priceSen) - (b.minPriceSen ?? b.priceSen);
      case "price_desc":
        return (b.maxPriceSen ?? b.priceSen) - (a.maxPriceSen ?? a.priceSen);
      case "stock_asc": {
        const aStock = a.kind === "service" ? Number.MAX_SAFE_INTEGER : a.availableStock;
        const bStock = b.kind === "service" ? Number.MAX_SAFE_INTEGER : b.availableStock;
        return aStock - bStock;
      }
      case "stock_desc": {
        const aStock = a.kind === "service" ? -1 : a.availableStock;
        const bStock = b.kind === "service" ? -1 : b.availableStock;
        return bStock - aStock;
      }
      case "updated_desc":
      default:
        return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
    }
  });

  return sorted;
}

export function paginateItems<T>(
  items: T[],
  requestedPage: number,
  pageSize: number = 10
): {
  items: T[];
  page: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  totalCount: number;
} {
  const totalCount = items.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(requestedPage) || 1));
  const start = (safePage - 1) * pageSize;
  const end = Math.min(totalCount, start + pageSize);
  return {
    items: items.slice(start, end),
    page: safePage,
    totalPages,
    startIndex: totalCount === 0 ? 0 : start + 1,
    endIndex: end,
    totalCount,
  };
}
