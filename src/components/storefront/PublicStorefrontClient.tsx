"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Briefcase,
  Gift,
  MapPin,
  MessageSquare,
  Package,
  Star,
} from "lucide-react";
import { ReviewCard } from "@/components/reviews/ReviewCard";
import { formatSenToRm } from "@/lib/format";
import type { PublicReviewItem } from "@/lib/reviews/presentation";

export interface PublicStorefrontListingCard {
  id: string;
  title: string;
  kind: string;
  isFood: boolean;
  isService: boolean;
  serviceMode: string | null;
  imageUrl: string | null;
  minPriceSen: number;
  maxPriceSen: number;
  hasPriceRange: boolean;
  availabilityLabel: string;
  availabilityTone: "success" | "info" | "warning" | "danger" | "neutral";
  isUnavailable: boolean;
}

export interface PublicStorefrontFreeItem {
  id: string;
  title: string;
  condition: string;
}

interface PublicStorefrontClientProps {
  products: PublicStorefrontListingCard[];
  services: PublicStorefrontListingCard[];
  freeItems: PublicStorefrontFreeItem[];
  reviews: PublicReviewItem[];
  campusLabel?: string;
}

type StorefrontTabKey = "products" | "services" | "free" | "reviews";

function getAvailabilityBadgeClass(
  tone: PublicStorefrontListingCard["availabilityTone"]
): string {
  switch (tone) {
    case "success":
      return "bg-[#ECFDF3] text-[#027A48]";
    case "info":
      return "bg-[#E4F0FC] text-[#14538A]";
    case "warning":
      return "bg-[#FEF3E6] text-[#B54708]";
    case "danger":
      return "bg-[#FEF2F2] text-[#B42318]";
    default:
      return "bg-[#F0EEF3] text-[#4A4656]";
  }
}

