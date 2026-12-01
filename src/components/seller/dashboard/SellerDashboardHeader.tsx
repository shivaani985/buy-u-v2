"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  MessageCircle,
  Package,
  Plus,
  ShieldCheck,
  ShoppingCart,
  User,
} from "lucide-react";
import { signOutAction } from "@/app/auth/actions";
import type { AuthSessionSummary } from "@/types/marketplace";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { memberAvatarSrc } from "@/lib/member-avatar";
import { NOTIFICATION_COUNTS_EVENT, NOTIFICATIONS_READ_EVENT } from "@/lib/notifications";

interface SellerDashboardHeaderProps {
  session: AuthSessionSummary;
  cartCount: number;
  unreadMessageCount: number;
  unreadNotificationCount: number;
  onOpenMobileMenu: () => void;
}

function getHeaderCopy(pathname: string): { title: string; subtitle: string } {
  if (pathname === "/seller") {
    return {
      title: "Business overview",
      subtitle: "Manage your campus business at a glance.",
    };
  }
  if (pathname.startsWith("/seller/listings")) {
    return {
      title: "My Listings",
      subtitle: "Manage your products, services and inventory.",
    };
  }
  if (pathname === "/seller/orders") {
    return {
      title: "Seller Orders",
      subtitle:
        "Manage customer purchases, verify completion PINs, and track campus fulfilment.",
    };
  }
  if (pathname.startsWith("/seller/orders/")) {
    return {
      title: "",
      subtitle: "",
    };
  }
  if (pathname.startsWith("/seller/analytics")) {
    return {
      title: "Seller Analytics",
      subtitle: "Understand your sales, earnings and listing performance.",
    };
  }
  if (pathname.startsWith("/seller/disputes")) {
    return {
      title: "Seller Disputes",
      subtitle:
        "Track disputes reported by buyers or sellers, share private evidence when a response is needed, and follow financial settlement.",
    };
  }
  if (pathname.startsWith("/seller/reviews")) {
    return {
      title: "Reviews",
      subtitle: "View verified buyer ratings and respond publicly to reviews.",
    };
  }
  if (pathname.startsWith("/seller/withdrawals")) {
    return {
      title: "Earnings & Withdrawals",
      subtitle:
        "Review your available balance, settlement timeline, and withdrawal history.",
    };
  }
  if (pathname.startsWith("/seller/bank")) {
    return {
      title: "Bank Account",
      subtitle: "Manage your registered payout account for seller withdrawals.",
    };
  }
  if (pathname.startsWith("/seller/storefront")) {
    return {
      title: "Storefront",
      subtitle: "Customize your public UMS shop profile and availability.",
    };
  }
  if (pathname === "/sell") {
    return {
      title: "Create listing",
      subtitle: "Post a product, campus food item, or student service.",
    };
  }
  if (pathname.startsWith("/sell/")) {
    return {
      title: "Edit listing",
      subtitle: "Update listing details, variations, photos, and stock.",
    };
  }
  return {
    title: "Seller Hub",
    subtitle: "Manage your campus business at a glance.",
  };
}

