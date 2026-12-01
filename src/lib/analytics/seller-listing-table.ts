export type AnalyticsListingTypeFilter =
  | "all"
  | "business"
  | "preloved"
  | "food"
  | "service";

export type AnalyticsListingSortKey =
  | "revenue_desc"
  | "revenue_asc"
  | "units_desc"
  | "orders_desc"
  | "views_desc"
  | "favourites_desc"
  | "conversion_desc"
  | "name_asc";

export interface AnalyticsListingRow {
  id: string;
  title: string;
  kind: string;
  status: string;
  views: number;
  uniqueViewers: number;
  uniquePurchasers: number;
  attributablePurchasers: number;
  favourites: number;
  physicalUnitsPurchased: number | null;
  verifiedPaidOrders: number;
  revenueSen: number;
  conversionPct: number | null;
  isFood: boolean;
  imageUrl: string | null;
}

export function classifyAnalyticsListingType(
  kind: string,
  isFood: boolean
): { key: Exclude<AnalyticsListingTypeFilter, "all"> | "other"; label: string } {
  const normalized = (kind ?? "").toLowerCase();
  if (normalized === "service") return { key: "service", label: "Services" };
  if (isFood || normalized === "food") return { key: "food", label: "Food" };
  if (normalized === "preloved" || normalized === "pre_loved" || normalized === "pre-loved") {
    return { key: "preloved", label: "Pre-loved" };
  }
  if (normalized === "business" || normalized === "student_business") {
    return { key: "business", label: "Student Business" };
  }
  if (normalized === "free") return { key: "other", label: "Free Item" };
  return { key: "other", label: "Listing" };
}

export function filterAndSortAnalyticsListings(
  rows: AnalyticsListingRow[],
  options: {
    query: string;
    type: AnalyticsListingTypeFilter;
    sort: AnalyticsListingSortKey;
  }
): AnalyticsListingRow[] {
  const q = options.query.trim().toLowerCase();

  const filtered = rows.filter((row) => {
    const typeInfo = classifyAnalyticsListingType(row.kind, row.isFood);
    if (options.type !== "all" && typeInfo.key !== options.type) return false;
    if (q) {
      const haystack = `${row.title} ${typeInfo.label}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const compareNullableDesc = (a: number | null, b: number | null): number => {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
  };

  return [...filtered].sort((a, b) => {
    let diff = 0;
    switch (options.sort) {
      case "revenue_desc":
        diff = b.revenueSen - a.revenueSen;
        break;
      case "revenue_asc":
        diff = a.revenueSen - b.revenueSen;
        break;
      case "units_desc":
        diff = compareNullableDesc(
          a.physicalUnitsPurchased,
          b.physicalUnitsPurchased
        );
        break;
      case "orders_desc":
        diff = b.verifiedPaidOrders - a.verifiedPaidOrders;
        break;
      case "views_desc":
        diff = b.views - a.views;
        break;
      case "favourites_desc":
        diff = b.favourites - a.favourites;
        break;
      case "conversion_desc":
        diff = compareNullableDesc(a.conversionPct, b.conversionPct);
        break;
      case "name_asc":
        diff = a.title.localeCompare(b.title, "en", { sensitivity: "base" });
        break;
    }
    if (diff !== 0) return diff;
    // Deterministic tie-breaker: higher revenue, then alphabetical title, then stable listing ID.
    if (b.revenueSen !== a.revenueSen) return b.revenueSen - a.revenueSen;
    const titleDiff = a.title.localeCompare(b.title, "en", { sensitivity: "base" });
    return titleDiff !== 0 ? titleDiff : a.id.localeCompare(b.id);
  });
}

export function paginateAnalyticsListings<T>(
  items: T[],
  page: number,
  pageSize = 10
) {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = items.slice(startIndex, startIndex + pageSize);
  const startItem = totalItems === 0 ? 0 : startIndex + 1;
  const endItem = Math.min(startIndex + pageSize, totalItems);
  return { pageItems, currentPage, totalPages, totalItems, startItem, endItem };
}
