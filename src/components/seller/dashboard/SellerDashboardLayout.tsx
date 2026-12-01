"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { SellerDashboardHeader } from "@/components/seller/dashboard/SellerDashboardHeader";
import { SellerSidebar } from "@/components/seller/dashboard/SellerSidebar";
import type { AuthSessionSummary } from "@/types/marketplace";

interface SellerDashboardLayoutProps {
  session: AuthSessionSummary;
  cartCount: number;
  unreadMessageCount: number;
  unreadNotificationCount: number;
  inProgressOrderCount: number;
  activeDisputesCount?: number | null;
  visibleReviewsCount?: number | null;
  children: React.ReactNode;
}

export function SellerDashboardLayout({
  session,
  cartCount,
  unreadMessageCount,
  unreadNotificationCount,
  inProgressOrderCount,
  activeDisputesCount = null,
  visibleReviewsCount = null,
  children,
}: SellerDashboardLayoutProps) {
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileDrawerOpen]);

  return (
    <div className="min-h-screen bg-[#F7F7F9]">
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px] gap-4 p-3 sm:p-4 lg:gap-5 lg:p-5">
        {/* Desktop Floating Rounded Sidebar */}
        <aside
          aria-label="Seller Hub sidebar"
          className="hidden lg:block lg:w-[248px] lg:shrink-0"
        >
          <div className="sticky top-3 flex h-[calc(100vh-1.5rem)] flex-col overflow-hidden rounded-[22px] border border-[#E2E0EB]/80 bg-white p-3.5 shadow-[0_4px_20px_rgba(20,18,26,0.05)]">
            <SellerSidebar
              inProgressOrderCount={inProgressOrderCount}
              activeDisputesCount={activeDisputesCount}
              visibleReviewsCount={visibleReviewsCount}
            />
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <div className="flex min-w-0 flex-1 flex-col">
          <SellerDashboardHeader
            session={session}
            cartCount={cartCount}
            unreadMessageCount={unreadMessageCount}
            unreadNotificationCount={unreadNotificationCount}
            onOpenMobileMenu={() => setMobileDrawerOpen(true)}
          />

          <div className="flex-1">{children}</div>
        </div>
      </div>

      {/* Accessible Tablet / Mobile Sidebar Drawer */}
      {mobileDrawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Seller Hub navigation"
        >
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={() => setMobileDrawerOpen(false)}
            className="anim-backdrop-in fixed inset-0 bg-[#14121A]/35 backdrop-blur-[2px]"
          />
          <div className="bu-drawer-in relative z-10 flex h-full w-[min(288px,86vw)] flex-col bg-white p-4 shadow-[0_12px_40px_rgba(20,18,26,0.18)]">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="bu-press absolute top-3.5 right-3.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#4A4656] hover:bg-[#F5F3FA]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <SellerSidebar
              inProgressOrderCount={inProgressOrderCount}
              activeDisputesCount={activeDisputesCount}
              visibleReviewsCount={visibleReviewsCount}
              onNavigate={() => setMobileDrawerOpen(false)}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
