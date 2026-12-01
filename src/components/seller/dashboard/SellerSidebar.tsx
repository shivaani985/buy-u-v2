"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Box,
  ExternalLink,
  Gift,
  Home,
  Landmark,
  LayoutGrid,
  Plus,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  Wallet,
} from "lucide-react";

interface SellerSidebarProps {
  inProgressOrderCount?: number;
  activeDisputesCount?: number | null;
  visibleReviewsCount?: number | null;
  onNavigate?: () => void;
}

const WORKSPACE_ITEMS = [
  { href: "/seller", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/seller/listings", label: "Listings", icon: Box, exact: false },
  { href: "/seller/orders", label: "Orders", icon: ShoppingBag, exact: false },
  { href: "/seller/analytics", label: "Analytics", icon: BarChart3, exact: false },
  { href: "/seller/disputes", label: "Disputes", icon: ShieldAlert, exact: false },
  { href: "/seller/reviews", label: "Reviews", icon: Star, exact: false },
  { href: "/seller/withdrawals", label: "Withdrawals", icon: Wallet, exact: false },
  { href: "/seller/bank", label: "Bank Account", icon: Landmark, exact: false },
  { href: "/seller/storefront", label: "Storefront", icon: Store, exact: false },
] as const;

const EXPLORE_ITEMS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/marketplace", label: "Marketplace", icon: ShoppingCart },
  { href: "/free-items", label: "Free Items", icon: Gift },
] as const;

export function SellerSidebar({
  inProgressOrderCount = 0,
  activeDisputesCount = null,
  visibleReviewsCount = null,
  onNavigate,
}: SellerSidebarProps) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Brand Header */}
      <div className="flex shrink-0 items-center gap-3 border-b border-[#F0EEF3] px-2 pt-0.5 pb-2.5">
        <Link
          href="/seller"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
        >
          <Image
            src="/images/logo/buyu-logo.png"
            alt="Buy-U"
            width={30}
            height={30}
            priority
            className="h-7 w-7 shrink-0 object-contain select-none"
          />
          <div className="leading-tight">
            <span className="block text-[16px] font-bold tracking-[-0.02em] text-[#4E2A84]">
              Buy-U
            </span>
            <span className="block text-[11px] font-medium text-[#6B6779]">
              Seller Hub
            </span>
          </div>
        </Link>
      </div>

      {/* Navigation Body */}
      <div className="mt-2.5 min-h-0 flex-1 space-y-2.5">
        {/* Seller Workspace Group */}
        <nav aria-label="Seller workspace navigation">
          <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#7A7589]">
            Seller Workspace
          </p>
          <ul className="space-y-0.5">
            {WORKSPACE_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const badgeCount =
                item.href === "/seller/orders"
                  ? inProgressOrderCount
                  : item.href === "/seller/disputes"
                    ? activeDisputesCount
                    : item.href === "/seller/reviews"
                      ? visibleReviewsCount
                      : null;
              const showBadge = typeof badgeCount === "number" && badgeCount > 0;

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={`bu-press flex h-[34px] items-center justify-between rounded-xl px-3 text-[13px] transition-colors duration-150 ${
                      isActive
                        ? "bg-[#4E2A84] font-semibold text-white shadow-[0_4px_12px_rgba(78,42,132,0.22)]"
                        : "font-medium text-[#4A4656] hover:bg-[#F5F3FA] hover:text-[#14121A]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          isActive ? "text-white" : "text-[#6B6779]"
                        }`}
                        strokeWidth={1.85}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>

                    {showBadge ? (
                      <span
                        className={`tabular-price ml-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-[#EDE5F6] text-[#4E2A84]"
                        }`}
                      >
                        {badgeCount > 99 ? "99+" : badgeCount}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Explore Buy-U Public Group (same browser tab) */}
        <nav
          aria-label="Explore Buy-U"
          className="border-t border-[#F0EEF3] pt-2.5"
        >
          <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#7A7589]">
            Explore Buy-U
          </p>
          <ul className="space-y-0.5">
            {EXPLORE_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className="bu-press group flex h-[32px] items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[#4A4656] transition-colors duration-150 hover:bg-[#F5F3FA] hover:text-[#14121A]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className="h-[16px] w-[16px] shrink-0 text-[#6B6779] group-hover:text-[#4E2A84]"
                        strokeWidth={1.85}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </span>
                    <ExternalLink
                      className="h-3.5 w-3.5 text-[#9B96A8] transition-colors group-hover:text-[#4E2A84]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      {/* Bottom Action Panel: Grow your business */}
      <div className="mt-2.5 shrink-0 rounded-[16px] bg-[#EDE5F6]/85 p-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/90 text-[#4E2A84] shadow-xs">
            <Store className="h-[15px] w-[15px]" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <h2 className="text-[13px] font-semibold text-[#14121A]">
            Grow your business
          </h2>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-[#4A4656]">
          Share your products and skills with the campus community.
        </p>
        <Link
          href="/sell"
          onClick={onNavigate}
          className="bu-press mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#4E2A84] px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-[0_3px_10px_rgba(78,42,132,0.22)] transition-colors duration-150 hover:bg-[#381C63]"
        >
          <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          <span>Create Listing</span>
        </Link>
      </div>
    </div>
  );
}