export function SellerDashboardHeader({
  session,
  cartCount,
  unreadMessageCount,
  unreadNotificationCount,
  onOpenMobileMenu,
}: SellerDashboardHeaderProps) {
  const pathname = usePathname();
  const [accountOpen, setAccountOpen] = useState(false);
  const [liveCartDelta, setLiveCartDelta] = useState(0);
  const [liveUnreadOverride, setLiveUnreadOverride] = useState<number | null>(
    null
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const userId = session.profile?.id;
  const [liveNotifications, setLiveNotifications] = useState<{ userId: string; count: number } | null>(null);
  const effectiveNotificationCount = liveNotifications?.userId === userId && liveNotifications
    ? liveNotifications.count : unreadNotificationCount;

  useEffect(() => {
    function receiveCounts(event: Event) {
      const detail = (event as CustomEvent<{ userId: string; count: number; messages: number | null }>).detail;
      if (!detail || detail.userId !== userId) return;
      setLiveNotifications(detail);
      if (detail.messages !== null) setLiveUnreadOverride(detail.messages);
    }
    window.addEventListener(NOTIFICATION_COUNTS_EVENT, receiveCounts);
    window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
    return () => window.removeEventListener(NOTIFICATION_COUNTS_EVENT, receiveCounts);
  }, [userId]);

  const prevCartRef = useRef(cartCount);
  useEffect(() => {
    if (prevCartRef.current !== cartCount) {
      prevCartRef.current = cartCount;
      setLiveCartDelta(0);
    }
  }, [cartCount]);

  useEffect(() => {
    function handleCartUpdated(e: Event) {
      const detail = (e as CustomEvent<{ delta?: number; count?: number }>)
        .detail;
      if (typeof detail?.delta === "number") {
        setLiveCartDelta((prev) => Math.max(-cartCount, prev + detail.delta!));
      } else if (typeof detail?.count === "number") {
        setLiveCartDelta(Math.max(0, detail.count) - cartCount);
      }
    }
    function handleUnreadEvent(e: Event) {
      const detail = (e as CustomEvent<{ count?: number; delta?: number }>)
        .detail;
      if (typeof detail?.count === "number") {
        setLiveUnreadOverride(Math.max(0, detail.count));
      } else if (typeof detail?.delta === "number") {
        setLiveUnreadOverride((prev) =>
          Math.max(0, (prev ?? unreadMessageCount) + detail.delta!)
        );
      }
    }
    window.addEventListener("buyu:cart-updated", handleCartUpdated);
    window.addEventListener("buyu:unread-messages", handleUnreadEvent);
    return () => {
      window.removeEventListener("buyu:cart-updated", handleCartUpdated);
      window.removeEventListener("buyu:unread-messages", handleUnreadEvent);
    };
  }, [cartCount, unreadMessageCount]);

  useEffect(() => {
    if (!accountOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setAccountOpen(false);
    }
    function onClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [accountOpen]);

  const effectiveCartCount = Math.max(0, cartCount + liveCartDelta);
  const effectiveUnreadCount =
    liveUnreadOverride !== null ? liveUnreadOverride : unreadMessageCount;
  const displayName =
    session.profile?.display_name ||
    session.profile?.full_name ||
    session.email?.split("@")[0] ||
    "Seller";
  const avatarSrc = session.profile && session.isAuthenticated
    ? memberAvatarSrc(session.profile.id, session.profile.avatar_url)
    : null;

  const { title, subtitle } = getHeaderCopy(pathname);
  const showCreateCta = pathname.startsWith("/seller/listings");
  const hideHeading = !title;

  const utilBtnClass =
    "bu-press relative flex h-10 w-10 items-center justify-center rounded-full border border-[#E6E3EE] bg-white text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-colors duration-150 hover:border-[#4E2A84]/35 hover:text-[#4E2A84]";

  return (
    <header className={hideHeading ? "pb-2" : "space-y-3 pb-4"}>
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${
          hideHeading ? "min-h-[44px]" : "min-h-[64px]"
        }`}
      >
        {/* Left: Mobile Drawer Toggle + Page Heading */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open Seller Hub navigation"
            className="bu-press flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.04)] hover:border-[#4E2A84]/35 hover:text-[#4E2A84] lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>

          {!hideHeading ? (
            <div className="min-w-0">
              <h1 className="truncate text-[26px] font-bold leading-[1.15] tracking-[-0.025em] text-[#14121A] sm:text-[30px]">
                {title}
              </h1>
              <p className="mt-0.5 truncate text-[13.5px] text-[#5B5668]">
                {subtitle}
              </p>
            </div>
          ) : null}
        </div>

        {/* Right: Preserved Global Buyer/Member Utilities + Optional Page Primary CTA */}
        <div className="flex flex-col items-end gap-2.5">
          <div className="flex items-center gap-2">
        <Link
          href="/cart"
          aria-label={
            effectiveCartCount > 0
              ? `Shopping Cart, ${effectiveCartCount} items`
              : "Shopping Cart"
          }
          title="Shopping Cart"
          className={utilBtnClass}
        >
          <ShoppingCart
            className="h-[18px] w-[18px]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
          {effectiveCartCount > 0 ? (
            <span
              aria-hidden="true"
              className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[#F7F7F9]"
            >
              {effectiveCartCount > 99 ? "99+" : effectiveCartCount}
            </span>
          ) : null}
        </Link>

        <Link
          href="/messages"
          aria-label={
            effectiveUnreadCount > 0
              ? `Messages, ${effectiveUnreadCount} unread`
              : "Messages"
          }
          title="Messages"
          className={utilBtnClass}
        >
          <MessageCircle
            className="h-[18px] w-[18px]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
          {effectiveUnreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[#F7F7F9]"
            >
              {effectiveUnreadCount > 99 ? "99+" : effectiveUnreadCount}
            </span>
          ) : null}
        </Link>

        <Link
          href="/notifications"
          aria-label={
            effectiveNotificationCount > 0
              ? `Notifications, ${effectiveNotificationCount} unread`
              : "Notifications"
          }
          title="Notifications"
          className={utilBtnClass}
        >
          <Bell
            className="h-[18px] w-[18px]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
          {effectiveNotificationCount > 0 ? (
            <span
              aria-hidden="true"
              className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[#F7F7F9]"
            >
              {effectiveNotificationCount > 99 ? "99+" : effectiveNotificationCount}
            </span>
          ) : null}
        </Link>

        {/* Profile Avatar & Account Menu */}
        <div className="relative ml-0.5" ref={menuRef}>
          <button
            type="button"
            onClick={() => setAccountOpen((prev) => !prev)}
            aria-expanded={accountOpen}
            aria-haspopup="menu"
            aria-label={`Account menu for ${displayName}`}
            className="bu-press flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-[#E6E3EE] bg-white py-1 pr-2.5 pl-1 shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-colors duration-150 hover:border-[#4E2A84]/35"
          >
            <MemberAvatar name={displayName} src={avatarSrc} className="size-8 text-xs" />
            <ChevronDown
              className={`h-3.5 w-3.5 text-[#6B6779] transition-transform duration-150 ${
                accountOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {accountOpen ? (
            <div
              role="menu"
              className="anim-popover-in absolute right-0 z-50 mt-2 w-60 origin-top-right rounded-[18px] border border-[#E2E0EB] bg-white p-2 shadow-[0_12px_32px_rgba(20,18,26,0.12)]"
            >
              <div className="border-b border-[#F0EEF3] px-3 py-2.5">
                <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
                  {displayName}
                </p>
                {session.email ? (
                  <p className="truncate text-[12px] text-[#6B6779]">
                    {session.email}
                  </p>
                ) : null}
              </div>

              <div className="space-y-0.5 py-1.5">
                <Link
                  href="/account"
                  role="menuitem"
                  onClick={() => setAccountOpen(false)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                >
                  <User className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                  <span>Account Settings</span>
                </Link>
                <Link
                  href="/orders"
                  role="menuitem"
                  onClick={() => setAccountOpen(false)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                >
                  <Package className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                  <span>My Purchases</span>
                </Link>
                {session.isActiveAdmin ? (
                  <Link
                    href="/admin"
                    role="menuitem"
                    onClick={() => setAccountOpen(false)}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-semibold text-[#4E2A84] hover:bg-[#F5F3FA]"
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Admin Console</span>
                  </Link>
                ) : null}
              </div>

              <div className="border-t border-[#F0EEF3] pt-1.5">
                <form action={signOutAction}>
                  <button
                    type="submit"
                    role="menuitem"
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-[#B42318] hover:bg-[#FEF2F2]"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </form>
              </div>
            </div>
          ) : null}
        </div>
          </div>
          {showCreateCta ? (
            <Link
              href="/sell"
              className="bu-press inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-[13.5px] font-semibold text-white shadow-[0_4px_12px_rgba(78,42,132,0.22)] transition-colors duration-150 hover:bg-[#381C63]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              <span>Create Listing</span>
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  );
}
