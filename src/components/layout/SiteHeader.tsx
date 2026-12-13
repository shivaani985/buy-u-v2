"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  Bell,
  ChevronDown,
  ChevronRight,
  Gift,
  Heart,
  HeartHandshake,
  Home,
  LogOut,
  Menu,
  MessageCircle,
  Package,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  User,
  X,
} from "lucide-react";
import { signOutAction } from "@/app/auth/actions";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { memberAvatarSrc } from "@/lib/member-avatar";
import { NOTIFICATION_COUNTS_EVENT, NOTIFICATIONS_READ_EVENT } from "@/lib/notifications";
import type { AuthSessionSummary } from "@/types/marketplace";

interface SiteHeaderProps {
  session: AuthSessionSummary;
  cartCount?: number;
  unreadMessageCount?: number;
  unreadNotificationCount?: number;
}

// UI: NAVBAR LOGO & LINKS — Global member header bar (affects all signed-in pages)
export function SiteHeader({
  session,
  cartCount = 0,
  unreadMessageCount = 0,
  unreadNotificationCount = 0,
}: SiteHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [liveCartDelta, setLiveCartDelta] = useState(0);
  const [liveUnreadOverride, setLiveUnreadOverride] = useState<number | null>(
    null
  );
  const [liveNotifOverride, setLiveNotifOverride] = useState<{ userId: string; count: number } | null>(
    null
  );
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const [accountMenuPath, setAccountMenuPath] = useState<string | null>(null);
  const [heroSearchVisible, setHeroSearchVisible] = useState(true);
  const menuRef = useRef<HTMLDivElement>(null);

  const isHomeRoute = pathname === "/";
  const hideNavbarSearch = isHomeRoute && heroSearchVisible;

  // Hide duplicate navbar search while the Homepage hero search is in viewport
  useEffect(() => {
    if (!isHomeRoute) return;

    const target = document.getElementById("home-hero-search");
    if (!target || typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => setHeroSearchVisible(false));
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setHeroSearchVisible(entry.isIntersecting);
        }
      },
      { threshold: 0.1, rootMargin: "-76px 0px 0px 0px" }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [isHomeRoute]);

  function handleFocusHeroSearch() {
    const input = document.getElementById(
      "home-hero-search-input"
    ) as HTMLInputElement | null;
    if (input) {
      input.scrollIntoView({ behavior: "smooth", block: "center" });
      input.focus({ preventScroll: true });
    }
  }

  // Reset optimistic cart delta whenever server cartCount refreshes
  const prevCartCountRef = useRef(cartCount);
  useEffect(() => {
    if (prevCartCountRef.current !== cartCount) {
      prevCartCountRef.current = cartCount;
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
    window.addEventListener("buyu:cart-updated", handleCartUpdated);
    return () => {
      window.removeEventListener("buyu:cart-updated", handleCartUpdated);
    };
  }, [cartCount]);

  const effectiveCartCount = Math.max(0, cartCount + liveCartDelta);
  const effectiveUnreadCount =
    liveUnreadOverride !== null ? liveUnreadOverride : unreadMessageCount;
  const authUserId = session.isAuthenticated ? session.profile?.id ?? null : null;
  const effectiveNotifCount =
    liveNotifOverride?.userId === authUserId ? liveNotifOverride.count : unreadNotificationCount;

  // Live navbar Messages badge sync via local events + authenticated Realtime notifications
  useEffect(() => {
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
    window.addEventListener("buyu:unread-messages", handleUnreadEvent);
    return () => {
      window.removeEventListener("buyu:unread-messages", handleUnreadEvent);
    };
  }, [unreadMessageCount]);

  useEffect(() => {
    if (!authUserId) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    let disposed = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refreshUnreadCount() {
      if (!supabase || !authUserId || disposed) return;
      const current = ++request;
      const [msgRes, allRes] = await Promise.all([
        supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", authUserId)
          .is("read_at", null)
          .in("kind", ["new_message", "message"]),
        supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", authUserId)
          .is("read_at", null),
      ]);
      if (disposed || current !== request) return;
      if (!msgRes.error && typeof msgRes.count === "number") {
        setLiveUnreadOverride(Math.max(0, msgRes.count));
      }
      if (!allRes.error && typeof allRes.count === "number") {
        setLiveNotifOverride({ userId: authUserId, count: allRes.count });
        window.dispatchEvent(new CustomEvent(NOTIFICATION_COUNTS_EVENT, {
          detail: { userId: authUserId, count: allRes.count, messages: msgRes.count },
        }));
      }
    }

    function invalidate() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshUnreadCount().catch(() => undefined);
        if (window.location.pathname === "/notifications") router.refresh();
      }, 75);
    }

    function syncOtherTab(event: StorageEvent) {
      if (event.key === NOTIFICATIONS_READ_EVENT) invalidate();
    }

    async function subscribeNavbarUnread() {
      if (!supabase || !authUserId) return;
      const {
        data: { session: clientSession },
      } = await supabase.auth.getSession();
      if (disposed || clientSession?.user.id !== authUserId) return;
      if (clientSession.access_token) supabase.realtime.setAuth(clientSession.access_token);

      channel = supabase
        .channel(`navbar-unread-${authUserId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${authUserId}`,
          },
          invalidate
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") invalidate();
        });
    }

    void subscribeNavbarUnread().catch(() => undefined);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, invalidate);
    window.addEventListener("storage", syncOtherTab);
    window.addEventListener("focus", invalidate);
    window.addEventListener("online", invalidate);

    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, invalidate);
      window.removeEventListener("storage", syncOtherTab);
      window.removeEventListener("focus", invalidate);
      window.removeEventListener("online", invalidate);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [authUserId, router]);

  const mobileOpen = mobileOpenPath === pathname;
  const accountMenuOpen = accountMenuPath === pathname;
  const setMobileOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setMobileOpenPath((prev) => {
      const curr = prev === pathname;
      const val = typeof next === "function" ? next(curr) : next;
      return val ? pathname : null;
    });
  };
  const setAccountMenuOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setAccountMenuPath((prev) => {
      const curr = prev === pathname;
      const val = typeof next === "function" ? next(curr) : next;
      return val ? pathname : null;
    });
  };

  const role = (session.profile?.university_role ?? "").toLowerCase();
  const status = (session.profile?.status ?? "").toLowerCase();
  const isStaff = session.isAuthenticated && role === "staff";
  const canViewRewards = session.isActiveMember && (role === "student" || role === "staff");
  const isEligibleStudent =
    session.isAuthenticated &&
    session.isEmailVerified &&
    role === "student" &&
    status === "active";

  const isSellerWorkspaceRoute =
    pathname === "/seller" ||
    pathname.startsWith("/seller/") ||
    pathname === "/sell" ||
    pathname.startsWith("/sell/");
  const displayName =
    session.profile?.display_name ||
    session.email?.split("@")[0] ||
    "Account";
  const avatarSrc = session.profile && session.isAuthenticated
    ? memberAvatarSrc(session.profile.id, session.profile.avatar_url)
    : null;

  const sellerHubHref = isEligibleStudent
    ? "/seller"
    : session.isAuthenticated
      ? "/seller"
      : "/login?next=%2Fseller";

  const navLinks = [
    { href: "/", label: "Home" },
    { href: "/marketplace", label: "Marketplace" },
    { href: "/free-items", label: "Free Items" },
    ...(!isStaff
      ? [
          {
            href: sellerHubHref,
            label: "Seller Hub",
            title: isEligibleStudent
              ? "Open your Seller Hub and manage campus listings"
              : "Sign in with a verified UMS student email to sell",
          },
        ]
      : []),
  ];

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setAccountMenuPath(null);
        setMobileOpenPath(null);
      }
    }
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuPath(null);
      }
    }
    if (accountMenuOpen || mobileOpen) {
      window.addEventListener("keydown", handleKeyDown);
      if (accountMenuOpen) {
        document.addEventListener("mousedown", handleClickOutside);
      }
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [accountMenuOpen, mobileOpen]);

  function handleSearchSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    const target = trimmed
      ? `/marketplace?q=${encodeURIComponent(trimmed)}`
      : "/marketplace";
    setMobileOpen(false);
    router.push(target);
  }

  const isAdminWorkspaceRoute =
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    pathname !== "/admin/login";

  if ((!session.isAuthenticated && isHomeRoute) || (isEligibleStudent && isSellerWorkspaceRoute) || (session.isActiveAdmin && isAdminWorkspaceRoute)) {
    return null;
  }

  return (
    <header className="sticky top-0 z-40 px-3 pt-2.5 pb-1 sm:px-5 lg:px-6 pointer-events-none">
      <div className="pointer-events-auto mx-auto flex h-[62px] w-full max-w-[1440px] items-center justify-between gap-2.5 rounded-[18px] border border-[#E2E0EB]/80 bg-white/95 px-4 shadow-[0_4px_20px_rgba(20,18,26,0.06)] backdrop-blur-md lg:h-[66px] lg:gap-4 lg:px-5">
        {/* Left: Official Buy-U Logo + Divider + Primary Navigation */}
        <div className="flex min-w-0 items-center gap-2 lg:gap-3.5">
          <Link
            href="/"
            className="bu-press flex shrink-0 items-center rounded-lg py-1 pr-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
            aria-label="Buy-U — UMS Student Marketplace Home"
          >
            <Image
              src="/images/logo/buyu-logo-horizontal.png"
              alt="Buy-U"
              width={116}
              height={36}
              className="h-[30px] w-auto object-contain select-none sm:h-[32px]"
              priority
            />
          </Link>

          <span
            className="hidden h-6 w-px shrink-0 bg-[#E2E0EB] lg:block"
            aria-hidden="true"
          />

          {/* Primary Navigation (Desktop) */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-1 lg:flex"
          >
            {navLinks.map((link) => {
              const isHomeActive = link.href === "/" && pathname === "/";
              const isMarketActive =
                link.href === "/marketplace" &&
                (pathname === "/marketplace" || pathname === "/services");
              const isFreeActive =
                link.href === "/free-items" &&
                pathname.startsWith("/free-items");
              const isSellerActive =
                link.label === "Seller Hub" &&
                (pathname.startsWith("/seller") || pathname === "/sell");
              const isActive =
                isHomeActive || isMarketActive || isFreeActive || isSellerActive;
              return (
                <Link
                  key={link.label}
                  href={link.href}
                  title={link.title}
                  aria-current={isActive ? "page" : undefined}
                  className={`bu-press whitespace-nowrap rounded-full px-3.5 py-1.5 text-[14px] transition-colors ${
                    isActive
                      ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                      : "font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            {session.isActiveAdmin ? (
              <Link
                href="/admin"
                aria-current={pathname.startsWith("/admin") ? "page" : undefined}
                className={`bu-press inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[13.5px] font-semibold transition-colors ${
                  pathname.startsWith("/admin")
                    ? "bg-[#EDE5F6] text-[#4E2A84]"
                    : "text-[#4E2A84] hover:bg-[#F5F3FA]"
                }`}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Admin</span>
              </Link>
            ) : null}
          </nav>
        </div>

        {/* Center-Right: Rounded Pill Search Bar (hidden on Homepage while hero search is visible to avoid duplicate bars without layout shift) */}
        <div className="hidden flex-1 items-center justify-end md:flex">
          <form
            onSubmit={handleSearchSubmit}
            role="search"
            aria-label="Search campus marketplace"
            aria-hidden={hideNavbarSearch}
            className={`flex h-10 min-w-[160px] w-full max-w-[380px] items-center rounded-full border border-transparent bg-[#F0EEF3] px-3.5 transition-[opacity,transform,border-color,background-color] duration-200 ease-out focus-within:border-[#4E2A84]/35 focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgba(78,42,132,0.08)] ${
              hideNavbarSearch
                ? "pointer-events-none scale-[0.98] opacity-0"
                : "scale-100 opacity-100"
            }`}
          >
            <button
              type="submit"
              tabIndex={hideNavbarSearch ? -1 : 0}
              aria-label="Submit search"
              className="mr-2 flex shrink-0 cursor-pointer items-center justify-center text-[#5A5568] transition-colors hover:text-[#4E2A84]"
            >
              <Search className="h-[17px] w-[17px]" aria-hidden="true" />
            </button>
            <label htmlFor="header-search" className="sr-only">
              Search for items, services, or student businesses
            </label>
            <input
              id="header-search"
              type="search"
              tabIndex={hideNavbarSearch ? -1 : 0}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search for items, services, or student businesses..."
              className="w-full bg-transparent text-[13.5px] text-[#14121A] placeholder:text-[#767185] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery ? (
              <button
                type="button"
                tabIndex={hideNavbarSearch ? -1 : 0}
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="ml-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6B6779] hover:bg-[#E2E0EB] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </form>

          {hideNavbarSearch ? (
            <button
              type="button"
              onClick={handleFocusHeroSearch}
              title="Jump to marketplace search"
              aria-label="Focus marketplace search"
              className="bu-press ml-2 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#4A4656] transition-colors duration-150 hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            >
              <Search className="h-[18px] w-[18px]" strokeWidth={1.85} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Right: Utility Icons (Cart · Messages · Notifications · Profile) */}
        <div className="hidden items-center gap-1 lg:flex">
          {/* Shopping Cart with live count */}
          <Link
            href="/cart"
            title={
              effectiveCartCount > 0
                ? `Shopping Cart (${effectiveCartCount} items)`
                : "Shopping Cart"
            }
            aria-label={
              effectiveCartCount > 0
                ? `Shopping Cart, ${effectiveCartCount} items`
                : "Shopping Cart"
            }
            className={`bu-press relative flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              pathname === "/cart"
                ? "bg-[#EDE5F6] text-[#4E2A84]"
                : "text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            }`}
          >
            <ShoppingCart className="h-[19px] w-[19px]" strokeWidth={1.85} aria-hidden="true" />
            {effectiveCartCount > 0 ? (
              <span
                aria-hidden="true"
                className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white"
              >
                {effectiveCartCount > 99 ? "99+" : effectiveCartCount}
              </span>
            ) : null}
          </Link>

          {/* Messages */}
          <Link
            href="/messages"
            title={
              effectiveUnreadCount > 0
                ? `Messages (${effectiveUnreadCount} unread)`
                : "Messages"
            }
            aria-label={
              effectiveUnreadCount > 0
                ? `Messages, ${effectiveUnreadCount} unread`
                : "Messages"
            }
            className={`bu-press relative flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              pathname === "/messages"
                ? "bg-[#EDE5F6] text-[#4E2A84]"
                : "text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            }`}
          >
            <MessageCircle className="h-[19px] w-[19px]" strokeWidth={1.85} aria-hidden="true" />
            {effectiveUnreadCount > 0 ? (
              <span
                aria-hidden="true"
                className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white"
              >
                {effectiveUnreadCount > 99 ? "99+" : effectiveUnreadCount}
              </span>
            ) : null}
          </Link>

          {/* Notifications */}
          <Link
            href="/notifications"
            title={
              effectiveNotifCount > 0
                ? `Notifications (${effectiveNotifCount} unread)`
                : "Notifications"
            }
            aria-label={
              effectiveNotifCount > 0
                ? `Notifications, ${effectiveNotifCount} unread`
                : "Notifications"
            }
            className={`bu-press relative flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              pathname === "/notifications"
                ? "bg-[#EDE5F6] text-[#4E2A84]"
                : "text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
            }`}
          >
            <Bell className="h-[19px] w-[19px]" strokeWidth={1.85} aria-hidden="true" />
            {effectiveNotifCount > 0 ? (
              <span
                aria-hidden="true"
                className="tabular-price absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white"
              >
                {effectiveNotifCount > 99 ? "99+" : effectiveNotifCount}
              </span>
            ) : null}
          </Link>

          {/* Profile Menu or Sign In */}
          {session.isAuthenticated ? (
            <div className="relative ml-1" ref={menuRef}>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                aria-controls="account-dropdown-menu"
                aria-label={`Account menu for ${displayName}`}
                className="bu-press flex cursor-pointer items-center gap-1 rounded-full p-0.5 pr-1.5 text-[#4A4656] transition-colors hover:bg-[#F5F3FA]"
              >
                <MemberAvatar name={displayName} src={avatarSrc} className="size-8 text-xs" />
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#5A5568] transition-transform duration-150 ${
                    accountMenuOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {accountMenuOpen ? (
                <div
                  id="account-dropdown-menu"
                  role="menu"
                  aria-orientation="vertical"
                  className="bu-popover-in absolute right-0 top-full z-50 mt-2.5 w-64 origin-top-right rounded-2xl border border-[#E2E0EB] bg-white p-3 shadow-[0_12px_32px_rgba(20,18,26,0.10)]"
                >
                  <div className="flex items-center gap-3 border-b border-[#F0EEF3] px-1 pb-3">
                    <MemberAvatar name={displayName} src={avatarSrc} className="size-10 text-sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[#14121A]">
                        {displayName}
                      </p>
                      <p className="truncate text-xs text-[#6B6779]">
                        {session.email}
                      </p>
                      <span className="mt-1 inline-block rounded-full bg-[#EDE5F6] px-2 py-0.5 text-[10.5px] font-semibold text-[#4E2A84]">
                        {role === "student"
                          ? "Verified Student"
                          : role === "staff"
                            ? "UMS Staff"
                            : "Campus Member"}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-0.5 py-2">
                    <Link
                      href="/account"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                    >
                      <User className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                      <span>My Profile &amp; Overview</span>
                    </Link>

                    {canViewRewards && (
                      <Link
                        href="/rewards"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                      >
                        <Gift className="h-4 w-4 text-brand-purple" aria-hidden="true" />
                        <span>My Rewards</span>
                      </Link>
                    )}

                    {isEligibleStudent ? (
                      <Link
                        href="/seller"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                      >
                        <Store className="h-4 w-4 text-[#008386]" aria-hidden="true" />
                        <span>Seller Hub</span>
                      </Link>
                    ) : null}

                    <Link
                      href="/orders"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                    >
                      <Package className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
                      <span>My Orders</span>
                    </Link>

                    <Link
                      href="/favourites"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                    >
                      <Heart className="h-4 w-4 text-[#E11D48]" aria-hidden="true" />
                      <span>Favourites</span>
                    </Link>

                    <Link
                      href="/messages"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                    >
                      <span className="flex items-center gap-2.5">
                        <MessageCircle className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
                        <span>Messages</span>
                      </span>
                      {effectiveUnreadCount > 0 ? (
                        <span className="tabular-price rounded-full bg-[#EDE5F6] px-2 py-0.5 text-xs font-semibold text-[#4E2A84]">
                          {effectiveUnreadCount}
                        </span>
                      ) : null}
                    </Link>

                    <Link
                      href="/notifications"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-sm font-medium text-[#14121A] transition-colors hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
                    >
                      <span className="flex items-center gap-2.5">
                        <Bell className="h-4 w-4 text-[#008386]" aria-hidden="true" />
                        <span>Notifications</span>
                      </span>
                      {effectiveNotifCount > 0 ? (
                        <span className="tabular-price rounded-full bg-[#EDE5F6] px-2 py-0.5 text-xs font-semibold text-[#4E2A84]">
                          {effectiveNotifCount > 99 ? "99+" : effectiveNotifCount}
                        </span>
                      ) : null}
                    </Link>

                    {session.isActiveAdmin ? (
                      <Link
                        href="/admin"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-semibold text-[#4E2A84] transition-colors hover:bg-[#F5F3FA]"
                      >
                        <ShieldCheck className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
                        <span>Admin Console</span>
                      </Link>
                    ) : null}
                  </div>

                  <div className="border-t border-[#F0EEF3] pt-2">
                    <form action={signOutAction}>
                      <button
                        type="submit"
                        role="menuitem"
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[#B42318] transition-colors hover:bg-[#FEF2F2]"
                      >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        <span>Sign Out</span>
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <Link
              href="/login"
              className="bu-press ml-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EDE5F6] px-3.5 text-[13.5px] font-semibold text-[#4E2A84] transition-colors hover:bg-[#4E2A84] hover:text-white"
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span>Sign In</span>
            </Link>
          )}
        </div>

        {/* Mobile Compact Actions (< lg) */}
        <div className="flex items-center gap-1.5 lg:hidden">
          <Link
            href="/cart"
            aria-label={
              effectiveCartCount > 0
                ? `Shopping Cart, ${effectiveCartCount} items`
                : "Shopping Cart"
            }
            className="bu-press relative flex h-10 w-10 items-center justify-center rounded-full text-[#14121A] hover:bg-[#F5F3FA]"
          >
            <ShoppingCart className="h-[19px] w-[19px]" aria-hidden="true" />
            {effectiveCartCount > 0 ? (
              <span
                aria-hidden="true"
                className="tabular-price absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold leading-none text-white"
              >
                {effectiveCartCount > 99 ? "99+" : effectiveCartCount}
              </span>
            ) : null}
          </Link>
          <Link
            href={session.isAuthenticated ? "/account" : "/login"}
            aria-label={session.isAuthenticated ? "Account" : "Sign In"}
            className="bu-press flex h-9 w-9 items-center justify-center rounded-full bg-[#EDE5F6] text-[#4E2A84]"
          >
            {session.isAuthenticated ? (
              <MemberAvatar name={displayName} src={avatarSrc} className="size-9 text-xs" />
            ) : (
              <User className="h-4 w-4" aria-hidden="true" />
            )}
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={
              mobileOpen ? "Close navigation menu" : "Open navigation menu"
            }
            className="bu-press flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white text-[#14121A] hover:bg-[#F7F7F9]"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* UI: MOBILE QUICK ACCESS GRID — Mobile drawer search, 3x2 shortcuts (My Orders, Favourites, Messages, Notifications, My Rewards, My Account) and Explore Buy-U links */}
      {mobileOpen ? (
        <div
          id="mobile-nav-drawer"
          className="bu-popover-in pointer-events-auto mx-auto mt-2 max-h-[calc(100dvh-5.5rem)] w-full max-w-[1440px] origin-top overflow-y-auto rounded-2xl border border-[#E2E0EB] bg-white p-4 shadow-[0_12px_32px_rgba(20,18,26,0.10)] lg:hidden"
        >
          <form
            onSubmit={handleSearchSubmit}
            role="search"
            aria-label="Mobile search campus marketplace"
            className="mb-3.5 flex h-11 items-center rounded-full bg-[#F0EEF3] px-3.5"
          >
            <Search className="mr-2 h-4 w-4 shrink-0 text-[#5A5568]" aria-hidden="true" />
            <input
              type="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Buy-U..."
              className="min-w-0 flex-1 bg-transparent text-sm text-[#14121A] placeholder:text-[#767185] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="ml-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6B6779] hover:bg-[#E2E0EB] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="submit"
              aria-label="Search Buy-U"
              className="bu-press ml-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#4E2A84] transition-colors hover:bg-[#EDE5F6]"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>

          <nav aria-label="Mobile primary" className="flex flex-col">
            {session.isAuthenticated ? (
              <>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#6B6779]">
                  Quick Access
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      href: "/orders",
                      label: "My Orders",
                      active: pathname.startsWith("/orders"),
                      icon: <Package className="h-[18px] w-[18px] text-[#4E2A84]" aria-hidden="true" />,
                      badge: 0,
                      show: true,
                    },
                    {
                      href: "/favourites",
                      label: "Favourites",
                      active: pathname.startsWith("/favourites"),
                      icon: <Heart className="h-[18px] w-[18px] text-[#E11D48]" aria-hidden="true" />,
                      badge: 0,
                      show: true,
                    },
                    {
                      href: "/messages",
                      label: "Messages",
                      active: pathname.startsWith("/messages"),
                      icon: <MessageCircle className="h-[18px] w-[18px] text-[#4E2A84]" aria-hidden="true" />,
                      badge: effectiveUnreadCount,
                      show: true,
                    },
                    {
                      href: "/notifications",
                      label: "Notifications",
                      active: pathname.startsWith("/notifications"),
                      icon: <Bell className="h-[18px] w-[18px] text-[#008386]" aria-hidden="true" />,
                      badge: effectiveNotifCount,
                      show: true,
                    },
                    {
                      href: "/rewards",
                      label: "My Rewards",
                      active: pathname.startsWith("/rewards"),
                      icon: <Gift className="h-[18px] w-[18px] text-[#4E2A84]" aria-hidden="true" />,
                      badge: 0,
                      show: canViewRewards,
                    },
                    {
                      href: "/account",
                      label: "My Account",
                      active: pathname.startsWith("/account"),
                      icon: <User className="h-[18px] w-[18px] text-[#4E2A84]" aria-hidden="true" />,
                      badge: 0,
                      show: true,
                    },
                  ]
                    .filter((item) => item.show)
                    .map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        aria-current={item.active ? "page" : undefined}
                        className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 py-2.5 text-center transition-colors ${
                          item.active
                            ? "border-[#D7C7EE] bg-[#EDE5F6] text-[#4E2A84]"
                            : "border-[#EAE7F2] bg-[#FAF9FC] text-[#14121A] hover:bg-[#F3EEFB]"
                        }`}
                      >
                        <span className="flex items-center justify-center gap-1">
                          {item.icon}
                          {item.badge > 0 ? (
                            <span className="tabular-price inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold text-white">
                              {item.badge > 99 ? "99+" : item.badge}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-[11.5px] font-semibold leading-tight">
                          {item.label}
                        </span>
                      </Link>
                    ))}
                </div>

                <div className="my-3 border-t border-[#F0EEF3]" />
              </>
            ) : null}

            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#6B6779]">
              Explore Buy-U
            </p>
            <div className="flex flex-col gap-1">
              {navLinks.map((link) => {
                const isActive =
                  (link.href === "/" && pathname === "/") ||
                  (link.href === "/marketplace" && pathname === "/marketplace") ||
                  (link.href === "/free-items" && pathname.startsWith("/free-items")) ||
                  (link.label === "Seller Hub" && pathname.startsWith("/seller"));
                const LinkIcon =
                  link.href === "/"
                    ? Home
                    : link.href === "/marketplace"
                      ? ShoppingBag
                      : link.href === "/free-items"
                        ? HeartHandshake
                        : Store;
                return (
                  <Link
                    key={link.label}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                        : "font-medium text-[#14121A] hover:bg-[#F5F3FA]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <LinkIcon className="h-[18px] w-[18px] shrink-0 text-[#4E2A84]" aria-hidden="true" />
                      <span>{link.label}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#8E889B]" aria-hidden="true" />
                  </Link>
                );
              })}

              {session.isActiveAdmin ? (
                <Link
                  href="/admin"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-[#EDE5F6]/70 px-3 py-2 text-sm font-semibold text-[#4E2A84]"
                >
                  <span className="flex items-center gap-2.5">
                    <ShieldCheck className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    <span>Admin Console</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#4E2A84]" aria-hidden="true" />
                </Link>
              ) : null}
            </div>

            <div className="mt-3 border-t border-[#F0EEF3] pt-2.5">
              {session.isAuthenticated ? (
                <form action={signOutAction}>
                  <button
                    type="submit"
                    className="flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[#B42318] transition-colors hover:bg-[#FEF2F2]"
                  >
                    <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </form>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/login"
                    onClick={() => setMobileOpen(false)}
                    className="bu-press rounded-xl bg-[#4E2A84] px-3 py-2.5 text-center text-sm font-semibold text-white"
                  >
                    Sign In
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileOpen(false)}
                    className="bu-press rounded-xl border border-[#E2E0EB] px-3 py-2.5 text-center text-sm font-semibold text-[#14121A]"
                  >
                    Register
                  </Link>
                </div>
              )}
            </div>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
