"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { AdminHeader } from "@/components/admin/layout/AdminHeader";
import {
  AdminSidebar,
  type AdminSidebarCounters,
} from "@/components/admin/layout/AdminSidebar";
import type { AuthSessionSummary } from "@/types/marketplace";

interface AdminWorkspaceShellProps {
  session: AuthSessionSummary;
  unreadNotificationCount: number;
  counters: AdminSidebarCounters;
  children: React.ReactNode;
}

export function AdminWorkspaceShell({
  session,
  unreadNotificationCount,
  counters,
  children,
}: AdminWorkspaceShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="flex min-h-screen w-full bg-[#F7F7F9] text-[#14121A]">
      {/* Persistent Desktop Deep-Purple Sidebar */}
      <aside
        aria-label="Buy-U Admin Console Sidebar"
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[252px] lg:shrink-0 lg:flex-col lg:overflow-hidden lg:shadow-[4px_0_24px_rgba(56,28,99,0.12)]"
      >
        <AdminSidebar counters={counters} />
      </aside>

      {/* Main Workspace Area */}
      <div className="flex min-w-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top,_rgba(237,229,246,0.55)_0%,_rgba(247,247,249,0)_52%)]">
        <AdminHeader
          session={session}
          unreadNotificationCount={unreadNotificationCount}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />
        <div className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </div>
      </div>

      {/* Responsive Tablet / Mobile Drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation menu"
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-[#14121A]/45 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none"
          />
          <div className="relative z-10 flex h-full w-[min(276px,84vw)] flex-col overflow-hidden shadow-[0_12px_40px_rgba(20,18,26,0.28)]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation drawer"
              className="absolute right-3 top-4 z-20 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/12 text-white transition-colors hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <AdminSidebar counters={counters} onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
