import type { Metadata } from "next";
import { AdminListingsClient } from "@/components/admin/AdminListingsClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import {
  loadAdminListingsData,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Listings — Admin Console",
  description: "Moderate marketplace listings across Student Business, Pre-loved, and Services.",
};

export const dynamic = "force-dynamic";

export default async function AdminListingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const data = await loadAdminListingsData(sp);

  return <AdminListingsClient data={data} />;
}
