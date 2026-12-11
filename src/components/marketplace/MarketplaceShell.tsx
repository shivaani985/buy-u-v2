"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  PackageSearch,
  SlidersHorizontal,
  Star,
  Store,
  Tag,
  Utensils,
  X,
} from "lucide-react";
import { MarketplaceListingCard } from "@/components/marketplace/MarketplaceListingCard";
import type { CollectionAreaRef } from "@/lib/catalog";
import {
  buildClearInStockCookieHeader,
  buildInStockOffCookieHeader,
} from "@/lib/marketplace/in-stock";
import type {
  Category,
  CatalogDataSource,
  Listing,
  ListingType,
  MarketplaceSort,
} from "@/types/marketplace";

interface MarketplaceShellProps {
  allListings: Listing[];
  categories: Category[];
  collectionAreas: CollectionAreaRef[];
  favouriteIds: string[];
  canFavourite: boolean;
  canPurchase: boolean;
  currentUserId: string | null;
  source: CatalogDataSource;
  notice?: string;
  initialQuery: string;
  initialCategory: string;
  initialType: ListingType | "all";
  initialMinPrice: string;
  initialMaxPrice: string;
  initialCondition: string;
  initialAvailability: "in_stock" | "pre_order" | "";
  initialCollectionArea: string;
  initialMinRating: number;
  initialServiceMode: string;
  initialInStock: boolean;
  initialSort: MarketplaceSort;
  useDemo?: boolean;
}

const CATEGORY_TABS: Array<{
  value: Exclude<ListingType, "free"> | "all";
  label: string;
  icon: typeof LayoutGrid;
}> = [
  { value: "all", label: "All", icon: LayoutGrid },
  { value: "business", label: "Student Business", icon: Store },
  { value: "preloved", label: "Pre-loved", icon: Tag },
  { value: "food", label: "Food", icon: Utensils },
  { value: "service", label: "Services", icon: Briefcase },
];

const CONDITION_OPTIONS = [
  { value: "new", label: "New" },
  { value: "like new", label: "Like New" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
];

const AVAILABILITY_OPTIONS: Array<{
  value: "in_stock" | "pre_order";
  label: string;
}> = [
  { value: "in_stock", label: "In stock" },
  { value: "pre_order", label: "Pre-order" },
];

const SERVICE_MODE_OPTIONS = [
  { value: "online", label: "Online" },
  { value: "in_person", label: "In-person" },
  { value: "both", label: "Online & In-person" },
];

const SORT_OPTIONS: Array<{ value: MarketplaceSort; label: string }> = [
  { value: "latest", label: "Latest" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
];

function computeSliderMaxRm(listings: Listing[]): number {
  const maxRm = listings.reduce(
    (highest, item) => Math.max(highest, Math.ceil(item.priceSen / 100)),
    0
  );
  if (maxRm <= 100) return 100;
  return Math.ceil(maxRm / 50) * 50;
}

function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-[#F0EEF3] py-2.5 first:border-t-0 first:pt-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-[13px] font-semibold text-[#14121A] transition-colors hover:text-[#4E2A84]"
      >
        <span>{title}</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 text-[#6B6779]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-[#6B6779]" aria-hidden="true" />
        )}
      </button>
      <div className="bu-accordion" data-open={open ? "true" : "false"}>
        <div>
          <div className="pt-2">{children}</div>
        </div>
      </div>
    </div>
  );
}

