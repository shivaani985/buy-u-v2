"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Banknote,
  ChartNoAxesCombined,
  ClipboardList,
  CreditCard,
  Flag,
  Gift,
  Layers,
  LayoutDashboard,
  LogOut,
  Package,
  Receipt,
  ShieldAlert,
  Star,
  Users,
  Wallet,
} from "lucide-react";
import { signOutAdminAction } from "@/app/auth/actions";
import {
  ADMIN_NAV_GROUPS,
  isAdminNavItemActive,
  type AdminNavCounterKey,
  type AdminNavItem,
} from "@/components/admin/layout/admin-nav";

const ICONS: Record<AdminNavItem["icon"], React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  ChartNoAxesCombined,
  Users,
  Package,
  Gift,
  Star,
  Flag,
  ShieldAlert,
  Wallet,
  CreditCard,
  Receipt,
  Banknote,
  Layers,
  ClipboardList,
};

export interface AdminSidebarCounters {
  openReports: number | null;
  activeDisputes: number | null;
}

// UI: ADMIN SIDEBAR — Left navigation drawer and module links for the Admin Console (/admin/*)
export function AdminSidebar({
  counters,
  onNavigate,
}: {
  counters: AdminSidebarCounters;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  function renderBadge(key?: AdminNavCounterKey) {
    if (!key) return null;
    const value = counters[key];
    if (value === null) {
      return (
        <span
          title="Count unavailable"
          aria-label="Count unavailable"
          className="ml-auto rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white/75"
        >
          —
        </span>
      );
    }
    if (value <= 0) return null;
    return (
      <span className="tabular-nums ml-auto rounded-full bg-[#FEF3E6] px-2 py-0.5 text-[10.5px] font-bold text-[#B54708]">
        {value > 99 ? "99+" : value}
      </span>
    );
  }

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#381C63] via-[#432175] to-[#2D1450] text-white">
      {/* Brand header */}
      <div className="flex items-center gap-3 px-5 pb-3 pt-4">
        <Link
          href="/admin"
          onClick={onNavigate}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/95 p-1.5 shadow-sm transition-transform duration-150 hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          aria-label="Buy-U Admin Console Home"
        >
          <Image
            src="/images/logo/buyu-logo.png"
            alt="Buy-U"
            width={36}
            height={40}
            className="h-6 w-auto object-contain select-none"
          />
        </Link>
        <div className="min-w-0">
          <p className="truncate text-[16px] font-bold leading-tight tracking-[-0.02em] text-white">
            Buy-U
          </p>
          <p className="truncate text-[11px] font-medium text-white/70">
            Admin Console
          </p>
        </div>
      </div>

      {/* Grouped navigation — fits without scrolling on standard viewports; hides native scrollbar on short screens */}
      <nav
        aria-label="Administrator navigation"
        className="flex-1 space-y-3 overflow-y-auto px-3 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.heading}>
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/50">
              {group.heading}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = ICONS[item.icon];
                const active = isAdminNavItemActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={`group flex min-h-[32px] items-center gap-2.5 rounded-xl px-3 py-1.5 text-[13px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                        active
                          ? "bg-white/20 font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                          : "font-medium text-white/82 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-white" : "text-white/75 group-hover:text-white"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                      {renderBadge(item.counterKey)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Pinned Sign Out */}
      <div className="border-t border-white/12 px-3 py-2.5">
        <form action={signOutAdminAction}>
          <button
            type="submit"
            className="flex min-h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-1.5 text-left text-[13px] font-semibold text-white/85 transition-colors duration-150 hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <LogOut className="h-4 w-4 shrink-0 text-white/75" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </form>
      </div>
    </div>
  );
}
