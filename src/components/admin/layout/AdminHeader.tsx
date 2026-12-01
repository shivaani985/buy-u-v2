"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  ChevronDown,
  ExternalLink,
  LogOut,
  Menu,
  User,
} from "lucide-react";
import { signOutAdminAction } from "@/app/auth/actions";
import { getAdminBreadcrumbLabel } from "@/components/admin/layout/admin-nav";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { memberAvatarSrc } from "@/lib/member-avatar";
import {
  NOTIFICATION_COUNTS_EVENT,
  NOTIFICATIONS_READ_EVENT,
} from "@/lib/notifications";
import type { AuthSessionSummary } from "@/types/marketplace";

interface AdminHeaderProps {
  session: AuthSessionSummary;
  unreadNotificationCount: number;
  onOpenMobileMenu: () => void;
}

export function AdminHeader({
  session,
  unreadNotificationCount,
  onOpenMobileMenu,
}: AdminHeaderProps) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [liveNotifOverride, setLiveNotifOverride] = useState<{
    userId: string;
    count: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const userId = session.profile?.id ?? null;
  const effectiveNotifCount =
    liveNotifOverride && liveNotifOverride.userId === userId
      ? liveNotifOverride.count
      : unreadNotificationCount;

  useEffect(() => {
    if (!userId) return;
    function onCounts(e: Event) {
      const detail = (e as CustomEvent<{ userId?: string; unreadCount?: number }>).detail;
      if (detail && detail.userId === userId && typeof detail.unreadCount === "number") {
        setLiveNotifOverride({ userId, count: Math.max(0, detail.unreadCount) });
      }
    }
    function onRead(e: Event) {
      const detail = (e as CustomEvent<{ unreadCount?: number }>).detail;
      if (detail && typeof detail.unreadCount === "number" && userId) {
        setLiveNotifOverride({ userId, count: Math.max(0, detail.unreadCount) });
      }
    }
    window.addEventListener(NOTIFICATION_COUNTS_EVENT, onCounts);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    return () => {
      window.removeEventListener(NOTIFICATION_COUNTS_EVENT, onCounts);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    };
  }, [userId]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [menuOpen]);

  const breadcrumb = getAdminBreadcrumbLabel(pathname);
  const displayName =
    session.profile?.display_name?.trim() ||
    session.profile?.full_name?.trim() ||
    "Admin";
  const avatarSrc =
    session.profile && session.isAuthenticated
      ? memberAvatarSrc(session.profile.id, session.profile.avatar_url)
      : null;

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#E2E0EB] bg-white/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
      {/* Left: Mobile Drawer Toggle + Breadcrumb */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open admin navigation menu"
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E0EB] bg-white text-[#14121A] transition-colors duration-150 hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] lg:hidden"
        >
          <Menu className="h-4.5 w-4.5" aria-hidden="true" />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13.5px]">
          <Link
            href="/admin"
            className="font-medium text-[#6B6779] transition-colors hover:text-[#4E2A84]"
          >
            Admin
          </Link>
          <span aria-hidden="true" className="text-[#B8B4C6]">
            /
          </span>
          <span className="truncate font-semibold text-[#14121A]">{breadcrumb}</span>
        </nav>
      </div>

      {/* Right: Notification Bell + Administrator Account Menu */}
      <div className="flex items-center gap-2 sm:gap-3">
        <Link
          href="/notifications"
          aria-label={
            effectiveNotifCount > 0
              ? `Notifications (${effectiveNotifCount} unread)`
              : "Notifications"
          }
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4A4656] transition-colors duration-150 hover:bg-[#F5F3FA] hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
        >
          <Bell className="h-[19px] w-[19px]" aria-hidden="true" />
          {effectiveNotifCount > 0 ? (
            <span className="tabular-nums absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4E2A84] px-1 text-[10px] font-bold text-white shadow-sm">
              {effectiveNotifCount > 99 ? "99+" : effectiveNotifCount}
            </span>
          ) : null}
        </Link>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
          >
            <MemberAvatar name={displayName} src={avatarSrc} className="h-8 w-8 text-xs" />
            <div className="hidden min-w-0 sm:block">
              <p className="max-w-[140px] truncate text-[13px] font-semibold leading-tight text-[#14121A]">
                {displayName}
              </p>
              <p className="text-[11px] font-medium leading-tight text-[#6B6779]">
                System Administrator
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[#6B6779] transition-transform duration-150 ${
                menuOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-56 rounded-2xl border border-[#E2E0EB] bg-white p-1.5 shadow-[0_12px_32px_rgba(20,18,26,0.12)]"
            >
              <div className="border-b border-[#F0EEF3] px-3 py-2 sm:hidden">
                <p className="truncate text-xs font-bold text-[#14121A]">{displayName}</p>
                <p className="text-[11px] text-[#6B6779]">System Administrator</p>
              </div>
              <Link
                href="/account"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
              >
                <User className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                <span>My Account</span>
              </Link>
              <Link
                href="/notifications"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
              >
                <span className="flex items-center gap-2.5">
                  <Bell className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                  <span>Notifications</span>
                </span>
                {effectiveNotifCount > 0 ? (
                  <span className="tabular-nums rounded-full bg-[#EDE5F6] px-2 py-0.5 text-[11px] font-bold text-[#4E2A84]">
                    {effectiveNotifCount}
                  </span>
                ) : null}
              </Link>
              <Link
                href="/"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#14121A] hover:bg-[#F5F3FA] hover:text-[#4E2A84]"
              >
                <ExternalLink className="h-4 w-4 text-[#6B6779]" aria-hidden="true" />
                <span>Public Marketplace</span>
              </Link>
              <div className="mt-1 border-t border-[#F0EEF3] pt-1">
                <form action={signOutAdminAction}>
                  <button
                    type="submit"
                    role="menuitem"
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-[#B42318] hover:bg-[#FEF2F2]"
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
    </header>
  );
}
