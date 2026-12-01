import { SellerDashboardLayout } from "@/components/seller/dashboard/SellerDashboardLayout";
import { getHeaderCounters } from "@/lib/header-counts";
import { getSellerSidebarCounters } from "@/lib/seller/overview-data";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export default async function SellerWorkspaceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <>{children}</>;
  }

  const [counters, sidebarCounters] = await Promise.all([
    getHeaderCounters(session),
    getSellerSidebarCounters(session),
  ]);

  return (
    <SellerDashboardLayout
      session={session}
      cartCount={counters.cartCount}
      unreadMessageCount={counters.unreadMessageCount}
      unreadNotificationCount={counters.unreadNotificationCount}
      inProgressOrderCount={sidebarCounters.inProgressOrderCount}
      activeDisputesCount={sidebarCounters.activeDisputesCount}
      visibleReviewsCount={sidebarCounters.visibleReviewsCount}
    >
      {children}
    </SellerDashboardLayout>
  );
}
