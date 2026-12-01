import { AdminWorkspaceShell } from "@/components/admin/layout/AdminWorkspaceShell";
import type { AdminSidebarCounters } from "@/components/admin/layout/AdminSidebar";
import { getHeaderCounters } from "@/lib/header-counts";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

async function getAdminSidebarCounters(): Promise<AdminSidebarCounters> {
  const service = getServerServiceClient();
  if (!service) {
    return { openReports: null, activeDisputes: null };
  }
  const [reportsRes, disputesRes] = await Promise.all([
    service
      .from("reports")
      .select("id", { count: "exact", head: true })
      .in("status", ["submitted", "under_review"]),
    service
      .from("order_disputes")
      .select("id", { count: "exact", head: true })
      .in("status", ["open", "under_review"]),
  ]);
  return {
    openReports: reportsRes.error ? null : (reportsRes.count ?? 0),
    activeDisputes: disputesRes.error ? null : (disputesRes.count ?? 0),
  };
}

export default async function AdminRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSessionSummary();

  // Keep /admin/login and unauthorized fallback views outside the authenticated shell
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return <>{children}</>;
  }

  const [headerCounters, sidebarCounters] = await Promise.all([
    getHeaderCounters(session),
    getAdminSidebarCounters(),
  ]);

  return (
    <AdminWorkspaceShell
      session={session}
      unreadNotificationCount={headerCounters.unreadNotificationCount}
      counters={sidebarCounters}
    >
      {children}
    </AdminWorkspaceShell>
  );
}