function SoftCheckbox({
  checked,
  label,
  count,
  onChange,
}: {
  checked: boolean;
  label: string;
  count?: number;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg py-1 text-left text-[13px] transition-colors hover:text-[#4E2A84]"
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150 ${
          checked
            ? "border-[#4E2A84] bg-[#4E2A84] text-white"
            : "border-[#CFCBD9] bg-white group-hover:border-[#4E2A84]/60"
        }`}
        aria-hidden="true"
      >
        {checked ? <Check className="h-3 w-3" strokeWidth={2.75} /> : null}
      </span>
      <span
        className={`min-w-0 flex-1 truncate ${
          checked ? "font-semibold text-[#14121A]" : "font-normal text-[#3E3A4A]"
        }`}
      >
        {label}
      </span>
      {typeof count === "number" ? (
        <span className="tabular-price shrink-0 text-[12px] text-[#7A7589]">
          ({count})
        </span>
      ) : null}
    </button>
  );
}

export function MarketplaceShell({
  allListings,
  categories,
  collectionAreas,
  favouriteIds,
  canFavourite,
  canPurchase,
  currentUserId,
  source,
  notice,
  initialQuery,
  initialCategory,
  initialType,
  initialMinPrice,
  initialMaxPrice,
  initialCondition,
  initialAvailability,
  initialCollectionArea,
  initialMinRating,
  initialServiceMode,
  initialInStock,
  initialSort,
  useDemo = false,
}: MarketplaceShellProps) {
  const sliderMaxRm = useMemo(
    () => computeSliderMaxRm(allListings),
    [allListings]
  );

  const [query, setQuery] = useState(initialQuery);
  const [previousInitialQuery, setPreviousInitialQuery] = useState(initialQuery);
  if (previousInitialQuery !== initialQuery) {
    setPreviousInitialQuery(initialQuery);
    setQuery(initialQuery);
  }
  const [type, setType] = useState<ListingType | "all">(initialType);
  const [category, setCategory] = useState(initialCategory);
  const [minPrice, setMinPrice] = useState(initialMinPrice);
  const [maxPrice, setMaxPrice] = useState(initialMaxPrice);
  const [condition, setCondition] = useState(initialCondition);
  const [availability, setAvailability] = useState<"in_stock" | "pre_order" | "">(
    initialAvailability
  );
  const [collectionArea, setCollectionArea] = useState(initialCollectionArea);
  const [minRating, setMinRating] = useState(initialMinRating);
  const [serviceMode, setServiceMode] = useState(initialServiceMode);
  const [inStockOnly, setInStockOnly] = useState(initialInStock);
  const [sort, setSort] = useState<MarketplaceSort>(initialSort);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function restoreFromUrl() {
      const sp = new URLSearchParams(window.location.search);
      setQuery(sp.get("q") ?? "");
      if (sp.has("inStock")) {
        setInStockOnly(sp.get("inStock") !== "0");
      }
    }
    window.addEventListener("popstate", restoreFromUrl);
    return () => window.removeEventListener("popstate", restoreFromUrl);
  }, []);

  // Close sort dropdown on outside click / Escape, and drawer on Escape
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setSortOpen(false);
        setMobileDrawerOpen(false);
      }
    }
    function onMouseDown(e: MouseEvent) {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, []);

  // Lock body scroll when mobile filter drawer is open
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileDrawerOpen]);

  // Persist session-scoped stock-filter preference per user account (cleared on default ON or new login)
  useEffect(() => {
    document.cookie = inStockOnly
      ? buildClearInStockCookieHeader()
      : buildInStockOffCookieHeader(currentUserId);
  }, [inStockOnly, currentUserId]);

  // Keep URL cleanly synchronized without triggering full-page jump
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const params = new URLSearchParams();
    if (useDemo) params.set("demo", "1");
    if (query.trim()) params.set("q", query.trim());
    if (type !== "all") params.set("type", type);
    if (category) params.set("category", category);
    if (minPrice.trim()) params.set("minPrice", minPrice.trim());
    if (maxPrice.trim()) params.set("maxPrice", maxPrice.trim());
    if (condition) params.set("condition", condition);
    if (availability) params.set("availability", availability);
    if (collectionArea) params.set("area", collectionArea);
    if (minRating > 0) params.set("minRating", String(minRating));
    if (serviceMode) params.set("serviceMode", serviceMode);
    if (!inStockOnly) params.set("inStock", "0");
    if (sort !== "latest") params.set("sort", sort);
    const qs = params.toString();
    const target = qs ? `/marketplace?${qs}` : "/marketplace";
    window.history.replaceState(null, "", target);
  }, [
    useDemo,
    query,
    type,
    category,
    minPrice,
    maxPrice,
    condition,
    availability,
    collectionArea,
    minRating,
    serviceMode,
    inStockOnly,
    sort,
  ]);

  // Listings scoped to the active top-level category tab (used for real facet counts)
  const tabListings = useMemo(() => {
    return allListings.filter((item) => {
      if (type === "all") return item.listingType !== "free";
      return item.listingType === type;
    });
  }, [allListings, type]);

  // Real facet counts derived strictly from actual tabListings
  const facets = useMemo(() => {
    const catCounts = new Map<string, number>();
    const condCounts = new Map<string, number>();
    const availCounts = { in_stock: 0, pre_order: 0 };
    const svcModeCounts = new Map<string, number>();

    for (const item of tabListings) {
      catCounts.set(
        item.categoryId.toLowerCase(),
        (catCounts.get(item.categoryId.toLowerCase()) ?? 0) + 1
      );
      const itemCond = (item.condition ?? "").toLowerCase();
      for (const opt of CONDITION_OPTIONS) {
        if (itemCond.includes(opt.value)) {
          condCounts.set(opt.value, (condCounts.get(opt.value) ?? 0) + 1);
        }
      }
      if (item.foodSchedule?.mode === "pre_order") {
        availCounts.pre_order += 1;
      } else if (item.availableStock === null || item.availableStock > 0) {
        availCounts.in_stock += 1;
      }
      if (item.serviceMode) {
        const sm = item.serviceMode.toLowerCase();
        svcModeCounts.set(sm, (svcModeCounts.get(sm) ?? 0) + 1);
      }
    }

    const relevantCategories = categories.filter((c) => {
      if (c.kind === "free") return false;
      if (type === "service") return c.kind === "service";
      if (type === "business" || type === "preloved" || type === "food") {
        return c.kind === "product" && (catCounts.get(c.slug.toLowerCase()) ?? 0) > 0;
      }
      return (catCounts.get(c.slug.toLowerCase()) ?? 0) > 0;
    });

    return { catCounts, condCounts, availCounts, svcModeCounts, relevantCategories };
  }, [tabListings, categories, type]);

  // Final filtered & sorted listings
  const filteredListings = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    const catLower = category.trim().toLowerCase();
    const condLower = condition.trim().toLowerCase();
    const areaLower = collectionArea.trim().toLowerCase();
    const svcLower = serviceMode.trim().toLowerCase();
    const minNum =
      minPrice.trim() !== "" && Number.isFinite(Number(minPrice))
        ? Math.max(0, Math.round(Number(minPrice) * 100))
        : null;
    const maxNum =
      maxPrice.trim() !== "" && Number.isFinite(Number(maxPrice))
        ? Math.max(0, Math.round(Number(maxPrice) * 100))
        : null;

    const list = tabListings.filter((item) => {
      if (catLower && item.categoryId.toLowerCase() !== catLower) return false;
      if (minNum !== null && item.priceSen < minNum) return false;
      if (maxNum !== null && item.priceSen > maxNum) return false;
      if (condLower && !(item.condition ?? "").toLowerCase().includes(condLower)) {
        return false;
      }
      if (availability === "pre_order") {
        if (item.foodSchedule?.mode !== "pre_order") return false;
      } else if (availability === "in_stock") {
        if (item.foodSchedule?.mode === "pre_order" || item.availableStock === 0) {
          return false;
        }
      }
      if (areaLower) {
        const matchId = (item.collectionAreaId ?? "").toLowerCase() === areaLower;
        const matchName = item.campusArea.toLowerCase() === areaLower;
        if (!matchId && !matchName) return false;
      }
      if (svcLower && (item.serviceMode ?? "").toLowerCase() !== svcLower) {
        return false;
      }
      if (minRating > 0 && (item.rating == null || item.rating < minRating)) {
        return false;
      }
      if (inStockOnly && item.availableStock === 0) return false;
      if (qLower) {
        const haystack = [
          item.title,
          item.description,
          item.categoryName,
          item.campusArea,
          item.sellerDisplayName,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sort === "price_asc") return a.priceSen - b.priceSen;
      if (sort === "price_desc") return b.priceSen - a.priceSen;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    tabListings,
    query,
    category,
    minPrice,
    maxPrice,
    condition,
    availability,
    collectionArea,
    serviceMode,
    minRating,
    inStockOnly,
    sort,
  ]);

  const activeFilterCount = [
    category,
    minPrice || maxPrice ? "price" : "",
    condition,
    availability,
    collectionArea,
    minRating > 0 ? "rating" : "",
    serviceMode,
    !inStockOnly ? "stock" : "",
  ].filter(Boolean).length;

  const hasAnyFilterOrQuery = Boolean(
    query.trim() || type !== "all" || activeFilterCount > 0 || sort !== "latest"
  );

  function handleTabSelect(nextType: Exclude<ListingType, "free"> | "all") {
    setType(nextType);
    // Clear type-incompatible sub-filters when switching context
    setCategory("");
    if (nextType === "service") {
      setCondition("");
      setAvailability("");
    } else if (nextType === "food") {
      setCondition("");
      setServiceMode("");
    } else {
      setServiceMode("");
    }
  }

  function handleClearAll() {
    setQuery("");
    setType("all");
    setCategory("");
    setMinPrice("");
    setMaxPrice("");
    setCondition("");
    setAvailability("");
    setCollectionArea("");
    setMinRating(0);
    setServiceMode("");
    setInStockOnly(true);
    setSort("latest");
  }

  const sliderMinVal =
    minPrice.trim() !== "" && Number.isFinite(Number(minPrice))
      ? Math.min(sliderMaxRm, Math.max(0, Math.round(Number(minPrice))))
      : 0;
  const sliderMaxVal =
    maxPrice.trim() !== "" && Number.isFinite(Number(maxPrice))
      ? Math.min(sliderMaxRm, Math.max(sliderMinVal, Math.round(Number(maxPrice))))
      : sliderMaxRm;
  const leftPct = (sliderMinVal / sliderMaxRm) * 100;
  const rightPct = 100 - (sliderMaxVal / sliderMaxRm) * 100;

  const showConditionSection =
    type === "all" || type === "business" || type === "preloved";
  const showAvailabilitySection = type !== "service";
  const showServiceModeSection = type === "service";

  function renderFilterContent(showHeader: boolean) {
    return (
      <div>
        {showHeader ? (
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-bold tracking-[-0.01em] text-[#14121A]">
              Filters
            </h2>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={!hasAnyFilterOrQuery}
              className="cursor-pointer text-[12.5px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63] disabled:cursor-default disabled:opacity-40"
            >
              Clear all
            </button>
          </div>
        ) : null}

        {/* Category (context-aware real categories) */}
        {facets.relevantCategories.length > 0 ? (
          <CollapsibleSection title="Category" defaultOpen>
            <div className="space-y-0.5">
              {facets.relevantCategories.map((cat) => (
                <SoftCheckbox
                  key={cat.id}
                  checked={category.toLowerCase() === cat.slug.toLowerCase()}
                  label={cat.name}
                  count={facets.catCounts.get(cat.slug.toLowerCase()) ?? 0}
                  onChange={() =>
                    setCategory((prev) =>
                      prev.toLowerCase() === cat.slug.toLowerCase() ? "" : cat.slug
                    )
                  }
                />
              ))}
            </div>
          </CollapsibleSection>
        ) : null}

        {/* Price Range */}
        <CollapsibleSection title="Price range" defaultOpen>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] font-medium text-[#4A4656]">
              <span className="tabular-price">RM {sliderMinVal}</span>
              <span className="tabular-price">
                RM {sliderMaxVal}
                {sliderMaxVal >= sliderMaxRm ? "+" : ""}
              </span>
            </div>

            {/* Dual-thumb slider */}
            <div className="relative flex h-5 items-center">
              <div className="h-[4px] w-full rounded-full bg-[#E6E3EE]" />
              <div
                className="pointer-events-none absolute h-[4px] rounded-full bg-[#4E2A84]"
                style={{ left: `${leftPct}%`, right: `${rightPct}%` }}
              />
              <input
                type="range"
                min={0}
                max={sliderMaxRm}
                step={1}
                value={sliderMinVal}
                aria-label="Minimum price in RM"
                onChange={(e) => {
                  const next = Math.min(Number(e.target.value), sliderMaxVal);
                  setMinPrice(next === 0 ? "" : String(next));
                }}
                className="bu-range-input absolute inset-0 w-full"
              />
              <input
                type="range"
                min={0}
                max={sliderMaxRm}
                step={1}
                value={sliderMaxVal}
                aria-label="Maximum price in RM"
                onChange={(e) => {
                  const next = Math.max(Number(e.target.value), sliderMinVal);
                  setMaxPrice(next >= sliderMaxRm ? "" : String(next));
                }}
                className="bu-range-input absolute inset-0 w-full"
              />
            </div>
          </div>
        </CollapsibleSection>

        {/* Condition */}
        {showConditionSection ? (
          <CollapsibleSection title="Condition" defaultOpen>
            <div className="space-y-0.5">
              {CONDITION_OPTIONS.map((opt) => (
                <SoftCheckbox
                  key={opt.value}
                  checked={condition === opt.value}
                  label={opt.label}
                  count={facets.condCounts.get(opt.value) ?? 0}
                  onChange={() =>
                    setCondition((prev) => (prev === opt.value ? "" : opt.value))
                  }
                />
              ))}
            </div>
          </CollapsibleSection>
        ) : null}

        {/* Availability */}
        {showAvailabilitySection ? (
          <CollapsibleSection title="Availability" defaultOpen>
            <div className="space-y-0.5">
              {AVAILABILITY_OPTIONS.map((opt) => (
                <SoftCheckbox
                  key={opt.value}
                  checked={availability === opt.value}
                  label={opt.label}
                  count={facets.availCounts[opt.value]}
                  onChange={() =>
                    setAvailability((prev) => (prev === opt.value ? "" : opt.value))
                  }
                />
              ))}
            </div>
          </CollapsibleSection>
        ) : null}

        {/* Service mode (Services tab only) */}
        {showServiceModeSection ? (
          <CollapsibleSection title="Service mode" defaultOpen>
            <div className="space-y-0.5">
              {SERVICE_MODE_OPTIONS.map((opt) => (
                <SoftCheckbox
                  key={opt.value}
                  checked={serviceMode === opt.value}
                  label={opt.label}
                  count={facets.svcModeCounts.get(opt.value) ?? 0}
                  onChange={() =>
                    setServiceMode((prev) => (prev === opt.value ? "" : opt.value))
                  }
                />
              ))}
            </div>
          </CollapsibleSection>
        ) : null}

        {/* Collection Point */}
        {collectionAreas.length > 0 ? (
          <CollapsibleSection title="Collection point" defaultOpen>
            <label className="relative block">
              <span className="sr-only">Collection point</span>
              <select
                value={collectionArea}
                onChange={(e) => setCollectionArea(e.target.value)}
                style={{
                  appearance: "none",
                  WebkitAppearance: "none",
                  MozAppearance: "none",
                  backgroundImage: "none",
                }}
                className="h-9 w-full cursor-pointer appearance-none rounded-xl border border-[#E2E0EB] bg-white pr-8 pl-3 text-[12.5px] font-medium text-[#14121A] transition-colors hover:border-[#4E2A84]/50 focus:border-[#4E2A84] focus:outline-none"
              >
                <option value="">All collection points</option>
                {collectionAreas.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-[#6B6779]"
                aria-hidden="true"
              />
            </label>
          </CollapsibleSection>
        ) : null}

        {/* Rating */}
        <CollapsibleSection title="Rating" defaultOpen>
          <div className="flex items-center gap-1" role="group" aria-label="Minimum star rating">
            {[1, 2, 3, 4, 5].map((stars) => {
              const active = minRating >= stars;
              return (
                <button
                  key={stars}
                  type="button"
                  onClick={() =>
                    setMinRating((prev) => (prev === stars ? 0 : stars))
                  }
                  aria-label={`${stars} star${stars === 1 ? "" : "s"}`}
                  aria-pressed={minRating === stars}
                  className="bu-press flex h-7 w-7 cursor-pointer items-center justify-center rounded-md hover:bg-[#F5F3FA]"
                >
                  <Star
                    className={`h-[16px] w-[16px] transition-colors ${
                      active
                        ? "fill-[#F4B400] text-[#F4B400]"
                        : "fill-transparent text-[#B8B3C6]"
                    }`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </CollapsibleSection>

        {/* In Stock Only Toggle (no redundant Campus Only switch per DESIGN.md §6.3) */}
        <div className="border-t border-[#F0EEF3] pt-3">
          <div className="flex items-center justify-between gap-3">
            <span
              id={showHeader ? "in-stock-toggle-desktop" : "in-stock-toggle-mobile"}
              className="text-[13px] font-semibold text-[#14121A]"
            >
              In stock only
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={inStockOnly}
              aria-labelledby={
                showHeader ? "in-stock-toggle-desktop" : "in-stock-toggle-mobile"
              }
              onClick={() => setInStockOnly((prev) => !prev)}
              className={`relative inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
                inStockOnly ? "bg-[#4E2A84]" : "bg-[#DDD9E6]"
              }`}
            >
              <span
                className={`inline-block h-[16px] w-[16px] rounded-full bg-white shadow-xs transition-transform duration-200 ease-out ${
                  inStockOnly ? "translate-x-[21px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const currentSortLabel =
    SORT_OPTIONS.find((s) => s.value === sort)?.label ?? "Latest";

  return (
    <div className="space-y-5">
      {/* Five Evenly Distributed Category Tabs (scrollable on mobile/tablet, equal 5-col on desktop lg+) */}
      <div
        role="tablist"
        aria-label="Browse marketplace categories"
        className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1 lg:grid lg:grid-cols-5 lg:gap-3.5 lg:overflow-visible lg:pb-0"
      >
        {CATEGORY_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = type === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleTabSelect(tab.value)}
              className={`bu-press flex h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-[14px] px-4 text-[14px] transition-colors lg:px-3 lg:text-[14.5px] ${
                isActive
                  ? "bg-[#4E2A84] font-semibold text-white shadow-[0_6px_18px_rgba(78,42,132,0.22)]"
                  : "border border-[#ECEAF2] bg-white font-medium text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.04)] hover:border-[#4E2A84]/30 hover:bg-[#FAF8FD]"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] shrink-0 ${
                  isActive ? "text-white" : "text-[#14121A]"
                }`}
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Two-Column Catalogue: Left Filter Sidebar + Right Listings Grid */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        {/* Desktop Left Filter Sidebar (234px, clean natural flow without internal scrollbar) */}
        <aside
          aria-label="Marketplace filters"
          className="hidden w-[234px] shrink-0 rounded-[20px] border border-[#ECEAF2]/80 bg-white p-4 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:block"
        >
          {renderFilterContent(true)}
        </aside>

        {/* Right Column: Results Header + Grid */}
        <div className="min-w-0 flex-1">
          {/* Results Header Bar */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="tabular-price text-[15px] font-bold text-[#14121A]">
                {filteredListings.length}{" "}
                {filteredListings.length === 1 ? "listing" : "listings"}
              </p>

              {query.trim() ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="bu-press inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#EDE5F6] px-2.5 py-1 text-[12px] font-medium text-[#4E2A84] hover:bg-[#E1D4F2]"
                >
                  <span>&ldquo;{query.trim()}&rdquo;</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}

              {type === "free" ? (
                <button
                  type="button"
                  onClick={() => setType("all")}
                  className="bu-press inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#EDE5F6] px-2.5 py-1 text-[12px] font-medium text-[#4E2A84]"
                >
                  <span>Free Items</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {/* Mobile & Tablet Filters Drawer Button */}
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-expanded={mobileDrawerOpen}
                className="bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-[#E2E0EB] bg-white px-3.5 text-[13px] font-semibold text-[#14121A] shadow-[0_1px_4px_rgba(20,18,26,0.03)] hover:border-[#4E2A84]/40 lg:hidden"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                <span>Filters</span>
                {activeFilterCount > 0 ? (
                  <span className="tabular-price flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10.5px] font-bold text-white">
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>

              {/* Custom Accessible Sort Dropdown */}
              <div className="relative" ref={sortRef}>
                <button
                  type="button"
                  onClick={() => setSortOpen((prev) => !prev)}
                  aria-expanded={sortOpen}
                  aria-haspopup="listbox"
                  className="bu-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-[#E2E0EB] bg-white px-3.5 text-[13px] text-[#4A4656] shadow-[0_1px_4px_rgba(20,18,26,0.03)] hover:border-[#4E2A84]/40"
                >
                  <span>Sort by:</span>
                  <span className="font-semibold text-[#14121A]">
                    {currentSortLabel}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#5A5568] transition-transform duration-150 ${
                      sortOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {sortOpen ? (
                  <div
                    role="listbox"
                    aria-label="Sort listings"
                    className="bu-popover-in absolute right-0 top-full z-30 mt-1.5 w-48 origin-top-right rounded-2xl border border-[#E2E0EB] bg-white p-1.5 shadow-[0_10px_28px_rgba(20,18,26,0.10)]"
                  >
                    {SORT_OPTIONS.map((opt) => {
                      const active = sort === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setSort(opt.value);
                            setSortOpen(false);
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition-colors ${
                            active
                              ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                              : "font-medium text-[#14121A] hover:bg-[#F7F7F9]"
                          }`}
                        >
                          <span>{opt.label}</span>
                          {active ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Product Grid or Empty State */}
          {filteredListings.length > 0 ? (
            <div className="bu-marketplace-grid">
              {filteredListings.map((listing) => (
                <MarketplaceListingCard
                  key={listing.id}
                  listing={listing}
                  isFavourited={favouriteIds.includes(listing.id)}
                  canFavourite={canFavourite}
                  canPurchase={canPurchase}
                  currentUserId={currentUserId}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-[20px] border border-[#ECEAF2] bg-white p-8 text-center shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-12">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EDE5F6] text-[#4E2A84]">
                <PackageSearch className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-3.5 text-[18px] font-bold tracking-[-0.015em] text-[#14121A] sm:text-[20px]">
                {source === "auth_required"
                  ? "Sign in with your UMS account to browse live listings"
                  : source === "restricted"
                    ? "Active UMS member account required"
                    : source === "error"
                      ? "Unable to load live marketplace listings"
                      : "No matching campus listings"}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-[14px] text-[#4A4656]">
                {source === "auth_required"
                  ? "Buy-U protects student and staff listings inside the verified UMS community. Sign in with @iluv.ums.edu.my or @ums.edu.my, or preview in Demo Mode."
                  : source === "restricted" || source === "error"
                    ? notice
                    : "Try clearing a filter, widening your price range, or switching to another category tab."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                {source === "auth_required" ? (
                  <>
                    <Link
                      href="/login?next=/marketplace"
                      className="bu-press inline-flex h-10 items-center rounded-xl bg-[#4E2A84] px-5 text-[13.5px] font-semibold text-white hover:bg-[#381C63]"
                    >
                      Sign In with UMS Email
                    </Link>
                    <Link
                      href="/marketplace?demo=1"
                      className="bu-press inline-flex h-10 items-center rounded-xl border border-[#E2E0EB] bg-white px-5 text-[13.5px] font-semibold text-[#14121A] hover:border-[#4E2A84]/40 hover:bg-[#F7F5FB]"
                    >
                      Open Demo Preview
                    </Link>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="bu-press inline-flex h-10 cursor-pointer items-center rounded-xl bg-[#4E2A84] px-5 text-[13.5px] font-semibold text-white hover:bg-[#381C63]"
                  >
                    Reset all filters
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Accessible Mobile Filter Drawer */}
      {mobileDrawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Filter marketplace listings"
        >
          <button
            type="button"
            aria-label="Close filters"
            onClick={() => setMobileDrawerOpen(false)}
            className="anim-backdrop-in fixed inset-0 bg-[#14121A]/35 backdrop-blur-[2px]"
          />
          <div className="bu-drawer-in relative z-10 flex h-full w-[min(320px,86vw)] flex-col bg-white shadow-[0_12px_40px_rgba(20,18,26,0.18)]">
            <div className="flex items-center justify-between border-b border-[#F0EEF3] px-5 py-4">
              <span className="text-[16px] font-bold text-[#14121A]">
                Filters
              </span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close filter drawer"
                className="bu-press flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#4A4656] hover:bg-[#F5F3FA]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {renderFilterContent(false)}
            </div>
            <div className="flex items-center gap-2.5 border-t border-[#F0EEF3] bg-white px-5 py-3.5">
              <button
                type="button"
                onClick={handleClearAll}
                className="bu-press h-11 flex-1 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white text-[13.5px] font-semibold text-[#14121A]"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="bu-press h-11 flex-1 cursor-pointer rounded-xl bg-[#4E2A84] text-[13.5px] font-semibold text-white hover:bg-[#381C63]"
              >
                Show {filteredListings.length}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
