import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { resolveLegacyAdminRedirect } from "@/lib/admin/legacy-links";
import {
  loadAdminDashboardData,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Dashboard — Admin Console",
  description: "Buy-U backend-verified administrator overview and operational dashboard.",
};

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) {
    return <AdminAccessDenied />;
  }

  const sp = await searchParams;
  const legacyTarget = resolveLegacyAdminRedirect(sp);
  if (legacyTarget) {
    redirect(legacyTarget);
  }

  const data = await loadAdminDashboardData(sp);
  return <AdminDashboardClient data={data} />;
}