function ProductCard({ item }: { item: PublicStorefrontListingCard }) {
  return (
    <Link
      href={`/listing/${item.id}`}
      className="bu-card group flex h-full flex-col overflow-hidden rounded-[18px] border border-[#ECEAF2] bg-white p-2.5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-colors hover:border-[#4E2A84]/35"
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[14px] bg-[#FAF9FC]">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.imageUrl}
            alt={item.title}
            loading="lazy"
            className={`h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03] ${
              item.isUnavailable ? "opacity-75" : ""
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[#8A8599]">
            <Package className="h-7 w-7" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="mt-2.5 flex flex-1 flex-col justify-between px-1 pb-1">
        <div>
          <h3 className="line-clamp-2 text-[14px] font-semibold leading-snug text-[#14121A] group-hover:text-[#4E2A84]">
            {item.title}
          </h3>
        </div>

        <div className="mt-2 space-y-1">
          <p className="tabular-price text-[15px] font-bold text-[#4E2A84]">
            {item.hasPriceRange ? "From " : ""}
            {formatSenToRm(item.minPriceSen)}
          </p>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getAvailabilityBadgeClass(
              item.availabilityTone
            )}`}
          >
            {item.availabilityLabel}
          </span>
        </div>
      </div>
    </Link>
  );
}

function ServiceCard({ item }: { item: PublicStorefrontListingCard }) {
  return (
    <Link
      href={`/listing/${item.id}`}
      className="bu-card group flex items-center gap-3.5 rounded-[16px] border border-[#ECEAF2] bg-white p-3 transition-colors hover:border-[#4E2A84]/35"
    >
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] text-[#1D70B8]">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.imageUrl}
            alt={item.title}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <Briefcase className="h-5 w-5" aria-hidden="true" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[14px] font-semibold text-[#14121A] group-hover:text-[#4E2A84]">
          {item.title}
        </h3>
        {item.serviceMode ? (
          <p className="mt-0.5 text-[12px] capitalize text-[#5B5668]">
            {item.serviceMode.replace(/_/g, " ")}
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="tabular-price text-[14px] font-bold text-[#4E2A84]">
            {item.hasPriceRange ? "From " : ""}
            {formatSenToRm(item.minPriceSen)}
          </span>
          <span className="inline-flex rounded-full bg-[#E4F0FC] px-2 py-0.5 text-[10.5px] font-semibold text-[#14538A]">
            Service
          </span>
        </div>
      </div>
    </Link>
  );
}

export function PublicStorefrontClient({
  products,
  services,
  freeItems,
  reviews,
  campusLabel = "UMSKAL Campus",
}: PublicStorefrontClientProps) {
  const [activeTab, setActiveTab] = useState<StorefrontTabKey>("products");

  const tabs: Array<{
    key: StorefrontTabKey;
    label: string;
    count: number;
    icon: typeof Package;
  }> = [
    { key: "products", label: "Products", count: products.length, icon: Package },
    { key: "services", label: "Services", count: services.length, icon: Briefcase },
    { key: "free", label: "Free Items", count: freeItems.length, icon: Gift },
    { key: "reviews", label: "Reviews", count: reviews.length, icon: MessageSquare },
  ];

  return (
    <div className="space-y-5">
      {/* Compact 4-Tile Storefront Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex items-center gap-3 rounded-[16px] border border-[#ECEAF2] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
            <Package className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="tabular-price text-[15px] font-bold text-[#14121A]">
              {products.length}{" "}
              <span className="text-[13px] font-medium text-[#5B5668]">
                {products.length === 1 ? "Product" : "Products"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-[16px] border border-[#ECEAF2] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E4F0FC] text-[#1D70B8]">
            <Briefcase className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="tabular-price text-[15px] font-bold text-[#14121A]">
              {services.length}{" "}
              <span className="text-[13px] font-medium text-[#5B5668]">
                {services.length === 1 ? "Service" : "Services"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-[16px] border border-[#ECEAF2] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
            <Star className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="tabular-price text-[15px] font-bold text-[#14121A]">
              {reviews.length}{" "}
              <span className="text-[13px] font-medium text-[#5B5668]">
                {reviews.length === 1 ? "Review" : "Reviews"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-[16px] border border-[#ECEAF2] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#DDF5F2] text-[#008386]">
            <MapPin className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold leading-tight text-[#14121A]">
              {campusLabel}
            </p>
          </div>
        </div>
      </div>

      {/* Section Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Storefront sections"
        className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.key)}
              className={`bu-press inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 text-[13.5px] font-semibold transition-colors duration-150 ${
                isActive
                  ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                  : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{tab.label}</span>
              <span
                className={`tabular-price rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                  isActive
                    ? "bg-white/20 text-white"
                    : "bg-[#F0EEF3] text-[#5B5668]"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: PRODUCTS (65/35 two-column layout with compact supporting previews) */}
      {activeTab === "products" ? (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* Main Column (~65%): Products Grid */}
          <section
            aria-labelledby="storefront-products-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-8"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="storefront-products-heading"
                className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
              >
                Products ({products.length})
              </h2>
            </div>

            {products.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] px-6 py-10 text-center text-[13.5px] text-[#6B6779]">
                No published products available right now.
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
                {products.map((p) => (
                  <ProductCard key={p.id} item={p} />
                ))}
              </div>
            )}
          </section>

          {/* Supporting Column (~35%): Compact Services, Free Items & Reviews Previews */}
          <aside className="space-y-4 lg:col-span-4">
            {/* Services Preview */}
            <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[#14121A]">
                  Services ({services.length})
                </h2>
                {services.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab("services")}
                    className="cursor-pointer text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
                  >
                    View all
                  </button>
                ) : null}
              </div>

              {services.length === 0 ? (
                <p className="mt-3 text-[13px] text-[#6B6779]">
                  No active services listed.
                </p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {services.slice(0, 3).map((s) => (
                    <ServiceCard key={s.id} item={s} />
                  ))}
                </div>
              )}
            </section>

            {/* Community Free Items Preview */}
            <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[#14121A]">
                  Community Free Items ({freeItems.length})
                </h2>
                {freeItems.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab("free")}
                    className="cursor-pointer text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
                  >
                    View all
                  </button>
                ) : null}
              </div>

              {freeItems.length === 0 ? (
                <p className="mt-3 rounded-xl bg-[#FAF9FC] px-3.5 py-3 text-[13px] text-[#6B6779]">
                  No active free items shared right now.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {freeItems.slice(0, 3).map((f) => (
                    <Link
                      key={f.id}
                      href="/free-items"
                      className="block rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] px-3.5 py-2.5 transition-colors hover:border-[#00A3A6]"
                    >
                      <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
                        {f.title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] font-medium text-[#008386]">
                        Free · {f.condition}
                      </p>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Verified Reviews Preview */}
            <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[#14121A]">
                  Verified Reviews ({reviews.length})
                </h2>
                {reviews.length > 3 ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab("reviews")}
                    className="cursor-pointer text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
                  >
                    View all
                  </button>
                ) : null}
              </div>

              {reviews.length === 0 ? (
                <p className="mt-3 text-[13px] text-[#6B6779]">
                  No verified reviews yet.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {reviews.slice(0, 3).map((r) => (
                    <ReviewCard key={r.id} review={r} />
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      ) : null}

      {/* TAB 2: SERVICES (Full Width, No Duplication) */}
      {activeTab === "services" ? (
        <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <h2 className="text-[18px] font-semibold text-[#14121A]">
            Services ({services.length})
          </h2>
          {services.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] px-6 py-10 text-center text-[13.5px] text-[#6B6779]">
              No active student services listed right now.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((s) => (
                <ServiceCard key={s.id} item={s} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 3: COMMUNITY FREE ITEMS (Full Width, No Duplication) */}
      {activeTab === "free" ? (
        <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <h2 className="text-[18px] font-semibold text-[#14121A]">
            Community Free Items ({freeItems.length})
          </h2>
          {freeItems.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] px-6 py-10 text-center text-[13.5px] text-[#6B6779]">
              No active free items shared right now.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {freeItems.map((f) => (
                <Link
                  key={f.id}
                  href="/free-items"
                  className="bu-card block rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4 transition-colors hover:border-[#00A3A6]"
                >
                  <p className="text-[14.5px] font-semibold text-[#14121A]">
                    {f.title}
                  </p>
                  <p className="mt-1 text-[12px] font-medium text-[#008386]">
                    Free Community Notice · {f.condition}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 4: VERIFIED REVIEWS (Full Width, No Duplication) */}
      {activeTab === "reviews" ? (
        <section className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <h2 className="text-[18px] font-semibold text-[#14121A]">
            Verified Reviews ({reviews.length})
          </h2>
          {reviews.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] px-6 py-10 text-center text-[13.5px] text-[#6B6779]">
              No verified reviews yet.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {reviews.map((r) => (
                <ReviewCard key={r.id} review={r} />
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
